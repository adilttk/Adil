// Dinleme bekcisi (saf mantik), engellenen seste sagir kalmama, kopru cevabinin sesli kismi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMicGuard, micHealth, backoffMs, FRAME_STALE_MS } from '../web/src/mic-guard.js';
import { firstSpoken, setBridgeLength } from '../web/src/bridge-ui.js';

const live = { readyState: 'live', enabled: true, muted: false };

test('saglik: bitmis iz, susturulmus iz, askidaki baglam, gelmeyen kare', () => {
  const now = 100_000;
  const base = { listening: true, track: live, ctxState: 'running', lastFrameAt: now - 100, now };
  assert.deepEqual(micHealth(base), { ok: true, why: '' });
  assert.match(micHealth({ ...base, track: { ...live, readyState: 'ended' } }).why, /bitmiş/);
  assert.match(micHealth({ ...base, track: { ...live, muted: true } }).why, /susturulmuş/);
  assert.match(micHealth({ ...base, ctxState: 'interrupted' }).why, /kesintide/);
  assert.match(micHealth({ ...base, ctxState: 'suspended' }).why, /askıda/);
  assert.match(micHealth({ ...base, lastFrameAt: now - FRAME_STALE_MS - 1 }).why, /ses gelmiyor/);
  assert.match(micHealth({ ...base, listening: false }).why, /durmuş/);
});

function rig({ restartOk = true, deny = false } = {}) {
  let t = 0;
  const m = { listening: true, track: { ...live, readyState: 'ended' }, ctxState: 'running', lastFrameAt: 0, restarts: 0, resumes: 0, active: true };
  const changes = [];
  const g = createMicGuard({
    now: () => t,
    active: () => m.active,
    probe: () => ({ ...m, lastFrameAt: m.lastFrameAt }),
    resumeCtx: async () => { m.resumes++; m.ctxState = 'running'; },
    restart: async () => {
      m.restarts++;
      if (deny) throw Object.assign(new Error('izin'), { name: 'NotAllowedError' });
      if (restartOk) { m.track = { ...live }; m.lastFrameAt = t; }
    },
    onChange: (s) => changes.push(s),
    settleMs: 0,
  });
  return { g, m, changes, tick: (ms) => { t += ms; } };
}

test('bekci: biten izi yeniden kurar, saglik donunce sayaci sifirlar', async () => {
  const { g, m, tick } = rig();
  m.lastFrameAt = 0;
  tick(1000);
  assert.equal(await g.check(), 'onarildi');
  assert.equal(m.restarts, 1);
  assert.equal(await g.check(), 'iyi');
  assert.deepEqual([g.state.down, g.state.fails, g.state.needTap], [false, 0, false]);
});

test('bekci: askidaki baglami once ucuz yoldan uyandirir (iz yeniden alinmaz)', async () => {
  const { g, m, tick } = rig();
  m.track = { ...live };
  tick(500);
  m.lastFrameAt = 500;
  m.ctxState = 'interrupted';
  assert.equal(await g.check(), 'onarildi');
  assert.equal(m.resumes, 1);
  assert.equal(m.restarts, 0);
});

test('bekci: onaramazsa artan bekleme, sonra dokunus ister; sonsuz dongu yok', async () => {
  const { g, m, tick } = rig({ restartOk: false });
  const seen = [];
  for (let i = 0; i < 40; i++) { seen.push(await g.check()); tick(1000); }
  assert.equal(m.restarts, 3, 'en cok 3 deneme');
  assert.equal(g.state.needTap, true);
  assert.equal(g.state.down, true);
  const at = seen.map((r, i) => (r === 'onarildi' ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(at, [0, 2, 6], 'denemeler 2 sn, 4 sn arayla');
  assert.equal(backoffMs(1), 2000);
  assert.equal(backoffMs(10), 60_000);
});

test('bekci: iOS dokunus olmadan mikrofonu vermezse hemen "Dinlemeyi ac" ister; dokunus onarir', async () => {
  const r = rig({ deny: true });
  assert.equal(await r.g.check(), 'onarildi');
  assert.equal(r.g.state.needTap, true);
  assert.equal(await r.g.check(), 'bekliyor');
  assert.equal(r.m.restarts, 1);
  const ok = rig();
  ok.m.track = { ...live, readyState: 'ended' };
  ok.g.state; // ayni rig mantigi: dokunus her zaman dener
  assert.equal(await ok.g.tap(), true);
  assert.equal(ok.m.restarts, 1);
  assert.equal(await ok.g.check(), 'iyi');
});

test('bekci: Nerv konusurken / dinleme kapaliyken dokunmaz', async () => {
  const { g, m } = rig();
  m.active = false;
  assert.equal(await g.check(), 'pasif');
  assert.equal(m.restarts, 0);
});

test('uygulama: ekran yalan soylemez, eski start() cagrisinin yerine bekci, ses engelinde sagir kalinmaz', () => {
  const app = fs.readFileSync('web/src/app.js', 'utf8');
  assert.match(app, /if \(\(s === 'listening' \|\| s === 'hearing'\) && micGuard\?\.state\.down\)/);
  assert.match(app, /await state\.vad\.pause\(\)[\s\S]{0,80}await state\.vad\.start\(\)/, 'yeniden kurma once durdurur');
  assert.doesNotMatch(app, /state\.vad\?\.start\(\)\.then\(\(\) => setOrb/, 'revive() artik start() tek basina cagirmaz');
  assert.match(app, /if \(r === 'cancelled' \|\| r === 'blocked'\) break;/);
  assert.match(app, /state\.lastFrameAt = Date\.now\(\);\n/);
  const html = fs.readFileSync('web/index.html', 'utf8');
  assert.match(html, /id="mic-revive"[^>]*hidden>🎙️ Dinlemeyi aç</);
  assert.match(html, /id="diag-mic"/);
});

test('kopru cevabinin sesli kismi en cok 2 kisa cumle; yol, kod, liste okunmaz', () => {
  setBridgeLength('kisa');
  const long = [
    'Kontrol ettim, mağaza bağlantısı şu an çalışıyor.',
    'Son yarım saatte üç yeni sipariş gelmiş.',
    'Ayrıntılar C:\\Users\\ornek\\rapor.txt dosyasında.',
    '- birinci madde',
    '- ikinci madde',
    '```js\nconsole.log(1)\n```',
    'Başka bir şey istersen söyle, hemen bakarım, ayrıca şunu da ekleyeyim ki bu cümle uzun.',
  ].join('\n');
  const s = firstSpoken(long, true);
  assert.equal(s, 'Kontrol ettim, mağaza bağlantısı şu an çalışıyor. Son yarım saatte üç yeni sipariş gelmiş.');
  assert.ok(s.split(/\s+/).length <= 30);
  const one = firstSpoken(`${'çok uzun bir cümle '.repeat(30)}.`, true);
  assert.ok(one.split(/\s+/).length <= 31 && one.endsWith('…'));
  // Tam kip (varsayilan): yol, kod ve liste yine okunmaz ama cevabin tamami okunur
  setBridgeLength('tam');
  const full = firstSpoken(long, true);
  assert.match(full, /^Kontrol ettim.*sipariş gelmiş\. .*Başka bir şey istersen söyle/);
  assert.doesNotMatch(full, /Users|console|madde/);
});
