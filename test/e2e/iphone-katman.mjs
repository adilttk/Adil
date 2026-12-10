// iPhone boyutunda (430x932, centik/ana ekran cizgisi guvenli alani benzetilerek) Claude koprusu tam ekran katmani:
// ust cubuk ve Kapat dugmesi gorunur, icerik kendi icinde kayar, Kapat / Escape / geri hareketi / asagi cekme kapatir.
// Gercek Chrome (yuklu olan) CDP ile surulur; Playwright gerekmez. Gercek iPhone DEGILDIR.
// Calistirma: npm run build && node test/e2e/iphone-katman.mjs   (onizleme: ../onizleme/iphone-kopru-katmani.png)
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.resolve(ROOT, '..', 'onizleme');
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find((p) => existsSync(p));
if (!CHROME) { console.log('Chrome bulunamadı (CHROME_PATH ver); test atlandı.'); process.exit(0); }
const SAFE = { top: 59, bottom: 34, left: 0, right: 0 }; // iPhone 16 Pro Max dikey
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(os.tmpdir(), 'nerv-iphone-'));

// --- Deneme sayfasi: gercek app.css + gercek bridge-ui.js, sahte sunucu cevaplari (uydurma veriler) ---
const long = Array.from({ length: 60 }, (_, i) => `Satır ${i + 1}: deneme cevabı, uzun içerik kayabilmeli.`).join('\n');
writeFileSync(path.join(tmp, 'harness.js'), `
import { initBridge } from ${JSON.stringify(path.join(ROOT, 'web/src/bridge-ui.js').replace(/\\/g, '/'))};
const dummy = document.createElement('input');
const $ = (id) => document.getElementById(id) || dummy;
const status = {
  paired: true, device: 'Bulut', online: true, ready: true, dir: 'Isler', settings: { mode: true, auto: false, memory: true }, session: true,
  job: { id: 'j1', q: 've şu an çalışıp çalışmadığını bana teyit et', text: ${JSON.stringify(long)}, status: 'done', error: null, at: Date.now() },
  history: Array.from({ length: 15 }, (_, i) => ({ id: 'h' + i, q: 'Deneme sorusu ' + i, a: 'Deneme cevabı ' + i, at: Date.now() - i * 6e4, status: 'done' })),
  work: true, workLocal: true, trust: 'dikkatli', tools: { list: ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'PowerShell', 'WebFetch', 'TodoWrite'], work: true },
  audit: Array.from({ length: 40 }, (_, i) => ({ t: new Date().toISOString(), olay: 'arac', tool: 'Read', detail: 'deneme ' + i })), approvals: [],
};
const api = async (u) => (u === '/api/bridge' ? status : {});
window.__ui = initBridge({ $, api, log: () => {}, speak: () => {}, refreshPanels: () => {} });
`);
await build({ entryPoints: [path.join(tmp, 'harness.js')], bundle: true, format: 'esm', outfile: path.join(tmp, 'h.js'), logLevel: 'error' });
const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
<link rel="stylesheet" href="/app.css"></head><body><main id="app"><h1>Nerv</h1><p>${'Arka sayfa içeriği. '.repeat(400)}</p></main>
<script type="module" src="/h.js"></script></body></html>`;
const css = readFileSync(path.join(ROOT, 'dist', 'app.css'));
const srv = http.createServer((req, res) => {
  if (req.url === '/app.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(css); }
  if (req.url === '/h.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(readFileSync(path.join(tmp, 'h.js'))); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/`;

// --- Chrome + CDP ---
const port = 9500 + Math.floor(Math.random() * 300);
const prof = path.join(tmp, 'profil');
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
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
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };

  await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const safe = await send('Emulation.setSafeAreaInsetsOverride', { insets: SAFE });
  const safeOk = !safe.error;
  console.log(safeOk ? `Güvenli alan benzetimi: üst ${SAFE.top}px, alt ${SAFE.bottom}px` : `Uyarı: bu Chrome güvenli alan benzetimini desteklemiyor (${safe.error.message}); üst/alt boşluk denetimi atlandı.`);
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(1200);

  const open = async () => { await ev('window.__ui.openOverlay()'); await sleep(700); };
  const isOpen = () => ev('!!document.querySelector(".br-overlay")');
  const rects = () => ev(`(() => {
    const ov = document.querySelector('.br-overlay'), top = ov.querySelector('.br-ov-top'), x = ov.querySelector('.br-ov-x'), body = ov.querySelector('.br-ov-body');
    const r = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height, width: b.width }; };
    const input = ov.querySelector('input');
    return { vh: innerHeight, vw: innerWidth, ov: r(ov), top: r(top), x: r(x), xText: x.textContent, title: top.textContent,
      body: { sh: body.scrollHeight, ch: body.clientHeight, oy: getComputedStyle(body).overflowY, osb: getComputedStyle(body).overscrollBehaviorY },
      inputFont: input ? parseFloat(getComputedStyle(input).fontSize) : null, locked: document.documentElement.classList.contains('ov-open'),
      pageOverflow: getComputedStyle(document.body).overflow };
  })()`);

  console.log('1) Açılış ve yerleşim');
  await open();
  // Gecmis ve izin gunlugu acilinca icerik ekrandan uzar (Adil'in ekranindaki gibi)
  await ev('document.querySelectorAll(".br-ov-body details").forEach((d) => { d.open = true; })');
  await sleep(300);
  check(await isOpen(), 'katman açıldı');
  const r = await rects();
  check(r.title.includes('Claude köprüsü'), 'üst çubukta panel adı var');
  check(/Kapat/.test(r.xText) && r.x.height >= 44 && r.x.width >= 44, `Kapat düğmesi en az 44 px (${Math.round(r.x.width)}x${Math.round(r.x.height)})`);
  check(r.x.top >= 0 && r.x.bottom <= r.vh && r.x.right <= r.vw, 'Kapat düğmesi ekranın içinde');
  if (safeOk) check(r.top.top >= SAFE.top - 0.5, `üst çubuk çentik/Dynamic Island'ın altında (üst ${Math.round(r.top.top)} ≥ ${SAFE.top})`);
  check(r.ov.bottom <= r.vh + 0.5, `katman ekrana sığıyor (alt ${Math.round(r.ov.bottom)} ≤ ${r.vh})`);
  check(r.body.oy === 'auto' && r.body.osb === 'contain', 'içerik kendi içinde kayar (overflow-y:auto, overscroll contain)');
  check(r.body.sh > r.body.ch, `içerik ekrandan uzun (${r.body.sh} > ${r.body.ch})`);
  check(r.locked && r.pageOverflow === 'hidden', 'arkadaki sayfa kilitli');
  check(r.inputFont >= 16, `yazı kutusu ${r.inputFont}px (iOS yakınlaştırmasın diye ≥16)`);
  // Dokunarak kaydirma
  const bx = r.ov.left + r.ov.width / 2;
  const by = r.top.bottom + 300;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bx, y: by }] });
  for (let i = 1; i <= 8; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: bx, y: by - i * 40 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(400);
  let st = await ev('document.querySelector(".br-ov-body").scrollTop');
  if (!st) { await ev('document.querySelector(".br-ov-body").scrollBy(0, 400)'); st = await ev('document.querySelector(".br-ov-body").scrollTop'); }
  check(st > 0, `içerik kaydı (scrollTop ${Math.round(st)})`);
  check(await ev('document.querySelector(".br-ov-top").getBoundingClientRect().top') >= (safeOk ? SAFE.top - 0.5 : 0), 'kaydırınca üst çubuk yerinde kalır');
  await ev('document.querySelector(".br-ov-body").scrollTop = 0');
  await sleep(200);
  mkdirSync(OUT, { recursive: true });
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, 'iphone-kopru-katmani.png'), Buffer.from(shot.result.data, 'base64'));
  console.log(`  önizleme: ${path.join(OUT, 'iphone-kopru-katmani.png')}`);

  console.log('2) Kapatma yolları');
  await sleep(1000); // kaydirma ivmesi bitsin: kayarken dokunus tiklama sayilmaz (iPhone'da da boyle)
  const cx = r.x.left + r.x.width / 2;
  const cy = r.x.top + r.x.height / 2;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  check(!(await isOpen()) && !(await ev('document.documentElement.classList.contains("ov-open")')), 'Kapat dokunuşu kapatır, sayfa kilidi kalkar');
  await open();
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);
  check(!(await isOpen()), 'Escape kapatır');
  await open();
  const before = await ev('location.href');
  await ev('history.back()');
  await sleep(700);
  check(!(await isOpen()) && (await ev('location.href')) === before, 'geri hareketi katmanı kapatır, sayfadan çıkmaz');
  await open();
  const tb = (await rects()).top;
  const sx = tb.left + 60;
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: tb.top + 20 }] });
  for (let i = 1; i <= 6; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx, y: tb.top + 20 + i * 25 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  check(!(await isOpen()), 'üst çubuktan aşağı çekmek kapatır');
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
