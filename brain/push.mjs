// Web Push: telefona/bilgisayara bildirim (Nerv sayfasi kapaliyken de).
// - VAPID anahtar cifti (ES256) sunucuda uretilir ve depoda kalir; ozel anahtar istemciye asla gitmez.
// - Icerik RFC 8291 (aes128gcm, RFC 8188) ile WebCrypto kullanilarak sifrelenir; kutuphane yok.
// - Abonelikler cihaz adiyla saklanir; 404/410 donen abonelik silinir.
// - Yalnizca bilinen push servislerine gonderilir (istemcinin verdigi adres baska yere istek yaptiramaz).
// - Acik bir Nerv sayfasi o an gorunur ve odaktaysa bildirim gonderilmez (cift uyari olmasin).
// - Bildirim metni kisa ve insan gibi; yol, komut, kisisel veri icermez. Dokununca ilgili ekran acilir.

const te = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const PUSH = {
  maxSubs: 10,
  hereMs: 45_000, // sayfa bu kadar yakin zamanda gorunur+odakli bildirdiyse bildirim yok (sayfa 30 sn'de bir bildirir)
  timeoutMs: 8000,
};

// Bilinen push servisleri (Apple, Google/FCM, Mozilla, Microsoft)
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
let extraHost = null; // yalnizca testler (sahte push sunucusu)
let pushFetch = (...a) => fetch(...a);
/** Testler icin: sahte gonderici ve izinli ek adres. */
export function setPushFetch(fn, host = null) { pushFetch = fn || ((...a) => fetch(...a)); extraHost = host; }

export function allowedEndpoint(endpoint) {
  let u;
  try { u = new URL(String(endpoint)); } catch { return false; }
  if (extraHost && u.host === extraHost) return true;
  return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

// ---- base64url ---------------------------------------------------------------------------

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
async function hmac(key, data) {
  const k = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, data));
}

// ---- RFC 8291 sifreleme ----------------------------------------------------------------------

/** Ham (65 bayt) acik anahtar ve d'den ECDH ozel anahtari (testler icin sabit anahtar). */
export async function importEcdhPrivate(publicRaw, dB64u) {
  const jwk = { kty: 'EC', crv: 'P-256', d: dB64u, x: b64u(publicRaw.slice(1, 33)), y: b64u(publicRaw.slice(33, 65)), ext: true };
  return subtle().importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

/**
 * Bildirim icerigini aboneligin anahtarlariyla sifreler (tek kayit, rs=4096).
 * opts.salt / opts.asKey ({publicRaw, privateKey}) yalnizca test vektoru icin verilir; normalde her mesajda yenidir.
 */
export async function encryptPayload(plaintext, { p256dh, auth }, opts = {}) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('Abonelik anahtarları geçersiz.');
  const salt = opts.salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  let as = opts.asKey;
  if (!as) {
    const kp = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    as = { publicRaw: new Uint8Array(await subtle().exportKey('raw', kp.publicKey)), privateKey: kp.privateKey };
  }
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, ecdh);
  const keyInfo = concat(te.encode('WebPush: info'), new Uint8Array([0]), uaPublic, as.publicRaw);
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(te.encode('Content-Encoding: aes128gcm'), new Uint8Array([0, 1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(te.encode('Content-Encoding: nonce'), new Uint8Array([0, 1])))).slice(0, 12);
  const record = concat(plaintext instanceof Uint8Array ? plaintext : te.encode(String(plaintext)), new Uint8Array([2]));
  const key = await subtle().importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, key, record));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  const header = concat(salt, rs, new Uint8Array([as.publicRaw.length]), as.publicRaw);
  return concat(header, ct);
}

// ---- VAPID (RFC 8292) ------------------------------------------------------------------------

/** Sunucunun VAPID anahtarlari; yoksa uretilir. Donus: {publicKey (b64url ham), privateJwk}. */
export async function vapidKeys(store) {
  const have = await store.get('push:vapid');
  if (have?.publicKey && have?.privateJwk) return have;
  const kp = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = { publicKey: b64u(await subtle().exportKey('raw', kp.publicKey)), privateJwk: await subtle().exportKey('jwk', kp.privateKey), createdAt: Date.now() };
  await store.set('push:vapid', keys);
  return keys;
}

/** "Authorization: vapid t=..., k=..." basligi. sub: sitenin https adresi (kisisel bilgi yok). */
export async function vapidHeader(endpoint, keys, sub, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(te.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub })));
  const key = await subtle().importKey('jwk', { ...keys.privateJwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

// ---- Abonelikler ve tercihler ----------------------------------------------------------------

export const DEFAULT_PREFS = {
  sorApprovals: false, // (b) "sor" kademesi onaylari: varsayilan kapali
  info: { isler: false, gorevler: false, trendyol: false }, // bilgi bildirimleri: varsayilan kapali
  quiet: { on: false, from: '23:00', to: '08:00' }, // sessiz saatler (Istanbul saati): hicbir bildirim gelmez
};

export async function pushPrefs(store) {
  const p = (await store.get('push:prefs')) || {};
  return { ...DEFAULT_PREFS, ...p, info: { ...DEFAULT_PREFS.info, ...(p.info || {}) }, quiet: { ...DEFAULT_PREFS.quiet, ...(p.quiet || {}) } };
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function savePushPrefs(store, body = {}) {
  const cur = await pushPrefs(store);
  const next = {
    sorApprovals: typeof body.sorApprovals === 'boolean' ? body.sorApprovals : cur.sorApprovals,
    info: Object.fromEntries(Object.keys(DEFAULT_PREFS.info).map((k) => [k, typeof body.info?.[k] === 'boolean' ? body.info[k] : cur.info[k]])),
    quiet: {
      on: typeof body.quiet?.on === 'boolean' ? body.quiet.on : cur.quiet.on,
      from: HHMM.test(body.quiet?.from || '') ? body.quiet.from : cur.quiet.from,
      to: HHMM.test(body.quiet?.to || '') ? body.quiet.to : cur.quiet.to,
    },
  };
  await store.set('push:prefs', next);
  return next;
}

export async function pushSubs(store) {
  return (await store.get('push:subs')) || [];
}
const subId = async (endpoint) => b64u((await subtle().digest('SHA-256', te.encode(endpoint))).slice(0, 9));

/** Bu cihazin aboneligini kaydeder (ayni adres guncellenir). */
export async function addSub(store, body = {}) {
  const s = body.subscription || {};
  const endpoint = String(s.endpoint || '');
  if (!allowedEndpoint(endpoint)) throw new Error('Bu bildirim adresi tanınmadı.');
  const p256dh = String(s.keys?.p256dh || '');
  const auth = String(s.keys?.auth || '');
  if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) throw new Error('Bildirim anahtarları geçersiz.');
  const name = String(body.name || '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 40) || 'Cihaz';
  const id = await subId(endpoint);
  const list = (await pushSubs(store)).filter((x) => x.id !== id);
  if (list.length >= PUSH.maxSubs) throw new Error(`En fazla ${PUSH.maxSubs} cihaz bildirim alabilir; önce birini kaldır.`);
  list.push({ id, name, endpoint, p256dh, auth, at: Date.now(), okAt: null });
  await store.set('push:subs', list);
  return { id, name };
}
export async function removeSub(store, id) {
  const list = await pushSubs(store);
  await store.set('push:subs', list.filter((x) => x.id !== id));
}
/** Ayarlar icin: adres ve anahtarlar gosterilmez. */
export async function pushStatus(store) {
  const [subs, prefs, keys] = await Promise.all([pushSubs(store), pushPrefs(store), vapidKeys(store)]);
  return { publicKey: keys.publicKey, prefs, devices: subs.map(({ id, name, at, okAt, failAt }) => ({ id, name, at, okAt: okAt || null, failAt: failAt || null })) };
}

/** Sayfa gorunur ve odakliyken bunu ~15 sn'de bir bildirir. */
export async function markHere(store, now = Date.now()) {
  await store.set('push:here', now);
}

function minutesInIstanbul(now) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(now));
  const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
  return h * 60 + Number(parts.find((p) => p.type === 'minute').value);
}
export function inQuiet(quiet, now = Date.now()) {
  if (!quiet?.on) return false;
  const toMin = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const t = minutesInIstanbul(now); const a = toMin(quiet.from); const b = toMin(quiet.to);
  return a === b ? false : a < b ? t >= a && t < b : t >= a || t < b;
}

// ---- Gonderim --------------------------------------------------------------------------------

/** Tek bir aboneye gonderir. Donus: HTTP durumu (0: ag hatasi). */
export async function sendOne(sub, message, { keys, origin, ttl = 3600, urgency = 'normal', now = Date.now() } = {}) {
  if (!allowedEndpoint(sub.endpoint)) return 0;
  const body = await encryptPayload(JSON.stringify(message), sub);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PUSH.timeoutMs);
  try {
    const res = await pushFetch(sub.endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidHeader(sub.endpoint, keys, origin, now),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(ttl),
        urgency,
      },
      body,
      signal: ctrl.signal,
    });
    return res.status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

// Bildirim turleri: onay-c (her seferinde onay), onay-b (sor), yayin (Nerv yayin/geri alma onayi),
// is (uzun is bitti), gorev (proje gorevi tamamlandi), trendyol (yeni siparis/soru), deneme.
const KIND_PREF = { 'onay-b': (p) => p.sorApprovals, is: (p) => p.info.isler, gorev: (p) => p.info.gorevler, trendyol: (p) => p.info.trendyol };

/**
 * Tercihlere, sessiz saatlere ve "sayfa acik mi"ya bakip tum cihazlara bildirim gonderir.
 * msg: {kind, title, body, url, tag}. origin: sitenin https adresi (VAPID sub).
 * @returns {Promise<{sent:number, skipped?:string}>}
 */
export async function notify(store, msg, { origin, now = Date.now(), force = false } = {}) {
  try {
    const subs = await pushSubs(store);
    if (!subs.length) return { sent: 0, skipped: 'cihaz yok' };
    const prefs = await pushPrefs(store);
    if (!force) {
      const allow = KIND_PREF[msg.kind];
      if (allow && !allow(prefs)) return { sent: 0, skipped: 'kapalı' };
      if (inQuiet(prefs.quiet, now)) return { sent: 0, skipped: 'sessiz saat' };
      const here = Number(await store.get('push:here')) || 0;
      if (now - here < PUSH.hereMs) return { sent: 0, skipped: 'sayfa açık' };
    }
    const keys = await vapidKeys(store);
    const site = origin || (await store.get('push:origin')) || '';
    if (!/^https:\/\//.test(site) && !force) return { sent: 0, skipped: 'site adresi bilinmiyor' };
    const approval = /^onay|^yayin/.test(msg.kind);
    const message = { title: String(msg.title || 'Nerv').slice(0, 60), body: String(msg.body || '').slice(0, 180), url: safeUrl(msg.url), tag: String(msg.tag || msg.kind || 'nerv').slice(0, 64) };
    let sent = 0;
    const gone = [];
    const results = await Promise.all(subs.map((s) => sendOne(s, message, { keys, origin: site || 'https://localhost', ttl: approval ? 300 : 3600, urgency: approval ? 'high' : 'normal', now })));
    const list = subs.map((s, i) => {
      const st = results[i];
      if (st === 404 || st === 410) gone.push(s.id);
      if (st >= 200 && st < 300) { sent++; return { ...s, okAt: now }; }
      return { ...s, failAt: now };
    }).filter((s) => !gone.includes(s.id));
    await store.set('push:subs', list);
    return { sent, ...(gone.length ? { removed: gone.length } : {}) };
  } catch (e) {
    return { sent: 0, skipped: `hata: ${e.message}` };
  }
}

/** Bildirime yalnizca kendi sitemizdeki goreli yol konur. */
function safeUrl(u) {
  const s = String(u || '/');
  return /^\/(?!\/)[\w\-./?=&%]*$/.test(s) ? s.slice(0, 200) : '/';
}
