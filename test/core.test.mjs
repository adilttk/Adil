import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, extractActions } from '../brain/core.mjs';

test('cevaptaki pencere komutlari ayiklanir, sesli kisimda kalmaz', () => {
  const { text, actions } = extractActions('Tamam, açıyorum. [[AC adres=youtube.com ekran=2 yer=sağ]] [[KAPAT ekran=hepsi]] [[AC adres=javascript:alert(1)]]');
  assert.equal(text, 'Tamam, açıyorum.');
  assert.deepEqual(actions, [
    { type: 'open', url: 'https://youtube.com/', screen: 2, place: 'sag' },
    { type: 'close', screen: 'all' },
  ]);
});

test('art arda yanlis sifre kapiyi kilitler, dogru sifre de bekler', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  // Kurulumu dogrudan yaz (Groq kontrolune gitmesin)
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'x' });
  const status = async (pass) => (await handle(new Request('http://x/api/status', { headers: { authorization: `Bearer ${pass}` } }), store)).json();
  assert.equal((await status('dogru-sifre-1')).authorized, true);
  for (let i = 0; i < 8; i++) await status('yanlis');
  const s = await status('dogru-sifre-1');
  assert.equal(s.authorized, false);
  assert.ok(s.locked > 0);
  const mem = await handle(new Request('http://x/api/memory', { headers: { authorization: 'Bearer dogru-sifre-1' } }), store);
  assert.equal(mem.status, 429);
});
