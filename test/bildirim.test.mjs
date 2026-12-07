// Bildirimler (Web Push) ve kurulum: RFC 8291 test vektoru, sahte push sunucusu, onay bildirimi, QR, cihaz algilama.
// Gercek push servisine istek yapilmaz; tum veriler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { encryptPayload, importEcdhPrivate, unb64u, b64u, setPushFetch, allowedEndpoint, notify, inQuiet, vapidHeader, vapidKeys, PUSH } from '../brain/push.mjs';
import { createApproval } from '../brain/bridge.mjs';
import { rsDivisor, rsRemainder, formatBits, versionBits, qrMatrix, rawModules } from '../web/src/qr.js';
import { platform } from '../web/src/install.js';

const PASS = 'deneme-sifre-9';
// RFC 8291 Ek A degerleri
const V = {
  plain: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPriv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPriv: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPub: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ct: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};
const FAKE_HOST = 'push.deneme.test';

/** Tarayici tarafi gibi cozer (UA ozel anahtariyla) — testte bildirimin icerigini gormek icin. */
async function decrypt(body) {
  const s = globalThis.crypto.subtle;
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const ua = await importEcdhPrivate(unb64u(V.uaPub), V.uaPriv);
  const asKey = await s.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await s.deriveBits({ name: 'ECDH', public: asKey }, ua, 256));
  const h = async (k, d) => new Uint8Array(await s.sign('HMAC', await s.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), d));
  const cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
  const te = new TextEncoder();
  const ikm = await h(await h(unb64u(V.auth), ecdh), cat(te.encode('WebPush: info'), [0], unb64u(V.uaPub), asPub, [1]));
  const prk = await h(salt, ikm);
  const cek = (await h(prk, cat(te.encode('Content-Encoding: aes128gcm'), [0, 1]))).slice(0, 16);
  const nonce = (await h(prk, cat(te.encode('Content-Encoding: nonce'), [0, 1]))).slice(0, 12);
  const key = await s.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const rec = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + idlen)));
  assert.equal(rec.at(-1), 2, 'son kayit ayiraci 0x02');
  return JSON.parse(new TextDecoder().decode(rec.slice(0, -1)));
}

function makeStore() {
  const data = new Map();
  const salt = '12'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const api = (store, p, body) => handle(new Request(`https://nerv.test${p}`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store).then(async (r) => ({ status: r.status, ...(await r.json()) }));

/** Sahte push sunucusu: gelen istekleri kaydeder, istenen durum kodunu doner. */
function fakePush(status = 201) {
  const got = [];
  setPushFetch(async (url, init) => { got.push({ url, init }); return new Response(null, { status: typeof status === 'function' ? status(url) : status }); }, FAKE_HOST);
  return got;
}
const SUB = (n = 1) => ({ endpoint: `https://${FAKE_HOST}/abone/${n}`, keys: { p256dh: V.uaPub, auth: V.auth } });

test('RFC 8291 Ek A: sifreleme test vektoruyle birebir', async () => {
  const asPub = unb64u(V.asPub);
  const out = await encryptPayload(unb64u(V.plain), { p256dh: V.uaPub, auth: V.auth }, { salt: unb64u(V.salt), asKey: { publicRaw: asPub, privateKey: await importEcdhPrivate(asPub, V.asPriv) } });
  assert.equal(b64u(out.slice(0, 86)), V.header);
  assert.equal(b64u(out.slice(86)), V.ct);
  // Rastgele anahtarla da tarayici tarafi cozebilir
  assert.deepEqual(await decrypt(await encryptPayload(JSON.stringify({ a: 1 }), { p256dh: V.uaPub, auth: V.auth })), { a: 1 });
});

test('VAPID: ES256 imza gecerli, ozel anahtar istemciye gitmez', async () => {
  const store = makeStore();
  const keys = await vapidKeys(store);
  const h = await vapidHeader('https://web.push.apple.com/abc', keys, 'https://nerv.test', Date.UTC(2026, 0, 1));
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
  assert.equal(k, keys.publicKey);
  const [head, body, sig] = t.split('.');
  const claims = JSON.parse(new TextDecoder().decode(unb64u(body)));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://nerv.test');
  assert.ok(claims.exp - Date.UTC(2026, 0, 1) / 1000 <= 24 * 3600);
  const pub = await crypto.subtle.importKey('raw', unb64u(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(sig), new TextEncoder().encode(`${head}.${body}`)));
  const st = await api(store, '/api/push');
  assert.equal(st.publicKey, keys.publicKey);
  assert.doesNotMatch(JSON.stringify(st), /"d"|privateJwk/);
});

test('yalnizca bilinen push servisleri kabul edilir', () => {
  setPushFetch(null);
  assert.ok(allowedEndpoint('https://web.push.apple.com/QWx'));
  assert.ok(allowedEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(!allowedEndpoint('https://ornek.test/x'));
  assert.ok(!allowedEndpoint('http://web.push.apple.com/x'));
  assert.ok(!allowedEndpoint('https://web.push.apple.com.kotu.test/x'));
  assert.ok(!allowedEndpoint('https://169.254.169.254/x'));
});

test('abonelik + "her seferinde onay": bildirim gider, metin kisa, yol/komut yok, dokununca onay ekrani', async () => {
  const store = makeStore();
  const got = fakePush(201);
  const r = await api(store, '/api/push/subscribe', { subscription: SUB(1), name: 'iPhone' });
  assert.equal(r.ok, true);
  assert.equal(r.devices[0].name, 'iPhone');
  await store.set('bridge:job', { id: 'j1', dev: 'pc1', status: 'running', q: 'x', text: '' });
  await createApproval(store, { id: 'pc1', workMode: true }, { job: 'j1', id: 'a1', tier: 'hepsor', tool: 'Bash', summary: 'Komut', reason: 'silme', detail: 'Remove-Item -Recurse C:\\Isler\\eski-rapor.txt' });
  assert.equal(got.length, 1);
  const { init } = got[0];
  assert.equal(init.headers['content-encoding'], 'aes128gcm');
  assert.equal(init.headers.urgency, 'high');
  assert.match(init.headers.authorization, /^vapid t=.+, k=/);
  const msg = await decrypt(init.body);
  assert.equal(msg.body, 'Bir dosyayı silmem isteniyor. Ekrandan bakıp onaylar mısın?');
  assert.equal(msg.url, '/?onay=a1');
  assert.doesNotMatch(JSON.stringify(msg), /Remove-Item|Isler|\.txt/);
});

test('"sor" kademesi varsayilan kapali; ayarla acilir', async () => {
  const store = makeStore();
  const got = fakePush(201);
  await api(store, '/api/push/subscribe', { subscription: SUB(2), name: 'Telefon' });
  await store.set('bridge:job', { id: 'j1', dev: 'pc1', status: 'running', q: 'x', text: '' });
  await createApproval(store, { id: 'pc1', workMode: true }, { job: 'j1', id: 'b1', tier: 'sor', tool: 'Edit', detail: 'C:\\Isler\\a.js' });
  assert.equal(got.length, 0);
  await api(store, '/api/push/prefs', { sorApprovals: true });
  await createApproval(store, { id: 'pc1', workMode: true }, { job: 'j1', id: 'b2', tier: 'sor', tool: 'Edit', detail: 'C:\\Isler\\a.js' });
  assert.equal(got.length, 1);
  assert.equal((await decrypt(got[0].init.body)).body, 'Bir dosyayı değiştireyim mi?');
});

test('sayfa acik ve odaktaysa bildirim gitmez; sessiz saatte gitmez', async () => {
  const store = makeStore();
  const got = fakePush(201);
  await api(store, '/api/push/subscribe', { subscription: SUB(3), name: 'Telefon' });
  const now = Date.UTC(2026, 5, 1, 9, 0); // Istanbul 12:00
  await api(store, '/api/push/here', {});
  await store.set('push:here', now - 5000);
  assert.equal((await notify(store, { kind: 'onay-c', body: 'x' }, { now })).skipped, 'sayfa açık');
  assert.equal((await notify(store, { kind: 'onay-c', body: 'x' }, { now: now + PUSH.hereMs + 1000 })).sent, 1);
  await api(store, '/api/push/prefs', { quiet: { on: true, from: '11:00', to: '13:00' } });
  assert.equal((await notify(store, { kind: 'onay-c', body: 'x' }, { now: now + 60_000 })).skipped, 'sessiz saat');
  assert.equal(got.length, 1);
  assert.ok(inQuiet({ on: true, from: '23:00', to: '08:00' }, Date.UTC(2026, 5, 1, 0, 30))); // 03:30
  assert.ok(!inQuiet({ on: true, from: '23:00', to: '08:00' }, Date.UTC(2026, 5, 1, 9, 0)));
});

test('404/410 donen abonelik silinir; deneme bildirimi', async () => {
  const store = makeStore();
  fakePush((url) => (url.endsWith('/5') ? 410 : 201));
  await api(store, '/api/push/subscribe', { subscription: SUB(4), name: 'A' });
  await api(store, '/api/push/subscribe', { subscription: SUB(5), name: 'B' });
  const r = await api(store, '/api/push/test', {});
  assert.equal(r.sent, 1);
  assert.equal(r.removed, 1);
  assert.deepEqual(r.devices.map((d) => d.name), ['A']);
});

test('yabanci adresli abonelik reddedilir', async () => {
  const store = makeStore();
  fakePush(201);
  const r = await api(store, '/api/push/subscribe', { subscription: { endpoint: 'https://ornek.test/x', keys: { p256dh: V.uaPub, auth: V.auth } } });
  assert.equal(r.status, 400);
});

test('QR: Reed-Solomon, bicim ve surum bitleri standart degerlerle', () => {
  // "HELLO WORLD" 1-M veri kod sozcukleri ve hata duzeltme (standart ornek)
  assert.deepEqual(rsRemainder([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((m) => formatBits(m).toString(2).padStart(15, '0')), ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000']);
  assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
  assert.deepEqual([1, 2, 7, 10].map(rawModules), [208, 359, 1568, 2768]);
  const m = qrMatrix('https://nerv.test/kur');
  assert.equal(m.length, 25); // surum 2
  // Uc bulucu deseni
  for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) assert.ok(m[y][x] && m[y + 6][x + 6] && !m[y + 1][x + 1] && m[y + 3][x + 3]);
  assert.throws(() => qrMatrix('x'.repeat(400)));
});

test('cihaz algilama: iPhone Safari / baska tarayici / Android / masaustu', () => {
  assert.equal(platform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), 'ios-safari');
  assert.equal(platform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1'), 'ios-other');
  assert.equal(platform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5), 'ios-safari');
  assert.equal(platform('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36'), 'android');
  assert.equal(platform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36', 0), 'desktop');
});

test.after(() => setPushFetch(null));

test('service worker: push gorunur bildirim gosterir, dokununca acik sayfaya onay ekranini actirir ya da yeni pencere acar', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const code = await readFile(new URL('../web/static/sw.js', import.meta.url), 'utf8');
  const handlers = {};
  const shown = [];
  const opened = [];
  const posted = [];
  let windows = [];
  const self = {
    location: { origin: 'https://nerv.test' },
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting() {},
    registration: { showNotification: async (title, opts) => { shown.push({ title, ...opts }); } },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (u) => { opened.push(u); } },
  };
  vm.runInNewContext(code, { self, caches: {}, URL, location: self.location, fetch: async () => {} });
  const run = async (type, ev) => { let p; handlers[type]({ ...ev, waitUntil: (x) => { p = x; } }); await p; };
  await run('push', { data: { json: () => ({ title: 'Nerv izin istiyor', body: 'Bir dosyayı değiştireyim mi?', url: '/?onay=a1', tag: 'onay-a1' }) } });
  assert.equal(shown[0].title, 'Nerv izin istiyor');
  assert.equal(shown[0].body, 'Bir dosyayı değiştireyim mi?');
  assert.equal(shown[0].data.url, '/?onay=a1');
  assert.equal(shown[0].actions, undefined, 'iPhone eylem dugmesi desteklemez; dugme yok');
  // Baska siteye giden adres kabul edilmez
  await run('push', { data: { json: () => ({ title: 'x', url: '//kotu.test/x' }) } });
  assert.equal(shown[1].data.url, '/');
  // Acik pencere yoksa yeni pencere
  const note = (url) => ({ close() {}, data: { url } });
  await run('notificationclick', { notification: note('/?onay=a1') });
  assert.equal(JSON.stringify(opened), JSON.stringify(['https://nerv.test/?onay=a1']));
  // Acik pencere varsa one getir ve ekrani actir
  windows = [{ url: 'https://nerv.test/', focus: async () => {}, postMessage: (m) => posted.push(m) }];
  await run('notificationclick', { notification: note('/?onay=b2') });
  assert.equal(JSON.stringify(posted), JSON.stringify([{ type: 'nerv-open', url: 'https://nerv.test/?onay=b2' }]));
});
