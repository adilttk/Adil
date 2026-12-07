// Bilgisayar yardimcilari (ev bilgisayari, bulut Windows sunucu...).
// Her makinenin kendi cihaz anahtari vardir; sunucuda yalnizca anahtarin ozeti saklanir.
// Komutlar (ve Claude koprusu) Ayarlar'da secilen ETKIN makineye gider.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const PC_STALE_MS = 60_000; // bu kadar eski komut artik calistirilmaz
export const PC_SEEN_MS = 30_000; // "son gorulme" en fazla bu siklikla yazilir
export const PC_ONLINE_MS = 90_000; // bu sure icinde gorulduyse bagli sayilir
const MAX_DEVICES = 5;
const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');
const qkey = (id) => `pcqueue:${id}`;

// Uzun bekleme (long-poll): yardimcinin "is var mi" istegi, kuyruga is gelene ya da sure dolana kadar bekletilir.
// Boylece 2 sn'de bir istek yerine ~25 sn'de bir istek gider (Cloudflare ucretsiz gunluk sinir).
// Bekleyenler ayni Durable Object (ayni surec) icinde tutulur; queuePc/queueTo onlari uyandirir.
const waiters = new Map(); // makine id -> Set<resolve>
let defaultHoldMs = 0;
/** Yeni parametre gondermeyen eski yardimcilar icin bekletme suresi (eskilerin istek zaman asimi 15 sn). */
export function setPollHold(ms) { defaultHoldMs = Math.max(0, Math.min(Number(ms) || 0, 12_000)); }
export function pollHoldMs(waitParam) {
  const w = Number(waitParam);
  return Number.isFinite(w) && w > 0 ? Math.min(w, 25) * 1000 : defaultHoldMs;
}
export function waitQueue(id, ms) {
  if (!ms) return Promise.resolve(false);
  return new Promise((resolve) => {
    const set = waiters.get(id) || new Set();
    waiters.set(id, set);
    const done = (v) => { clearTimeout(t); set.delete(done); if (!set.size) waiters.delete(id); resolve(v); };
    const t = setTimeout(() => done(false), ms);
    set.add(done);
  });
}
function wake(id) {
  for (const done of [...(waiters.get(id) || [])]) done(true);
}

export async function devices(store) {
  const list = await store.get('pcs');
  if (Array.isArray(list)) return list;
  // Eski tek-makine kaydi varsa listeye tasinir
  const old = await store.get('pc');
  if (old?.hash) {
    const moved = [{ id: 'pc1', name: 'Bilgisayar', hash: old.hash, createdAt: old.createdAt || Date.now(), seenAt: old.seenAt || null }];
    await store.set('pcs', moved);
    await store.set('pc:active', 'pc1');
    await store.set('pc', null);
    return moved;
  }
  return [];
}

export const isOnline = (d, now = Date.now()) => !!(d?.seenAt && now - d.seenAt < PC_ONLINE_MS);

/** Etkin makine: Ayarlar'da secilen; secilen yoksa ilk makine. */
export async function activeDevice(store) {
  const list = await devices(store);
  const id = await store.get('pc:active');
  return list.find((d) => d.id === id) || list[0] || null;
}

async function saveDevice(store, dev) {
  const list = await devices(store);
  await store.set('pcs', list.map((d) => (d.id === dev.id ? dev : d)));
}

/** x-nerv-device basligindan makineyi bulur; gecersizse null. Gorulme zamanini da yazar. */
export async function deviceFromRequest(store, req) {
  const key = req.headers.get('x-nerv-device') || '';
  if (key.length < 20) return null;
  const a = Buffer.from(sha256(key), 'hex');
  const dev = (await devices(store)).find((d) => {
    const b = Buffer.from(d.hash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!dev) return null;
  const now = Date.now();
  if (!dev.seenAt || now - dev.seenAt > PC_SEEN_MS) {
    dev.seenAt = now;
    await saveDevice(store, dev);
  }
  return dev;
}

/** Yeni anahtar uretir. Ayni adli makine varsa onun anahtari yenilenir (eskisi gecersiz olur). */
export async function pairDevice(store, name) {
  const n = String(name || '').replace(/^[\s"'“”‘’`,;]+|[\s"'“”‘’`,;]+$/g, '').slice(0, 40) || 'Bilgisayar';
  const list = await devices(store);
  const key = randomBytes(24).toString('base64url');
  const same = list.find((d) => d.name.toLocaleLowerCase('tr') === n.toLocaleLowerCase('tr'));
  if (!same && list.length >= MAX_DEVICES) throw new Error(`En fazla ${MAX_DEVICES} makine eşleşebilir; önce birini kaldır.`);
  const dev = { id: same?.id || `pc${randomBytes(3).toString('hex')}`, name: n, hash: sha256(key), createdAt: Date.now(), seenAt: null };
  await store.set('pcs', same ? list.map((d) => (d.id === same.id ? dev : d)) : [...list, dev]);
  await store.set(qkey(dev.id), []);
  if (!same && !list.length) await store.set('pc:active', dev.id);
  return { key, device: publicDevice(dev) };
}

export async function removeDevice(store, id = null) {
  const list = await devices(store);
  const keep = id ? list.filter((d) => d.id !== id) : [];
  for (const d of list) if (!keep.includes(d)) await store.set(qkey(d.id), []);
  await store.set('pcs', keep);
  await store.set('pcqueue', []);
  const act = await store.get('pc:active');
  if (!keep.find((d) => d.id === act)) await store.set('pc:active', keep[0]?.id || null);
}

export async function setActive(store, id) {
  const list = await devices(store);
  if (!list.find((d) => d.id === id)) throw new Error('Böyle bir makine yok.');
  await store.set('pc:active', id);
}

/** Komutlari etkin makinenin kuyruguna koyar. Esles(me)mis ise false. */
export async function queuePc(store, actions) {
  const dev = await activeDevice(store);
  if (!dev) return false;
  const now = Date.now();
  const queue = ((await store.get(qkey(dev.id))) || []).filter((c) => now - c.at < PC_STALE_MS);
  for (const action of actions) queue.push({ id: randomBytes(6).toString('hex'), at: now, action });
  await store.set(qkey(dev.id), queue.slice(-20));
  wake(dev.id);
  return true;
}

/** Belirli bir makinenin kuyruguna eylem koyar (ornegin "yardimciyi guncelle"). */
export async function queueTo(store, id, actions) {
  const dev = (await devices(store)).find((d) => d.id === id);
  if (!dev) throw new Error('Böyle bir makine yok.');
  const now = Date.now();
  const queue = ((await store.get(qkey(dev.id))) || []).filter((c) => now - c.at < PC_STALE_MS);
  for (const action of actions) queue.push({ id: randomBytes(6).toString('hex'), at: now, action });
  await store.set(qkey(dev.id), queue.slice(-20));
  wake(dev.id);
  return dev;
}

/** Makinenin kendi kuyrugunu verir ve bosaltir. */
export async function takeQueue(store, dev) {
  const queue = (await store.get(qkey(dev.id))) || [];
  if (!queue.length) return [];
  await store.set(qkey(dev.id), []);
  const now = Date.now();
  return queue.filter((c) => now - c.at < PC_STALE_MS).map(({ id, action }) => ({ id, action }));
}

export async function deviceHello(store, dev, info) {
  await saveDevice(store, { ...dev, bridge: info, seenAt: Date.now() });
}

const publicDevice = (d, active = null) => ({ id: d.id, name: d.name, createdAt: d.createdAt, seenAt: d.seenAt || null, online: isOnline(d), bridge: d.bridge || null, workMode: !!d.workMode, trust: d.workMode && d.trust === 'rahat' ? 'rahat' : 'dikkatli', active: active ? d.id === active : undefined });

export async function pcStatus(store) {
  const [list, log, act] = await Promise.all([devices(store), store.get('pclog'), activeDevice(store)]);
  return {
    paired: !!list.length,
    createdAt: act?.createdAt || null,
    seenAt: act?.seenAt || null,
    active: act?.id || null,
    devices: await Promise.all(list.map(async (d) => ({ ...publicDevice(d, act?.id), rules: await getRules(store, d.id) }))),
    log: (log || []).slice(-10),
  };
}

// ---- Is modu ve hatirlanan izinler ------------------------------------------------
// Is modu makine basinadir; Ayarlar'da sifre yeniden girilerek acilir. Yardimci tarafinda da ayrica acilmalidir.

export async function setWorkMode(store, id, on) {
  const list = await devices(store);
  const dev = list.find((d) => d.id === id);
  if (!dev) throw new Error('Böyle bir makine yok.');
  // Is modu kapaninca guven duzeyi de "dikkatli"ye doner
  await store.set('pcs', list.map((d) => (d.id === id ? { ...d, workMode: !!on, ...(on ? {} : { trust: 'dikkatli' }) } : d)));
  if (!on) await store.set(`pcrules:${id}`, []);
}

export const TRUST = ['dikkatli', 'rahat'];
/**
 * Guven duzeyi (makine basina). "rahat": "sor" kademesi sorulmadan calisir. "Her seferinde sor" ve yasaklar
 * her duzeyde aynen kalir; bunlari kapatan bir duzey yoktur. Yalnizca Ayarlar'dan, sifreyle degisir.
 */
export async function setTrust(store, id, level) {
  if (!TRUST.includes(level)) throw new Error('Bilinmeyen güven düzeyi.');
  const list = await devices(store);
  const dev = list.find((d) => d.id === id);
  if (!dev) throw new Error('Böyle bir makine yok.');
  if (level === 'rahat' && !dev.workMode) throw new Error('Önce iş modunu aç.');
  await store.set('pcs', list.map((d) => (d.id === id ? { ...d, trust: level } : d)));
}

const RULE_RE = /^(Bash|Read|Edit|Write|WebFetch)\([^()\n]{1,200}\)$/;

export async function getRules(store, id) {
  return ((await store.get(`pcrules:${id}`)) || []).filter((k) => RULE_RE.test(k));
}

export async function addRule(store, id, key) {
  if (!RULE_RE.test(String(key || ''))) return false;
  const rules = await getRules(store, id);
  if (!rules.includes(key)) await store.set(`pcrules:${id}`, [...rules, key].slice(-100));
  return true;
}

export async function removeRule(store, id, key) {
  await store.set(`pcrules:${id}`, (await getRules(store, id)).filter((k) => k !== key));
}
