import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { cleanInput, cleanDir, repairConfig } from '../desktop/nerv-pc.mjs';
import { bridgeIntent } from '../brain/bridge.mjs';
import { handle } from '../brain/core.mjs';

test('kurulum girdisi: sondaki virgul, tirnak, bosluk atilir', () => {
  assert.equal(cleanInput('C:\\Isler,'), 'C:\\Isler');
  assert.equal(cleanInput('  "C:\\Isler";  '), 'C:\\Isler');
  assert.equal(cleanInput('“anahtar-ornek-123”'), 'anahtar-ornek-123');
  assert.equal(cleanInput(null), '');
});

test('klasor yolu: kok, kullanici klasoru ve goreli yol reddedilir', () => {
  const o = { home: 'C:\\Users\\deneme', platform: 'win32' };
  assert.match(cleanDir('Isler', o).error, /Tam yol/);
  assert.match(cleanDir('', o).error, /boş/);
  assert.match(cleanDir('C:\\Is|ler', o).error, /geçersiz/);
  if (process.platform === 'win32') {
    assert.equal(cleanDir('C:\\Isler,', o).dir, 'C:\\Isler');
    assert.match(cleanDir('C:\\', o).error, /kökü/);
    assert.match(cleanDir('C:\\Users\\deneme', o).error, /kökü/);
  }
});

test('kayitli bozuk ayar acilista duzeltilir', { skip: process.platform !== 'win32' && 'Windows yollari' }, () => {
  const fixed = repairConfig({ server: 'https://x', key: '"anahtar-ornek-123456789",', bridgeDir: 'C:\\Isler,', workDirs: ['C:\\Isler,', 'C:\\Isler', 'goreli'] });
  assert.equal(fixed.key, 'anahtar-ornek-123456789');
  assert.equal(fixed.bridgeDir, 'C:\\Isler');
  assert.deepEqual(fixed.workDirs, ['C:\\Isler']);
  assert.equal(repairConfig({ key: 'temiz-anahtar', bridgeDir: 'C:\\Isler', workDirs: ['C:\\Isler'] }), null);
});

test('kopru paneli sesli komutla acilir', async () => {
  for (const t of ['Nerv köprü panelini aç', 'Claude panelini göster', 'Claude köprüsü panelini aç']) assert.deepEqual(bridgeIntent(t), { op: 'panel' }, t);
  assert.notDeepEqual(bridgeIntent('hava panelini aç'), { op: 'panel' });

  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '34'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const j = async (p, body) => (await handle(new Request(`http://x${p}`, { method: 'POST', headers: { authorization: 'Bearer dogru-sifre-1', 'content-type': 'application/json' }, body: JSON.stringify(body) }), store)).json();
  const r = await j('/api/chat', { text: 'Nerv, köprü panelini aç' });
  assert.match(r.reply, /köprüsü panelini/);
  assert.ok(r.actions.some((a) => a.type === 'panel' && a.content === 'kopru' && a.slot === 'sag'));
  assert.ok(r.actions.some((a) => a.type === 'bridge' && a.overlay));
});

test('esleme adi temizlenir', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const { pairDevice } = await import('../brain/devices.mjs');
  const { device } = await pairDevice(store, ' "Bulut", ');
  assert.equal(device.name, 'Bulut');
});
