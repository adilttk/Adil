// Yardimci: sunucu hatasinda ayrintili ama guvenli gunluk satiri, artan bekleme; kopru: bozuk oturumda tek yeniden deneme.
// Tum veriler uydurmadir; gercek sunucuya istek yapilmaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { errorDetail, nextWait } from '../desktop/nerv-pc.mjs';
import { createBridge, resumeFailed, sessionWhere, FRESH_NOTICE } from '../desktop/kopru.mjs';
import { sessionOf, bridgePart } from '../brain/bridge.mjs';

const KEY = 'deneme-cihaz-anahtari-0123456789abcdef';

test('hata ayrintisi: kod, sorgusuz yol, govdenin ilk 200 karakteri; anahtar ve sifre maskelenir', () => {
  const d = errorDetail(500, '/api/pc/poll?wait=25&x=1', JSON.stringify({ error: 'Beyinde bir hata oldu.', detail: `boom ${KEY} password=gizli123 Bearer abc`, code: 'beyin' }) + 'x'.repeat(400), KEY);
  assert.equal(d.status, 500);
  assert.equal(d.path, '/api/pc/poll');
  assert.ok(d.body.length <= 200);
  assert.match(d.body, /Beyinde bir hata oldu/);
  assert.ok(!d.body.includes(KEY));
  assert.ok(!d.body.includes('gizli123'));
  assert.equal(errorDetail(500, '/api/x', 'not json').code, null);
  assert.equal(errorDetail(503, '/api/x', '{"code":"kota"}').code, 'kota');
});

test('artan bekleme: 5xx/ag hatasinda en az 5 sn, katlanarak en cok 5 dk; kota doluysa 15 dk', () => {
  assert.equal(nextWait(100, { status: 500 }), 5_000);
  assert.equal(nextWait(5_000, { status: 500 }), 10_000);
  assert.equal(nextWait(200_000, { status: 502 }), 300_000);
  assert.equal(nextWait(100, {}), 5_000, 'ag hatasi');
  assert.equal(nextWait(100, { status: 503, code: 'kota' }), 900_000);
  assert.equal(nextWait(100, { status: 400 }), 2_000);
});

test('gercek yardimci 500 alinca gunluge kod/yol/govde yazar, anahtari yazmaz ve sik sik denemez', { timeout: 30_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-500-'));
  let polls = 0;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/api/pc/poll')) polls++;
    res.writeHead(req.url.startsWith('/api/pc/poll') ? 500 : 200, { 'content-type': 'application/json' });
    res.end(req.url.startsWith('/api/pc/poll') ? JSON.stringify({ error: 'Beyinde bir hata oldu.', detail: `iç hata ${KEY}`, code: 'beyin' }) : '{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ server: `http://127.0.0.1:${srv.address().port}`, key: KEY }));
  const child = spawn(process.execPath, [path.resolve('desktop', 'nerv-pc.mjs')], { env: { ...process.env, NERV_PC_DIR: dir }, stdio: 'ignore' });
  try {
    const logFile = path.join(dir, 'nerv-pc.log');
    const t0 = Date.now();
    while (!(fs.existsSync(logFile) && fs.readFileSync(logFile, 'utf8').includes('"hata"')) && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 3_000));
    const log = fs.readFileSync(logFile, 'utf8');
    const line = log.split(/\r?\n/).find((l) => l.includes('"hata"'));
    assert.ok(line, log);
    const e = JSON.parse(line);
    assert.equal(e.durum, 500);
    assert.equal(e.yol, '/api/pc/poll');
    assert.match(e.govde, /Beyinde bir hata oldu/);
    assert.ok(!log.includes(KEY), 'anahtar gunlukte yok');
    assert.equal(polls, 1, 'ilk hatadan sonra en az 5 sn beklenir');
  } finally {
    child.kill();
    srv.close();
    await new Promise((r) => child.once('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- Kopru oturumu ---------------------------------------------------------------

test('oturum ozeti makine, kullanici ve klasore baglidir', () => {
  const a = sessionWhere({ cwd: 'C:\\Isler', host: 'SUNUCU', user: 'nerv' });
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, sessionWhere({ cwd: 'c:\\isler', host: 'sunucu', user: 'NERV' }));
  assert.notEqual(a, sessionWhere({ cwd: 'C:\\Isler', host: 'SUNUCU', user: 'Administrator' }));
  assert.notEqual(a, sessionWhere({ cwd: 'C:\\Isler', host: 'BASKA', user: 'nerv' }));
  assert.notEqual(a, sessionWhere({ cwd: 'D:\\Isler', host: 'SUNUCU', user: 'nerv' }));
});

test('yeniden deneme yalniz hicbir sey yapilmadiysa', () => {
  const bos = { text: '', toolUses: 0, denials: 0, audit: [] };
  assert.ok(resumeFailed({ out: { ...bos, error: 'error_during_execution' }, code: 1 }));
  assert.ok(resumeFailed({ out: bos, code: 1, stderr: 'No conversation found with session ID: abc' }));
  assert.ok(!resumeFailed({ out: { ...bos, error: 'error_during_execution', toolUses: 1 }, code: 1 }), 'arac calisti');
  assert.ok(!resumeFailed({ out: { ...bos, error: 'error_during_execution', text: 'yarim' }, code: 1 }), 'cikti var');
  assert.ok(!resumeFailed({ out: { ...bos, error: 'error_during_execution' }, code: 1, gateUsed: true }), 'onay istendi');
  assert.ok(!resumeFailed({ out: { ...bos, error: 'error_during_execution' }, code: 1, cancelled: true }));
  assert.ok(!resumeFailed({ out: { ...bos, error: 'error_during_execution' }, code: 1, timedOut: true }));
  assert.ok(!resumeFailed({ out: { ...bos, error: 'Not logged in' }, code: 1 }), 'baska hata');
  assert.ok(!resumeFailed({ out: bos, code: 0 }));
});

/** Sahte claude: her calistirmada siradaki senaryoyu oynatir. */
function fakeSpawn(scenarios, calls) {
  return (cmd, args) => {
    calls.push(args);
    const sc = scenarios[calls.length - 1];
    const ch = new EventEmitter();
    ch.stdout = new PassThrough();
    ch.stderr = new PassThrough();
    ch.exitCode = null;
    ch.kill = () => {};
    setImmediate(() => {
      for (const l of sc.lines || []) ch.stdout.write(`${JSON.stringify(l)}\n`);
      if (sc.stderr) ch.stderr.write(sc.stderr);
      ch.stdout.end();
      ch.stderr.end();
      setImmediate(() => { ch.exitCode = sc.code ?? 0; ch.emit('close', sc.code ?? 0); });
    });
    return ch;
  };
}

function bridgeFor(scenarios, dir) {
  const calls = [];
  const logs = [];
  const sent = [];
  const exe = path.join(dir, 'claude.cjs');
  fs.writeFileSync(exe, '');
  const b = createBridge({ cfg: { bridgeDir: dir, claudePath: exe }, log: (e) => logs.push(e), spawnFn: fakeSpawn(scenarios, calls) });
  return { b, calls, logs, sent, send: async (x) => { sent.push(x); return {}; } };
}

const ok = (sid, text) => [
  { type: 'system', subtype: 'init', session_id: sid, tools: ['Read'] },
  { type: 'assistant', session_id: sid, message: { content: [{ type: 'text', text }] } },
  { type: 'result', subtype: 'success', session_id: sid, result: text },
];

test('kopru: eski oturum bulunamazsa kimlik sifirlanir, ayni soru yeni oturumla BIR kez sorulur ve kullaniciya kisa bilgi gider', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-oturum-'));
  try {
    const { b, calls, logs, sent, send } = bridgeFor([
      { lines: [{ type: 'result', subtype: 'error_during_execution', is_error: true }], code: 1 },
      { lines: ok('yeni-oturum-1234', 'İki dosya var.') },
    ], dir);
    await b.run({ id: 'j1', prompt: 'Ne var?', resume: 'eski-oturum-9999', memory: 'deneme hafiza' }, send);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].includes('--resume'));
    assert.ok(!calls[1].includes('--resume'), 'ikinci deneme yeni oturum');
    assert.ok(calls[1].join(' ').includes('deneme hafiza'), 'yeni oturuma hafiza eklenir');
    const all = sent.map((x) => x.text || '').join('');
    assert.ok(all.startsWith(FRESH_NOTICE));
    assert.ok(!all.includes('eski-oturum') && !all.includes(dir), 'kimlik ve yol okunmaz');
    assert.ok(sent.some((x) => x.sessionReset === true));
    const last = sent[sent.length - 1];
    assert.equal(last.ok, true);
    assert.equal(last.session, 'yeni-oturum-1234');
    assert.match(last.where, /^[0-9a-f]{16}$/);
    assert.ok(logs.some((l) => l.olay === 'kopru-oturum-yok'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('kopru: ikinci deneme de basarisizsa ucuncu kez denenmez; arac calismissa hic tekrarlanmaz', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-oturum2-'));
  try {
    const fail = { lines: [{ type: 'result', subtype: 'error_during_execution', is_error: true }], code: 1 };
    const r1 = bridgeFor([fail, fail, fail], dir);
    await r1.b.run({ id: 'j2', prompt: 'x', resume: 'eski-oturum-9999' }, r1.send);
    assert.equal(r1.calls.length, 2);
    assert.equal(r1.sent[r1.sent.length - 1].ok, false);

    const yarim = { lines: [
      { type: 'assistant', session_id: 'eski-oturum-9999', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.txt' } }] } },
      { type: 'result', subtype: 'error_during_execution', is_error: true },
    ], code: 1 };
    const r2 = bridgeFor([yarim, fail], dir);
    await r2.b.run({ id: 'j3', prompt: 'x', resume: 'eski-oturum-9999' }, r2.send);
    assert.equal(r2.calls.length, 1, 'yarim kalan is tekrarlanmaz');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('kopru: kimlik baska makine/kullanici/klasorde olustuysa hic --resume denenmez', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-oturum3-'));
  try {
    const r = bridgeFor([{ lines: ok('yeni-oturum-5678', 'Tamam.') }], dir);
    await r.b.run({ id: 'j4', prompt: 'x', resume: 'eski-oturum-9999', resumeWhere: '0123456789abcdef' }, r.send);
    assert.equal(r.calls.length, 1);
    assert.ok(!r.calls[0].includes('--resume'));
    assert.ok((r.sent.map((x) => x.text || '').join('')).startsWith(FRESH_NOTICE));
    assert.ok(r.logs.some((l) => l.olay === 'kopru-oturum-sifirlandi'));
    // Ayni yerde olusmus kimlik kullanilir
    const r2 = bridgeFor([{ lines: ok('eski-oturum-9999', 'Devam.') }], dir);
    await r2.b.run({ id: 'j5', prompt: 'x', resume: 'eski-oturum-9999', resumeWhere: sessionWhere({ cwd: dir }) }, r2.send);
    assert.ok(r2.calls[0].includes('--resume'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sunucu: oturum {id, where} olarak saklanir, eski duz metin okunur, sifirlama silir', async () => {
  assert.deepEqual(sessionOf('eski-oturum-9999'), { id: 'eski-oturum-9999', where: null });
  assert.equal(sessionOf(null), null);
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  data.set('bridge:job', { id: 'j1', status: 'running', text: '', seq: -1, dev: 'd1' });
  await bridgePart(store, { id: 'j1', seq: 0, text: 'a', session: 'yeni-oturum-1234', where: 'abcdef0123456789' }, 'd1');
  assert.deepEqual(data.get('bridge:session'), { id: 'yeni-oturum-1234', where: 'abcdef0123456789' });
  await bridgePart(store, { id: 'j1', seq: 1, text: 'b', sessionReset: true }, 'd1');
  assert.equal(data.get('bridge:session'), null);
  await bridgePart(store, { id: 'j1', seq: 2, text: 'c', session: 'yeni-oturum-1234', where: 'KOTU' }, 'd1');
  assert.deepEqual(data.get('bridge:session'), { id: 'yeni-oturum-1234', where: null }, 'gecersiz ozet saklanmaz');
});

// --- Sayfa: "yaziyor..." da sonsuza kadar kalmaz -----------------------------------------
async function pageWith(apiImpl, t) {
  const listeners = {};
  globalThis.document = {
    hidden: false,
    querySelectorAll: () => [{ closest: () => null, offsetParent: {} }],
    addEventListener: (type, f) => { listeners[type] = f; },
  };
  globalThis.window = { addEventListener() {} };
  globalThis.history = { state: null, pushState() {}, back() {} };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const { initBridge, NO_ANSWER_TEXT } = await import('../web/src/bridge-ui.js');
  const logs = [];
  const said = [];
  const calls = [];
  const fakeEl = { addEventListener() {}, checked: false, textContent: '' };
  const ui = initBridge({ $: () => fakeEl, api: async (u) => { calls.push(u); return apiImpl(u); }, log: (k, m) => logs.push([k, m]), speak: (s) => said.push(s), refreshPanels: () => {} });
  const step = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return { ui, logs, said, calls, step, listeners, NO_ANSWER_TEXT };
}

test('sayfa: is uzun suredir hareketsizse durumu bir kez yeniden sorar, yine yoksa "cevap gelmedi" der ve yoklamayi birakir', { timeout: 20_000 }, async (t) => {
  const p = await pageWith(async (u) => {
    if (u.startsWith('/api/bridge/read')) return { status: 'running', text: '', len: 0, lastAt: 5 };
    if (u === '/api/bridge') return { job: null, history: [] };
    return {};
  }, t);
  p.ui.onAction({ id: 'j9' });
  for (let i = 0; i < 200 && p.ui.busy(); i++) await p.step(1000);
  assert.equal(p.ui.busy(), false, 'yoklama durdu');
  assert.equal(p.calls.filter((u) => u === '/api/bridge').length, 1, 'durum bir kez yeniden soruldu');
  assert.ok(p.logs.some(([k, m]) => k === 'err' && m.includes(p.NO_ANSWER_TEXT)));
  assert.deepEqual(p.said, ["Claude'dan cevap gelmedi."]);
  delete globalThis.document;
});

test('sayfa: okuma hep hata verse de yeniden sorunca biten isin cevabi gosterilir', { timeout: 20_000 }, async (t) => {
  const p = await pageWith(async (u) => {
    if (u.startsWith('/api/bridge/read')) throw new Error('Sunucu hata verdi (500)');
    if (u === '/api/bridge') return { job: null, history: [{ id: 'j8', a: 'Dosya oluştu.', status: 'done' }] };
    return {};
  }, t);
  p.ui.onAction({ id: 'j8' });
  for (let i = 0; i < 200 && p.ui.busy(); i++) await p.step(1000);
  assert.equal(p.ui.busy(), false);
  assert.ok(p.logs.some(([k, m]) => k === 'nerv' && m === 'Claude: Dosya oluştu.'));
  assert.deepEqual(p.said, ['Dosya oluştu.'], 'kopru cevabi kisa haliyle seslendirilir');
  delete globalThis.document;
});

test('sayfa: one gelince takip hemen surer', { timeout: 20_000 }, async (t) => {
  let reads = 0;
  const p = await pageWith(async (u) => { if (u.startsWith('/api/bridge/read')) { reads++; return { status: 'running', text: 'a', lastAt: reads }; } return {}; }, t);
  p.ui.onAction({ id: 'j7' });
  await p.step(300);
  const before = reads;
  p.listeners.visibilitychange();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(reads, before + 1, 'zamanlayici beklenmeden okundu');
  delete globalThis.document;
});

// --- Yardimci: sonuc gonderimi basarisizsa kaybolmaz --------------------------------------
test('kopru: sonuc gonderilemezse ayni sira numarasiyla artan beklemeyle yeniden gonderilir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-sonuc-'));
  try {
    const calls = [];
    const logs = [];
    const exe = path.join(dir, 'claude.cjs');
    fs.writeFileSync(exe, '');
    const got = [];
    let fails = 2;
    const send = async (x) => {
      if (x.done && fails > 0) { fails--; got.push({ ...x, failed: true }); throw new Error('Sunucu sorunu: Nerv 500 hatası verdi'); }
      got.push(x);
      return {};
    };
    const b = createBridge({ cfg: { bridgeDir: dir, claudePath: exe }, log: (e) => logs.push(e), spawnFn: fakeSpawn([{ lines: ok('oturum-abcdef12', 'Dosya oluştu.') }], calls), retryBaseMs: 20 });
    await b.run({ id: 'j6', prompt: 'x' }, send);
    const finals = got.filter((x) => x.done);
    assert.equal(finals.length, 3, '2 hata + 1 basari');
    assert.equal(new Set(finals.map((x) => x.seq)).size, 1, 'ayni sira numarasi (sunucu tekrari yok sayar)');
    assert.equal(finals[2].ok, true);
    assert.equal(logs.filter((l) => l.olay === 'kopru-gonderilemedi').length, 2);
    assert.ok(!logs.some((l) => l.olay === 'kopru-sonuc-gonderilemedi'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sunucu: sessizlikten dusurulen ise gec gelen sonuc yine yazilir; ara parca kabul edilmez', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const { bridgeRead } = await import('../brain/bridge.mjs');
  data.set('bridge:job', { id: 'j5', q: 'soru', status: 'running', text: 'Yapıyorum. ', seq: 3, dev: 'd1', at: Date.now() - 200_000, lastAt: Date.now() - 120_000 });
  const r1 = await bridgeRead(store, 'j5', 0);
  assert.equal(r1.status, 'error', 'sessizlik: is dustu');
  assert.deepEqual(await bridgePart(store, { id: 'j5', seq: 4, text: 'ara' }, 'd1'), { cancel: true });
  await bridgePart(store, { id: 'j5', seq: 5, text: 'Dosya oluştu.', done: true, ok: true, result: 'Dosya oluştu.' }, 'd1');
  const j = data.get('bridge:job');
  assert.equal(j.status, 'done');
  assert.equal(j.text, 'Yapıyorum. Dosya oluştu.');
  assert.equal(data.get('bridge:hist').find((h) => h.id === 'j5').status, 'done');
});
