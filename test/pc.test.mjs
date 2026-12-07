import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, extractActions } from '../brain/core.mjs';
import { plan } from '../desktop/nerv-pc.mjs';

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '12'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (path, { method = 'GET', body, device, pass = 'dogru-sifre-1' } = {}) => handle(new Request(`http://x${path}`, {
    method,
    headers: { ...(device ? { 'x-nerv-device': device } : { authorization: `Bearer ${pass}` }), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }), store);
  return { data, store, call };
}

test('[[PC ...]] komutlari ayiklanir, bilinmeyen ya da bozuk olan atilir', () => {
  const { text, actions } = extractActions('Açıyorum. [[PC is=program ad="not defteri"]] [[PC is=klasor yol=indirilenler]] [[PC is=ses yon=kıs kac=3]] [[PC is=medya tus=sonraki]] [[PC is=kilitle]] [[PC is=pencere ekran=2 yer=sağ]] [[PC is=adres adres=javascript:alert(1)]] [[PC is=komut ad="del *"]]');
  assert.equal(text, 'Açıyorum.');
  assert.deepEqual(actions, [
    { type: 'pc', do: 'app', name: 'not defteri' },
    { type: 'pc', do: 'path', path: 'indirilenler' },
    { type: 'pc', do: 'volume', dir: 'kis', steps: 3 },
    { type: 'pc', do: 'media', key: 'sonraki' },
    { type: 'pc', do: 'lock' },
    { type: 'pc', do: 'window', screen: 2, place: 'sag' },
  ]);
});

test('yardimci yalnizca izin listesindekini yapar', () => {
  assert.deepEqual(plan({ do: 'app', name: 'Not Defteri' }).args, ['/d', '/c', 'start', '""', 'notepad']);
  assert.throws(() => plan({ do: 'app', name: 'cmd' }), /izin listesinde yok/);
  assert.throws(() => plan({ do: 'app', name: 'powershell' }), /izin listesinde yok/);
  assert.throws(() => plan({ do: 'app', name: 'chrome & del C:\\x' }), /izin listesinde yok/);
  const exists = () => true;
  assert.equal(plan({ do: 'path', path: 'belgeler' }, { home: 'C:\\Users\\a', exists }).args[0], 'C:\\Users\\a\\Documents');
  assert.throws(() => plan({ do: 'path', path: 'C:\\x\\kotu.exe' }, { exists }), /açılmaz/);
  assert.throws(() => plan({ do: 'path', path: 'C:\\x\\kotu.BAT' }, { exists }), /açılmaz/);
  assert.throws(() => plan({ do: 'path', path: 'goreli\\yol' }, { exists }), /tam yol/);
  assert.throws(() => plan({ do: 'url', url: 'file:///C:/Windows' }), /http/);
  assert.equal(plan({ do: 'url', url: 'https://youtube.com' }).args[1], 'https://youtube.com/');
  const w = plan({ do: 'window', screen: '2; rm -rf', place: 'sag' });
  assert.equal(w.env.NERV_SCREEN, '1');
  assert.equal(w.env.NERV_PLACE, 'sag');
  assert.equal(plan({ do: 'window', screen: 3, place: 'kotu' }).env.NERV_PLACE, 'tam');
  assert.equal(plan({ do: 'volume', dir: 'ac', steps: 50 }).env.NERV_TIMES, '20');
  for (const d of ['delete', 'move', 'type', 'run', 'shell', undefined]) assert.throws(() => plan({ do: d }), /kapalı/);
  // kendi eklenen program: dosya varsa izinli
  assert.equal(plan({ do: 'app', name: 'Oyun' }, { apps: { oyun: 'D:\\Oyun\\oyun.exe' }, exists }).cmd, 'D:\\Oyun\\oyun.exe');
});

test('eslestirme, komut kuyrugu ve sonuc gunlugu', async () => {
  const { data, call } = setup();
  // eslesmeden komut gitmez
  assert.equal((await call('/api/pc/poll', { device: 'x'.repeat(32) })).status, 401);
  // sifresiz eslestirme olmaz
  assert.equal((await call('/api/pc/pair', { method: 'POST', pass: 'yanlis' })).status, 401);
  const { key } = await (await call('/api/pc/pair', { method: 'POST' })).json();
  assert.ok(key.length >= 30);
  assert.ok(!JSON.stringify(data.get('pcs')).includes(key), 'anahtarin kendisi saklanmaz');
  assert.deepEqual(await (await call('/api/pc/poll', { device: key })).json(), { commands: [] });
  assert.ok((await (await call('/api/pc')).json()).seenAt);

  // Nerv cevabindaki PC komutu kuyruga girer
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: 'Not defterini açıyorum. [[PC is=program ad="not defteri"]]' } }] });
  };
  try {
    const r = await (await call('/api/chat', { method: 'POST', body: { text: 'Nerv not defterini aç' } })).json();
    assert.equal(r.reply, 'Not defterini açıyorum.');
    assert.equal(r.notice, null);
    assert.deepEqual(r.actions, []);
  } finally {
    globalThis.fetch = realFetch;
  }
  const { commands } = await (await call('/api/pc/poll', { device: key })).json();
  assert.equal(commands.length, 1);
  assert.deepEqual(commands[0].action, { type: 'pc', do: 'app', name: 'not defteri' });
  assert.deepEqual((await (await call('/api/pc/poll', { device: key })).json()).commands, [], 'komut bir kez verilir');
  await call('/api/pc/result', { method: 'POST', device: key, body: { id: commands[0].id, do: 'app', ok: true, message: 'program: not defteri' } });
  const st = await (await call('/api/pc')).json();
  assert.equal(st.log.at(-1).message, 'program: not defteri');

  // eski komut calistirilmaz
  data.set(`pcqueue:${data.get('pcs')[0].id}`, [{ id: 'eski', at: Date.now() - 120_000, action: { type: 'pc', do: 'lock' } }]);
  assert.deepEqual((await (await call('/api/pc/poll', { device: key })).json()).commands, []);

  // baglanti kaldirilinca anahtar gecersiz
  await call('/api/pc', { method: 'DELETE' });
  assert.equal((await call('/api/pc/poll', { device: key })).status, 401);
});

test('yardimci bagli degilse PC komutu icin uyari doner', async () => {
  const { call } = setup();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: 'Kilitliyorum. [[PC is=kilitle]]' } }] });
  };
  try {
    const r = await (await call('/api/chat', { method: 'POST', body: { text: 'ekranı kilitle' } })).json();
    assert.match(r.notice, /bağlı değil/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

import { serverFrom, DEFAULT_SERVER } from '../desktop/nerv-pc.mjs';

test('gecersiz adres yazilirsa varsayilan Nerv adresi kullanilir', () => {
  for (const s of ['merhaba', '', undefined, 'ftp://x.com', 'http://kotu.com', 'nerv']) assert.equal(serverFrom(s), DEFAULT_SERVER, String(s));
  assert.equal(serverFrom('https://nerv.ahmettetik-tr.workers.dev/'), DEFAULT_SERVER);
  assert.equal(serverFrom('http://localhost:8794'), 'http://localhost:8794');
});

test('yeni anahtar olusturulunca eskisi gecersiz olur', async () => {
  const { call } = setup();
  const { key: eski } = await (await call('/api/pc/pair', { method: 'POST' })).json();
  assert.equal((await call('/api/pc/poll', { device: eski })).status, 200);
  const { key: yeni } = await (await call('/api/pc/pair', { method: 'POST' })).json();
  assert.equal((await call('/api/pc/poll', { device: eski })).status, 401);
  assert.equal((await call('/api/pc/poll', { device: yeni })).status, 200);
});
