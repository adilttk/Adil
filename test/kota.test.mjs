// "Beyne ulasilamadi" arizasi (2026-12-07): Cloudflare ucretsiz gunluk Durable Object siniri doldu,
// sayfa nedenini gosteremedi. Bu testler: /api her zaman JSON doner, service worker /api'ye dokunmaz,
// yardimcinin uzun beklemesi (long-poll) istek sayisini dusurur, sayfa hatalari ayri mesajlarla gosterir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { quotaResponse, isQuota } from '../brain/kota.mjs';
import { pollHoldMs, setPollHold, waitQueue, queuePc } from '../brain/devices.mjs';
import { bootError } from '../web/src/ux.js';

const CF_MSG = 'Exceeded allowed volume of requests in Durable Objects free tier.';

function setup({ failWith } = {}) {
  const data = new Map();
  const store = {
    get: async (k) => { if (failWith) throw new Error(failWith); return data.get(k) ?? null; },
    set: async (k, v) => { if (failWith) throw new Error(failWith); data.set(k, v); },
  };
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('deneme-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (path, { method = 'GET', device, pass = 'deneme-sifre-1' } = {}) => handle(new Request(`http://x${path}`, {
    method,
    headers: device ? { 'x-nerv-device': device } : { authorization: `Bearer ${pass}` },
  }), store);
  return { data, store, call };
}

test('status ucu her durumda JSON doner: normal, kota dolu, beyin hatasi', async () => {
  const ok = await setup().call('/api/status');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /json/);
  await ok.json();

  const kota = await setup({ failWith: CF_MSG }).call('/api/status');
  assert.equal(kota.status, 503);
  assert.match(kota.headers.get('content-type'), /json/);
  const k = await kota.json();
  assert.equal(k.code, 'kota');
  assert.match(k.error, /günlük sınırı doldu/);
  assert.match(k.error, /03:00/);

  const bozuk = await setup({ failWith: 'beklenmeyen' }).call('/api/status');
  assert.equal(bozuk.status, 500);
  const b = await bozuk.json();
  assert.equal(b.code, 'beyin');
});

test('worker kapisi: Durable Object cagrisi patlasa bile JSON ve dogru kod', async () => {
  assert.ok(isQuota(new Error(CF_MSG)));
  assert.ok(!isQuota(new Error('baska bir sey')));
  const r = quotaResponse(new Error(CF_MSG));
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await r.json()).code, 'kota');
  const r2 = quotaResponse(new TypeError('x is undefined'));
  assert.equal(r2.status, 500);
  assert.equal((await r2.json()).code, 'beyin');
});

test('worker: /api istegi tek Durable Object cagrisi ile islenir (depo nesnenin icinde)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../cloudflare/worker.mjs', import.meta.url), 'utf8');
  assert.match(src, /stubFor\(env\)\.fetch\(req\)/);
  assert.doesNotMatch(src, /stub\.(get|set)\(/, 'anahtar basina ayri cagri yok');
  assert.match(src, /ctx\.storage\.get/);
});

test('uzun bekleme: komut gelince hemen uyanir, gelmezse sure dolunca biter, sureler sinirli', async () => {
  assert.equal(pollHoldMs('25'), 25_000);
  assert.equal(pollHoldMs('999'), 25_000);
  assert.equal(pollHoldMs(null), 0, 'varsayilan (testler/yerel): bekletme yok');
  setPollHold(60_000);
  assert.equal(pollHoldMs(undefined), 12_000, 'eski yardimcinin 15 sn zaman asimini gecmez');
  setPollHold(0);
  assert.equal(await waitQueue('m1', 0), false);

  const t0 = Date.now();
  assert.equal(await waitQueue('m1', 50), false);
  assert.ok(Date.now() - t0 >= 40);

  // Komut kuyruga girince bekleyen hemen uyanir
  const { store, call } = setup();
  const { key } = await (await call('/api/pc/pair', { method: 'POST' })).json();
  const start = Date.now();
  const poll = call('/api/pc/poll?wait=5', { device: key });
  await new Promise((r) => setTimeout(r, 30));
  await queuePc(store, [{ do: 'lock' }]);
  const { commands } = await (await poll).json();
  assert.equal(commands.length, 1);
  assert.ok(Date.now() - start < 2000, 'beklemeden uyandi');
});

test('service worker /api ve surum.json isteklerine hic dokunmaz', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const code = await readFile(new URL('../web/static/sw.js', import.meta.url), 'utf8');
  const handlers = {};
  const self = { location: { origin: 'https://nerv.test' }, addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, clients: {}, registration: {} };
  vm.runInNewContext(code, { self, caches: {}, URL, location: self.location, fetch: async () => {} });
  const taken = (url, method = 'GET') => {
    let used = false;
    handlers.fetch({ request: { url, method }, respondWith: (p) => { used = true; p?.catch?.(() => {}); } });
    return used;
  };
  for (const u of ['/api/status', '/api/pc/poll?wait=25', '/api/chat', '/surum.json']) {
    assert.equal(taken(`https://nerv.test${u}`), false, u);
    assert.equal(taken(`https://nerv.test${u}`, 'POST'), false, u);
  }
  assert.equal(taken('https://nerv.test/app.js'), true, 'sayfa dosyalari yine de calisir');
});

test('acilis hatalari ayri mesajlarla gosterilir', () => {
  assert.match(bootError({ message: 'Failed to fetch' }), /bağlantı kurulamadı|İnternet bağlantısı yok/);
  assert.match(bootError({ status: 503, code: 'kota', message: 'Cloudflare ücretsiz planının günlük sınırı doldu.' }), /günlük sınırı/);
  assert.match(bootError({ status: 200, code: 'json-degil', message: 'x' }), /eski sürüm önbellekte/);
  assert.equal(bootError({ status: 500, code: 'beyin', message: 'Beyinde bir hata oldu.' }), 'Sunucu hata verdi (500): Beyinde bir hata oldu.');
});
