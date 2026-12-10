// Gercek Chrome + gercek vad-web (sahte mikrofon aygiti): dinlemenin sessizce olmesi ve bekcinin onarmasi.
// 1) Kok neden kaniti: iz biterse vad.start() hicbir sey yapmaz (listening hala true); yeni mikrofon istenmez,
//    VAD bitmis izden yalnizca sessizlik isler (kare gelir ama hepsi sifir).
// 2) Bekci: izi biten mikrofonu durdurup yeniden kurar; kareler geri gelir.
// 3) Ses baglami askiya alinirsa (iOS "interrupted" benzeri) uyandirir.
// 4) Mikrofon dokunussuz verilmezse (NotAllowedError) "Dinlemeyi ac" ister; dokunus onarir.
// Gercek iPhone DEGILDIR. Calistirma: npm run build && node test/e2e/dinleme-bekci.mjs
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find((p) => existsSync(p));
if (!CHROME) { console.log('Chrome bulunamadı (CHROME_PATH ver); test atlandı.'); process.exit(0); }
if (!existsSync(path.join(ROOT, 'dist', 'vad'))) { console.log('Önce npm run build'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(os.tmpdir(), 'nerv-bekci-'));
const src = (f) => JSON.stringify(path.join(ROOT, f).replace(/\\/g, '/'));

writeFileSync(path.join(tmp, 'h.src.js'), `
import { MicVAD } from '@ricky0123/vad-web';
import { createMicGuard } from ${src('web/src/mic-guard.js')};
const S = window.S = { vad: null, stream: null, lastFrameAt: 0, frames: 0, gum: 0, energy: 0 };
const realGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
window.denyMic = false;
const openMic = async () => {
  if (window.denyMic) throw Object.assign(new Error('dokunus gerekli'), { name: 'NotAllowedError' });
  S.gum++;
  S.stream = await realGUM({ audio: true });
  S.lastFrameAt = Date.now();
  return S.stream;
};
const ctx = () => S.vad?._audioContext;
const micLive = () => { const t = S.stream?.getAudioTracks()[0]; return !!(S.vad?.listening && t && t.readyState === 'live'); };
window.boot = async () => {
  S.vad = await MicVAD.new({ model: 'v5', baseAssetPath: '/vad/', onnxWASMBasePath: '/ort/', startOnLoad: false,
    ortConfig: (o) => { o.env.wasm.numThreads = 1; }, getStream: openMic, resumeStream: openMic,
    onFrameProcessed: (p, f) => { S.lastFrameAt = Date.now(); S.frames++; for (let i = 0; i < f.length; i += 8) S.energy += Math.abs(f[i]); } });
  await S.vad.start();
  window.guard = createMicGuard({
    active: () => true,
    probe: () => ({ listening: !!S.vad.listening, track: S.stream?.getAudioTracks()[0] || null, ctxState: ctx()?.state, lastFrameAt: S.lastFrameAt }),
    resumeCtx: async () => { await ctx()?.resume(); },
    restart: async () => { await S.vad.pause().catch(() => {}); await ctx()?.resume().catch(() => {}); await S.vad.start(); S.lastFrameAt = Date.now(); if (!micLive()) throw new Error('mikrofon açılamadı'); },
    settleMs: 300,
  });
  return 'ok';
};
window.framesIn = async (ms) => { const a = S.frames; await new Promise((r) => setTimeout(r, ms)); return S.frames - a; };
window.energyIn = async (ms) => { const a = S.energy; await new Promise((r) => setTimeout(r, ms)); return S.energy - a; };
`);
await build({ entryPoints: [path.join(tmp, 'h.src.js')], bundle: true, format: 'esm', outfile: path.join(tmp, 'h.js'), logLevel: 'error', nodePaths: [path.join(ROOT, 'node_modules')], absWorkingDir: ROOT });
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
const srv = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  let file = null;
  if (u === '/h.js') file = path.join(tmp, 'h.js');
  else if (u.startsWith('/vad/') || u.startsWith('/ort/')) file = path.join(ROOT, 'dist', u);
  if (file && existsSync(file)) { res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); return res.end(readFileSync(file)); }
  if (u === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><script type="module" src="/h.js"></script>'); }
  res.writeHead(404); res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/`;

const port = 9800 + Math.floor(Math.random() * 150);
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, 'p')}`, '--no-first-run', '--no-sandbox',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`); if (!ok) failed++; };
try {
  let list = null;
  for (let i = 0; i < 60 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(250); } }
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let n = 0;
  const waits = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const i = ++n; waits.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'hata'); return r.result?.result?.value; };
  await send('Page.navigate', { url });
  await sleep(1500);
  check((await ev('window.boot()')) === 'ok', 'gerçek VAD sahte mikrofonla başladı');
  check((await ev('framesIn(1500)')) > 10 && (await ev('energyIn(1000)')) > 0, 'ses kareleri ve sahte mikrofonun sesi geliyor');

  console.log('1) Kök neden: iz biterse vad.start() işe yaramaz');
  await ev('S.stream.getAudioTracks()[0].stop()'); // iOS'un izi bitirmesi gibi
  await sleep(300);
  const gum0 = await ev('S.gum');
  await ev('S.vad.start()'); // 1.2.4'e kadar bekçi ve revive() yalnızca bunu çağırıyordu
  check((await ev('S.gum')) === gum0, `start() yeni mikrofon istemedi (listening hâlâ ${await ev('S.vad.listening')})`);
  const e0 = await ev('energyIn(2000)');
  check(e0 === 0, `VAD yalnızca sessizlik işliyor (ses enerjisi ${e0}); söylenen hiçbir şey duyulmaz`);
  check(await ev('S.stream.getAudioTracks()[0].readyState') === 'ended', 'iz "ended" kaldı, eski kod "Dinliyorum" yazmaya devam ederdi');

  console.log('2) Bekçi: durdurup yeniden kurar');
  await ev('S.lastFrameAt = Date.now() - 5000');
  check(!(await ev('guard.health().ok')), `bekçi ölümü görüyor: "${await ev('guard.health().why')}"`);
  check((await ev('guard.check()')) === 'onarildi', 'bekçi onardı');
  check((await ev('energyIn(1500)')) > 0, 'mikrofonun sesi geri geldi');
  check(await ev('S.stream.getAudioTracks()[0].readyState') === 'live', 'yeni iz canlı');
  check((await ev('guard.check()')) === 'iyi' && (await ev('guard.state.fails')) === 0, 'sağlık iyi, sayaç sıfırlandı');

  console.log('3) Ses bağlamı askıya alınırsa');
  await ev('S.vad._audioContext.suspend()');
  await sleep(300);
  check(await ev('S.vad._audioContext.state') === 'suspended' && (await ev('framesIn(1000)')) === 0, 'bağlam askıda, kare yok');
  check((await ev('guard.check()')) === 'onarildi' && (await ev('S.vad._audioContext.state')) === 'running', 'bekçi bağlamı uyandırdı');
  check((await ev('framesIn(1500)')) > 10, 'kareler geri geldi');

  console.log('4) Mikrofon dokunuşsuz verilmezse');
  await ev('window.denyMic = true; S.stream.getAudioTracks()[0].stop()');
  await sleep(200);
  const r = await ev('guard.check()');
  check(r === 'onarildi' && (await ev('guard.state.needTap')) && (await ev('guard.state.down')), `onaramadı, dokunuş istiyor (${await ev('guard.state.why')})`);
  check((await ev('guard.check()')) === 'bekliyor', 'dokunuş beklerken sonsuz deneme yok');
  await ev('window.denyMic = false');
  check((await ev('guard.tap()')) === true, '"Dinlemeyi aç" dokunuşu onardı');
  await sleep(200);
  check((await ev('framesIn(1500)')) > 10 && (await ev('guard.check()')) === 'iyi' && !(await ev('guard.state.down')), 'dinleme geri geldi');

  ws.close();
} catch (e) {
  console.log('  ✗ test çalışmadı:', e.message);
  failed++;
} finally {
  chrome.kill();
  srv.close();
  await sleep(300);
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Chrome dosyayi birakmamis olabilir */ }
}
console.log(failed ? `${failed} denetim başarısız` : 'Tüm denetimler geçti');
process.exit(failed ? 1 : 0);
