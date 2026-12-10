import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pbkdf2Sync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { handle } from '../brain/core.mjs';
import { bridgeIntent } from '../brain/bridge.mjs';
import { claudeArgs, childEnv, streamParser, createBridge, findClaude } from '../desktop/kopru.mjs';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.mjs');

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '12'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (p, { method = 'GET', body, device, pass = 'dogru-sifre-1' } = {}) => handle(new Request(`http://x${p}`, {
    method,
    headers: { ...(device ? { 'x-nerv-device': device } : { authorization: `Bearer ${pass}` }), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }), store);
  const j = async (p, o) => (await call(p, o)).json();
  return { data, store, call, j };
}

/** Groq'u taklit eder; Claude yapilandirilmadigi icin normal beyin Groq'tur. */
function fakeGroq(reply = 'Normal beyinden cevap.') {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: reply } }] });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('claude -p argumanlari: salt okunur, kabuksuz, abonelikle', () => {
  const a = claudeArgs({ prompt: 'Dosyalarda ne var?', memory: 'Adil (test verisi)' });
  const v = (f) => a[a.indexOf(f) + 1];
  assert.equal(a[0], '-p');
  assert.equal(v('-p'), 'Dosyalarda ne var?');
  assert.equal(v('--output-format'), 'stream-json');
  assert.ok(a.includes('--verbose') && a.includes('--include-partial-messages'));
  assert.equal(v('--tools'), 'Read,Grep,Glob');
  assert.equal(v('--allowedTools'), 'Read,Grep,Glob');
  for (const t of ['Bash', 'Edit', 'Write', 'NotebookEdit', 'mcp__*', 'WebSearch']) assert.ok(v('--disallowedTools').split(',').includes(t), t);
  assert.equal(v('--permission-mode'), 'dontAsk');
  assert.equal(v('--setting-sources'), 'user');
  assert.ok(a.includes('--strict-mcp-config'));
  assert.ok(!a.includes('--bare'), 'abonelik girisi icin --bare kullanilmaz');
  assert.ok(!a.includes('--add-dir'));
  assert.match(v('--append-system-prompt'), /test verisi/);
  // devam eden oturum: --resume, sistem eki tekrar eklenmez
  const r = claudeArgs({ prompt: 'devam', resume: '11111111-2222-3333-4444-555555555555' });
  assert.equal(r[r.indexOf('--resume') + 1], '11111111-2222-3333-4444-555555555555');
  assert.ok(!r.includes('--append-system-prompt'));
  assert.throws(() => claudeArgs({ prompt: 'x', resume: '--dangerously' }), /bozuk/);
  assert.throws(() => claudeArgs({ prompt: '  ' }), /boş/);
  // web aramasi yalnizca istenirse
  const w = claudeArgs({ prompt: 'x', web: true });
  assert.equal(w[w.indexOf('--tools') + 1], 'Read,Grep,Glob,WebSearch');
  assert.ok(!w[w.indexOf('--disallowedTools') + 1].split(',').includes('WebSearch'));
});

test('cocuk surece API anahtari aktarilmaz', () => {
  const env = childEnv({ PATH: '/bin', USERPROFILE: 'C:/u', ANTHROPIC_API_KEY: 'sk-test', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_USE_BEDROCK: '1' });
  assert.deepEqual(env, { PATH: '/bin', USERPROFILE: 'C:/u' });
});

test('stream-json akisi metne cevrilir', () => {
  const p = streamParser();
  const lines = [
    { type: 'system', subtype: 'init', session_id: 'abcd1234-ef' },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Mer' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } },
    { type: 'stream_event', parent_tool_use_id: 'x', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ALT' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'haba' } } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Merhaba' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Merhaba', session_id: 'abcd1234-ef', total_cost_usd: 0.01 },
  ].map((o) => JSON.stringify(o)).join('\n');
  // satir ortasindan bolunmus parcalar
  const got = p.push(lines.slice(0, 50)) + p.push(lines.slice(50)) + p.end();
  assert.equal(got, 'Merhaba');
  assert.equal(p.out.session, 'abcd1234-ef');
  assert.equal(p.out.cost, 0.01);
  assert.equal(p.out.error, null);
  // hata sonucu
  const e = streamParser();
  e.push(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' })}\n`);
  assert.match(e.out.error, /login/);
});

test('claude programi kabuksuz bulunur', () => {
  const ex = (set) => (p) => set.has(p);
  const big = () => 381_000_000;
  const home = path.join('C:', 'Users', 'x');
  const exe = path.join(home, '.local', 'bin', 'claude.exe');
  const win = { platform: 'win32', size: big };
  assert.deepEqual(findClaude({}, { env: { PATH: '', USERPROFILE: home }, exists: ex(new Set([exe])), ...win }), { cmd: exe, pre: [] });
  // eski npm surumu (cli.js)
  const cli = path.join('C:', 'AppData', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
  assert.deepEqual(findClaude({}, { env: { PATH: '', APPDATA: path.join('C:', 'AppData') }, exists: ex(new Set([cli])), ...win }), { cmd: process.execPath, pre: [cli] });
  assert.throws(() => findClaude({}, { env: { PATH: '' }, exists: () => false, ...win }), /bulunamadı/);
});

test('npm 2.1.x: yalniz claude.cmd ve paketin icindeki claude.exe var; PATH eksik gorev baglaminda da bulunur', () => {
  const home = path.join('C:', 'Users', 'nerv');
  const npmDir = path.join(home, 'AppData', 'Roaming', 'npm');
  const pkg = path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code');
  const binExe = path.join(pkg, 'bin', 'claude.exe');
  const platExe = path.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code-win32-x64', 'claude.exe');
  const wrapper = path.join(pkg, 'cli-wrapper.cjs');
  const files = new Map([[path.join(npmDir, 'claude.cmd'), 400], [binExe, 381_000_000], [platExe, 381_000_000], [wrapper, 10_000]]);
  const opts = (m) => ({ env: { PATH: path.join('C:', 'Windows', 'System32'), USERPROFILE: home }, exists: (p) => m.has(p), size: (p) => m.get(p) || 0, platform: 'win32' });
  // APPDATA yok (gorev baglami), USERPROFILE'dan bulunur; kurulum sonrasi kopyalanan program
  assert.deepEqual(findClaude({}, opts(files)), { cmd: binExe, pre: [] });
  // kurulum betigi calismamis: bin\claude.exe 500 baytlik yer tutucu -> platform paketindeki program
  const stub = new Map(files); stub.set(binExe, 500);
  assert.deepEqual(findClaude({}, opts(stub)), { cmd: platExe, pre: [] });
  // platform paketi de yoksa yedek baslatici node ile
  const onlyWrap = new Map(stub); onlyWrap.delete(platExe);
  assert.deepEqual(findClaude({}, opts(onlyWrap)), { cmd: process.execPath, pre: [wrapper] });
  // yalniz claude.cmd: cmd uzerinden calistirilmaz, acik hata ve oneri
  const onlyCmd = new Map([[path.join(npmDir, 'claude.cmd'), 400]]);
  assert.throws(() => findClaude({}, opts(onlyCmd)), (e) => /bulunamadı/.test(e.message) && e.message.includes(npmDir) && /claudePath/.test(e.message));
});

test('claudePath ayari her seyden once gelir; yoksa acik hata', () => {
  const p = path.join('D:', 'Araclar', 'claude.exe');
  const other = path.join('C:', 'Users', 'x', '.local', 'bin', 'claude.exe');
  const exists = (q) => q === p || q === other;
  assert.deepEqual(findClaude({ claudePath: p }, { env: { PATH: '', USERPROFILE: path.join('C:', 'Users', 'x') }, exists, size: () => 4e8, platform: 'win32' }), { cmd: p, pre: [] });
  assert.throws(() => findClaude({ claudePath: path.join('D:', 'yok.exe') }, { env: {}, exists, platform: 'win32' }), /claudePath bulunamadı/);
  const wrap = path.join('D:', 'x', 'cli-wrapper.cjs');
  assert.deepEqual(findClaude({ claudePath: wrap }, { env: {}, exists: () => true, platform: 'win32' }), { cmd: process.execPath, pre: [wrap] });
});

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-kopru-'));
}

test('sahte claude sureciyle uctan uca: arguman dizisi, klasor, akis, oturum', async () => {
  const dir = tmpDir();
  const out = path.join(dir, 'args.json');
  process.env.FAKE_CLAUDE_OUT = out;
  process.env.ANTHROPIC_API_KEY = 'sk-test-olmamali';
  const logs = [];
  const parts = [];
  try {
    const br = createBridge({ cfg: { bridgeDir: dir, claudePath: FAKE }, log: (e) => logs.push(e) });
    // tirnak ve kabuk karakterleri oldugu gibi gider
    const prompt = 'Merhaba "tek" kelime & echo HACK | del *';
    await br.run({ id: 'job1', prompt }, async (p) => { parts.push(p); return { cancel: false }; });
    const seen = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(seen.args[seen.args.indexOf('-p') + 1], prompt);
    assert.equal(fs.realpathSync(seen.cwd), fs.realpathSync(dir));
    assert.equal(seen.apiKey, null, 'API anahtari cocuk surece gecmez');
    const text = parts.map((p) => p.text).join('');
    assert.equal(text, 'Merhaba Adil. Bu bir deneme cevabı.');
    const last = parts.at(-1);
    assert.equal(last.done, true);
    assert.equal(last.ok, true);
    assert.equal(last.session, '11111111-2222-3333-4444-555555555555');
    assert.ok(parts.every((p, i) => p.seq === i), 'parcalar sirali');
    assert.ok(logs.some((l) => l.olay === 'kopru-bitti' && l.ok));
  } finally {
    delete process.env.FAKE_CLAUDE_OUT;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('sahte claude: durdur ve zaman asimi sureci oldurur, ayni anda tek istek', async () => {
  const dir = tmpDir();
  const br = createBridge({ cfg: { bridgeDir: dir, claudePath: FAKE }, log: () => {} });
  const parts = [];
  const p = br.run({ id: 'yavas', prompt: 'YAVAS cevap' }, async (x) => { parts.push(x); return {}; });
  await new Promise((r) => setTimeout(r, 400));
  // ikinci istek reddedilir
  const second = [];
  await br.run({ id: 'iki', prompt: 'baska' }, async (x) => { second.push(x); return {}; });
  assert.match(second[0].error, /önceki/);
  assert.equal(br.cancel('yavas'), true);
  await p;
  assert.equal(parts.at(-1).error, 'durduruldu');
  assert.equal(br.busy(), false);

  const t = createBridge({ cfg: { bridgeDir: dir, claudePath: FAKE }, log: () => {}, timeoutMs: 500 });
  const tp = [];
  await t.run({ id: 'zaman', prompt: 'YAVAS' }, async (x) => { tp.push(x); return {}; });
  assert.match(tp.at(-1).error, /zaman aşımı/);

  // Nerv "dur" derse parca cevabinda cancel gelir
  const c = createBridge({ cfg: { bridgeDir: dir, claudePath: FAKE }, log: () => {} });
  const cp = [];
  await c.run({ id: 'iptal', prompt: 'YAVAS' }, async (x) => { cp.push(x); return { cancel: true }; });
  assert.equal(cp.at(-1).error, 'durduruldu');
});

test('klasor ayarli degilse calismaz', async () => {
  const br = createBridge({ cfg: {}, log: () => {} });
  const parts = [];
  await br.run({ id: 'k', prompt: 'x' }, async (p) => { parts.push(p); return {}; });
  assert.match(parts[0].error, /klasörü/);
});

test('sesli komutlar ayirt edilir', () => {
  assert.deepEqual(bridgeIntent("Nerv, Claude'a sor: masaüstündeki rapor ne diyor?"), { op: 'ask', prompt: 'masaüstündeki rapor ne diyor?', fresh: false });
  assert.deepEqual(bridgeIntent("Nerv klod'a sor bu klasörde kaç dosya var"), { op: 'ask', prompt: 'bu klasörde kaç dosya var', fresh: false });
  assert.deepEqual(bridgeIntent("Nerv bunu Claude'a ilet"), { op: 'forward', prompt: '', fresh: false });
  assert.deepEqual(bridgeIntent('Nerv Claude ile devam et'), { op: 'continue', prompt: 'Devam et.' });
  assert.deepEqual(bridgeIntent("Nerv yeni konu, Claude'a sor: README ne anlatıyor"), { op: 'ask', prompt: 'README ne anlatıyor', fresh: true });
  assert.equal(bridgeIntent("Nerv Claude'da yeni konu aç").op, 'new');
  assert.deepEqual(bridgeIntent('Nerv köprü modunu aç'), { op: 'mode', on: true });
  assert.deepEqual(bridgeIntent('köprü modunu kapat'), { op: 'mode', on: false });
  assert.equal(bridgeIntent('Nerv dur'), null, 'calisan is yokken "dur" kopruye gitmez');
  assert.deepEqual(bridgeIntent('Nerv dur', { running: true }), { op: 'stop' });
  assert.equal(bridgeIntent('Nerv hava nasıl'), null);
  assert.equal(bridgeIntent('Nerv hava nasıl', { mode: true }), null, 'hava Nerv\'in kendi isi; kopru modunda da Nerv cevaplar');
  assert.deepEqual(bridgeIntent('Nerv masaüstündeki klasörde kaç dosya var', { mode: true }), { op: 'ask', prompt: 'masaüstündeki klasörde kaç dosya var', viaMode: true });
});

test('sunucu: soru yardimciya gider, akis sayfaya gelir, oturum surer', async () => {
  const { data, j, call } = setup();
  const { key } = await j('/api/pc/pair', { method: 'POST', body: { name: 'Ev' } });
  await call('/api/pc/hello', { method: 'POST', device: key, body: { bridge: { dir: 'Nerv Kopru', ready: true } } });
  await j('/api/kb', { method: 'POST', body: { kind: 'tercihler', title: 'Kahve', text: 'Test kişisi şekersiz kahve içer.' } });

  const r = await j('/api/chat', { method: 'POST', body: { text: "Nerv, Claude'a sor: klasörde ne var?" } });
  assert.equal(r.reply, "Claude'a soruyorum.");
  const id = r.actions[0].id;
  assert.equal(r.actions[0].type, 'bridge');
  const { commands } = await j('/api/pc/poll', { device: key });
  const a = commands[0].action;
  assert.equal(a.do, 'claude_sor');
  assert.equal(a.job, id);
  assert.equal(a.prompt, 'klasörde ne var?');
  assert.equal(a.resume, undefined);
  assert.match(a.memory, /şekersiz kahve/, 'yeni oturuma hafiza ozeti eklenir');

  // yardimci parcalari yollar, sayfa okur
  assert.deepEqual(await j('/api/pc/bridge', { method: 'POST', device: key, body: { id, seq: 0, text: 'Merhaba. ', session: 'sess-1234-abcd' } }), { cancel: false });
  let rd = await j(`/api/bridge/read?id=${id}&from=0`);
  assert.deepEqual([rd.status, rd.text], ['running', 'Merhaba. ']);
  await j('/api/pc/bridge', { method: 'POST', device: key, body: { id, seq: 0, text: 'Merhaba. ' } }); // tekrar gelen parca eklenmez
  await j('/api/pc/bridge', { method: 'POST', device: key, body: { id, seq: 1, text: 'İki dosya var.', done: true, ok: true, cost: 0.02 } });
  rd = await j(`/api/bridge/read?id=${id}&from=9`);
  assert.deepEqual([rd.status, rd.text, rd.len], ['done', 'İki dosya var.', 23]);
  const st = await j('/api/bridge');
  assert.equal(st.history[0].a, 'Merhaba. İki dosya var.');
  assert.equal(st.session, true);
  assert.equal(st.dir, 'Nerv Kopru');
  assert.equal(st.online, true);

  // ikinci soru ayni oturumu surdurur; hafiza yalniz yedek olarak gider (oturum bulunamazsa yeni oturumda kullanilir)
  await j('/api/chat', { method: 'POST', body: { text: 'Nerv Claude ile devam et' } });
  const c2 = (await j('/api/pc/poll', { device: key })).commands[0].action;
  assert.equal(c2.resume, 'sess-1234-abcd');
  assert.equal(c2.prompt, 'Devam et.');
  assert.ok(!claudeArgs({ prompt: c2.prompt, resume: c2.resume, memory: c2.memory }).join(' ').includes('kahve'), 'surdurulen oturuma hafiza eklenmez');

  // "dur": durdurma komutu yardimciya gider, sonraki parcaya cancel doner
  const stop = await j('/api/chat', { method: 'POST', body: { text: 'Nerv dur' } });
  assert.equal(stop.reply, 'Durdurdum.');
  assert.deepEqual((await j('/api/pc/poll', { device: key })).commands[0].action, { do: 'claude_dur', job: c2.job });
  assert.deepEqual(await j('/api/pc/bridge', { method: 'POST', device: key, body: { id: c2.job, seq: 0, text: 'geç' } }), { cancel: true });

  // yeni konu: oturum sifirlanir, hafiza yine eklenir
  await j('/api/chat', { method: 'POST', body: { text: "Nerv yeni konu, Claude'a sor: test" } });
  const c3 = (await j('/api/pc/poll', { device: key })).commands[0].action;
  assert.equal(c3.resume, undefined);
  assert.ok(c3.memory);

  // baska makinenin anahtari bu isin parcasini yazamaz
  const { key: k2 } = await j('/api/pc/pair', { method: 'POST', body: { name: 'Sunucu' } });
  assert.deepEqual(await j('/api/pc/bridge', { method: 'POST', device: k2, body: { id: c3.job, seq: 0, text: 'sahte' } }), { cancel: true });
  assert.equal((await j(`/api/bridge/read?id=${c3.job}`)).text, '');

  // hafiza ozeti ayari kapatilabilir
  await j('/api/bridge/settings', { method: 'POST', body: { memory: false } });
  await j('/api/bridge/ask', { method: 'POST', body: { text: 'x', fresh: true } });
  const c4 = (await j('/api/pc/poll', { device: key })).commands.find((c) => c.action.do === 'claude_sor').action;
  assert.equal(c4.memory, undefined);
  assert.ok(!JSON.stringify([...data.keys()]).includes(key));
});

test('yardimci bagli degilse soylenir, evet denirse normal beyin cevaplar', async () => {
  const { data, j } = setup();
  const g = fakeGroq();
  try {
    const r = await j('/api/chat', { method: 'POST', body: { text: "Nerv Claude'a sor: bugün ne yapsam" } });
    assert.match(r.reply, /eşleşmemiş.*İstersen ben cevaplayayım/s);
    assert.equal(g.calls.length, 0, 'model cagrilmadi');
    const y = await j('/api/chat', { method: 'POST', body: { text: 'evet' } });
    assert.equal(y.reply, 'Normal beyinden cevap.');
    // eslesmis ama uzun suredir gorulmemis makine: bagli degil
    const { key } = await j('/api/pc/pair', { method: 'POST' });
    await j('/api/pc/poll', { device: key });
    const pcs = data.get('pcs');
    data.set('pcs', pcs.map((d) => ({ ...d, seenAt: Date.now() - 600_000 })));
    const r2 = await j('/api/chat', { method: 'POST', body: { text: "Nerv Claude'a sor: x" } });
    assert.match(r2.reply, /şu an bağlı değil/);
  } finally {
    g.restore();
  }
});

test('kopru modu acikken her soru kopruye gider; sesle acilip kapanir', async () => {
  const { j } = setup();
  const { key } = await j('/api/pc/pair', { method: 'POST' });
  await j('/api/pc/poll', { device: key });
  assert.equal((await j('/api/chat', { method: 'POST', body: { text: 'Nerv köprü modunu aç' } })).reply.startsWith('Köprü modu açık'), true);
  const r = await j('/api/chat', { method: 'POST', body: { text: 'Nerv bu projede kaç test var' } });
  assert.equal(r.actions[0].type, 'bridge');
  assert.equal((await j('/api/pc/poll', { device: key })).commands[0].action.prompt, 'bu projede kaç test var');
  await j('/api/chat', { method: 'POST', body: { text: 'Nerv köprü modunu kapat' } });
  assert.equal((await j('/api/bridge')).settings.mode, false);
});

test('birden cok makine: komutlar Ayarlar\'da secilen etkin makineye gider', async () => {
  const { j } = setup();
  const { key: ev } = await j('/api/pc/pair', { method: 'POST', body: { name: 'Ev' } });
  const { key: sunucu, device } = await j('/api/pc/pair', { method: 'POST', body: { name: 'Bulut sunucu' } });
  await j('/api/pc/poll', { device: ev });
  await j('/api/pc/poll', { device: sunucu });
  let st = await j('/api/pc');
  assert.equal(st.devices.length, 2);
  assert.equal(st.devices.find((d) => d.active).name, 'Ev', 'ilk eslesen etkin');
  await j('/api/pc/active', { method: 'POST', body: { id: device.id } });
  await j('/api/bridge/ask', { method: 'POST', body: { text: 'merhaba' } });
  assert.equal((await j('/api/pc/poll', { device: ev })).commands.length, 0);
  assert.equal((await j('/api/pc/poll', { device: sunucu })).commands[0].action.do, 'claude_sor');
  // makine kaldirilinca anahtari gecersiz, etkin olan digerine gecer
  await j(`/api/pc?id=${device.id}`, { method: 'DELETE' });
  st = await j('/api/pc');
  assert.equal(st.devices.length, 1);
  assert.equal(st.active, st.devices[0].id);
});

import { firstSpoken, setBridgeLength } from '../web/src/bridge-ui.js';

test('sesli okunacak ilk cumle', () => {
  setBridgeLength('kisa');
  assert.equal(firstSpoken('Klasörde üç dosya var: README, notlar ve'), null, 'cumle bitmeden okunmaz');
  assert.equal(firstSpoken('Klasörde üç dosya var. Birincisi README.'), 'Klasörde üç dosya var. Birincisi README.');
  assert.equal(firstSpoken('Evet. Klasörde README.md dosyası var ve proje kurulumunu anlatıyor. Ayrıca...'), 'Evet. Klasörde README.md dosyası var ve proje kurulumunu anlatıyor.');
  assert.equal(firstSpoken('**Kısa cevap:** üç dosya var ve hepsi metin dosyası, ayrıntı aşağıda.\n\n```js\nx\n```'), 'Kısa cevap: üç dosya var ve hepsi metin dosyası, ayrıntı aşağıda.');
  assert.equal(firstSpoken('Bitmemiş ama iş bitti', true), 'Bitmemiş ama iş bitti');
  assert.ok(firstSpoken(`${'uzun '.repeat(100)}.`).length <= 260);
});
