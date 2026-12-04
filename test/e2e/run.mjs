// Uctan uca test: gercek tarayici, sahte mikrofon (ses dosyasi), sahte Groq.
// 1) Kurulum + ses tanitma  2) Adil'in sesi kabul, baska ses reddedilir
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { startMockGroq } from './mock-groq.mjs';
import { readWav } from '../wav.mjs';
import { encodeWav } from '../../web/src/wav.js';

// Playwright genel kurulumdan yuklenir (projeye bagimlilik olarak eklenmez)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');

const PORT = 8791, GROQ_PORT = 8792;
const fx = (n) => new URL(`../fixtures/${n}`, import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'nerv-e2e-'));
const PASSWORD = 'deneme-sifresi-123';

function sequence(parts) {
  const chunks = parts.map((p) => (typeof p === 'number' ? new Float32Array(Math.round(p * 16000)) : readWav(fx(p)).samples));
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function writeSeq(name, parts) {
  const path = join(tmp, name);
  writeFileSync(path, encodeWav(sequence(parts), 16000));
  return path;
}

const transcripts = ['Nerv, bugün kaç sipariş geldi?', 'Peki yarın için bana bir hatırlatma kur lütfen.'];
const groq = await startMockGroq(GROQ_PORT, transcripts);
const server = spawn('node', ['scripts/dev-server.mjs'], {
  env: { ...process.env, PORT: String(PORT), NERV_GROQ_BASE: `http://127.0.0.1:${GROQ_PORT}`, NERV_STORE_DIR: join(tmp, 'store') },
  stdio: 'inherit',
});
await new Promise((r) => setTimeout(r, 800));

async function launch(wav) {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  // Bu test "Sadece benim sesimi dinle" acikken yapilir (varsayilan kapali)
  await page.addInitScript(() => localStorage.setItem('nerv.onlyMe', '1'));
  page.on('console', (m) => { if (m.type() === 'error') console.log('  [tarayici hata]', m.text()); });
  page.on('pageerror', (e) => console.log('  [sayfa hata]', e.message));
  return { browser, context, page };
}

let failed = false;
try {
  // ---- 1) Kurulum ve ses tanitma ----
  let { browser, page } = await launch(writeSeq('enroll.wav', [0.5, 'a_enroll.wav', 1.0]));
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForSelector('#view-auth:not([hidden])');
  assert.equal(await page.textContent('#auth-submit'), 'Kur');
  await page.fill('#auth-pass', PASSWORD);
  await page.fill('#auth-groq', 'gsk_test');
  await page.click('#auth-submit');
  await page.waitForSelector('#view-enroll:not([hidden])');
  await page.click('#enroll-start');
  await page.waitForSelector('#view-main:not([hidden])', { timeout: 90000 });
  const saved = await page.evaluate(() => ({ profile: localStorage.getItem('nerv.profile'), threshold: localStorage.getItem('nerv.threshold'), pass: localStorage.getItem('nerv.pass') }));
  assert.equal(JSON.parse(saved.profile).length, 256);
  console.log('1) kurulum + ses tanitma tamam, otomatik esik:', Number(saved.threshold).toFixed(3));
  await page.screenshot({ path: join(tmp, 'main.png') });
  await browser.close();

  // Yanlis sifre reddedilmeli
  const bad = await fetch(`http://localhost:${PORT}/api/chat`, { method: 'POST', headers: { authorization: 'Bearer yanlis-sifre', 'content-type': 'application/json' }, body: '{"text":"selam"}' });
  assert.equal(bad.status, 401);
  // Ikinci kurulum denemesi sifresiz reddedilmeli
  const again = await fetch(`http://localhost:${PORT}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'baskasi-12345', groqKey: 'x' }) });
  assert.equal(again.status, 401);
  console.log('2) yanlis sifre ve izinsiz yeniden kurulum reddedildi');

  // ---- 2) Dinleme: A (Adil) kabul, B ve C (baskalari) ret ----
  ({ browser, page } = await launch(writeSeq('listen.wav', [1.5, 'a_cmd.wav', 3, 'b_cmd.wav', 3, 'a_follow.wav', 3, 'b_other.wav', 3, 'c_other.wav', 30]) + '%noloop'));
  await page.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(`nerv.${k}`, v); }, saved);
  const scores = [];
  await page.exposeFunction('__report', (s) => scores.push(s));
  await page.addInitScript(() => {
    let last;
    setInterval(() => { if (window.__nervLast && window.__nervLast !== last) { last = window.__nervLast; window.__report(last); } }, 50);
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForSelector('#view-main:not([hidden])');
  await page.click('#orb');
  await page.waitForFunction(() => document.querySelectorAll('#log li.nerv').length >= 2, null, { timeout: 90000 });
  await page.waitForTimeout(16000); // kalan sesler de islensin
  await page.screenshot({ path: join(tmp, 'listen.png') });
  const logItems = await page.$$eval('#log li', (els) => els.map((e) => `${e.className}: ${e.textContent}`).reverse());
  console.log('   ekrandaki akis:\n     ' + logItems.join('\n     '));
  console.log('   benzerlik olcumleri:', scores.map((s) => `${s.score.toFixed(2)} (${s.seconds.toFixed(1)} sn)`).join(', '));
  assert.equal(groq.calls.stt.length, 2, `buluta giden ses sayisi 2 olmali, ${groq.calls.stt.length} oldu`);
  assert.equal(groq.calls.chat.length, 2);
  assert.equal(scores.length, 5, '5 konusma parcasi olculmeliydi');
  console.log('3) 5 konusmadan yalnizca Adil sesindeki 2 tanesi buluta gitti, digerleri cihazda atildi');
  const mem = await (await fetch(`http://localhost:${PORT}/api/memory`, { headers: { authorization: `Bearer ${PASSWORD}` } })).json();
  assert.equal(mem.history.length, 4);
  const sys = groq.calls.chat[1].messages;
  assert.ok(sys.some((m) => m.role === 'assistant'), 'ikinci istekte onceki konusma hafizada olmali');
  console.log('4) hafiza: ikinci cevapta onceki konusma beyne verildi');
  await browser.close();

  // ---- 3) Siri kisayolu yolu (yazi ile) ----
  const chat = await (await fetch(`http://localhost:${PORT}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${PASSWORD}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Saat kaç?' }) })).json();
  assert.ok(chat.reply.includes('Saat kaç?'));
  console.log('5) yazi ile konusma ucu (Siri kisayolu icin) calisiyor');
  console.log('\nTUM TESTLER GECTI. Ekran goruntuleri:', tmp);
} catch (e) {
  failed = true;
  console.error('\nTEST BASARISIZ:', e.message);
  console.error('stt cagrilari:', groq.calls.stt);
} finally {
  server.kill();
  groq.close();
  if (!failed && !process.env.KEEP) rmSync(join(tmp, 'store'), { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
