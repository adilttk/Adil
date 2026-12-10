// Gercek guncelleme denemesi: 1.2.4 yardimcisi (git fc33bf3) gecici klasore kurulur, sunucudaki "Nerv Kopru"
// gorevini taklit eden bir dongu (her cikista yeniden baslatir) altinda calisir, yerel sahte Nerv'den
// "Yardimciyi guncelle" komutu alir ve yeni surume gecer. Oturum 0 NERV_PC_OTURUM_DENEME=0 ile taklit edilir.
// Beklenen: yeni surum hello'da tarayici yetenegini (ekransiz, oturum 0) bildirir; dongu "zaten calisiyor"
// diye surekli donmez. Calistir: npm run build && node test/e2e/guncelleme-e2e.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist', 'yardimci');
const want = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8')).version;
// 1.0.0, 1.2.0, 1.2.1, 1.2.4, 1.3.1 yardimcilari (git): her biri yeni manifestle guncellenebilmeli
const VERSIONS = (process.env.ESKI_SURUMLER || '8abf25b,2a2d7a0,40ee850,fc33bf3,c95fa83').split(',');
let failed = 0;
for (const FROM of VERSIONS) {
const FILES = ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'gelistir.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat', 'servis.bat'];

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-guncelleme-'));
for (const f of FILES) {
  let buf;
  try { buf = execFileSync('git', ['show', `${FROM}:desktop/${f}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; } // o surumde yoktu
  fs.writeFileSync(path.join(home, f), buf);
}
const OLD = fs.readFileSync(path.join(home, 'nerv-pc.mjs'), 'utf8').match(/HELPER_VERSION = '([^']+)'/)[1];
console.log(`\n=== ${FROM}: yardımcı ${OLD} -> ${want}`);

const hellos = [];
const results = [];
let updateSent = false;
let polls = 0;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = '';
  for await (const c of req) body += c;
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname.startsWith('/yardimci/')) {
    const f = path.join(DIST, path.basename(u.pathname));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200); return res.end(fs.readFileSync(f));
  }
  if (u.pathname === '/api/pc/hello') { const b = JSON.parse(body || '{}').bridge || {}; hellos.push({ at: Date.now(), version: b.version, browser: b.browser }); return json({ ok: true }); }
  if (u.pathname === '/api/pc/result') { results.push(JSON.parse(body || '{}')); return json({ ok: true }); }
  if (u.pathname === '/api/pc/poll') {
    const last = hellos[hellos.length - 1];
    polls++;
    if (polls >= 2 && last?.version === OLD && !updateSent) { updateSent = true; return json({ commands: [{ id: 'g1', action: { do: 'guncelle' } }] }); }
    await new Promise((r) => setTimeout(r, u.searchParams.get('wait') ? 1000 : 50));
    return json({ commands: [] });
  }
  json({ ok: true });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ server: `http://127.0.0.1:${server.address().port}`, key: 'k'.repeat(40) }));

// "Nerv Kopru" gorevi gibi: node'u baslatir, hangi kodla cikarsa ciksin 2 sn sonra yeniden baslatir
const env = { ...process.env, NERV_PC_DIR: home, NERV_PC_OTURUM_DENEME: '0', NERV_PC_YEDEK_MS: '15000' };
delete env.NERV_PC_SERVIS;
const exits = [];
let loopOn = true;
let current = null;
(async () => {
  while (loopOn) {
    current = spawn(process.execPath, [path.join(home, 'nerv-pc.mjs')], { cwd: home, env, stdio: 'ignore', windowsHide: true });
    const code = await new Promise((r) => current.once('exit', r));
    exits.push({ at: Date.now(), code });
    if (loopOn) await new Promise((r) => setTimeout(r, 2000));
  }
})();

const until = async (f, ms) => { const t = Date.now() + ms; while (Date.now() < t) { if (f()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
const check = (ok, name, extra = '') => { console.log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${name}${extra ? `: ${extra}` : ''}`); if (!ok) failed++; };

check(await until(() => hellos.some((h) => h.version === OLD), 20_000), `Eski yardımcı (${OLD}) bağlandı`);
check(await until(() => results.some((r) => r.do === 'guncelle'), 30_000), 'Güncelleme komutu işlendi', results.find((r) => r.do === 'guncelle')?.message);
const ok = await until(() => hellos.some((h) => h.version === want), 60_000);
const h = hellos.find((x) => x.version === want);
check(ok, `Yeni sürüm (${want}) bağlandı`);
check(h?.browser?.mode === 'ekransiz', 'Tarayıcı yeteneği bildirildi (ekransız)', JSON.stringify(h?.browser));
check(h?.browser?.session === 0, 'Oturum 0 bildirildi');
check(await until(() => fs.existsSync(path.join(home, 'servis.bat')) && fs.existsSync(path.join(home, 'gelistir.mjs')), 10_000), 'İkinci liste tamamlandı (servis.bat, gelistir.mjs)');

// Dongu 30 sn izlenir: yedekteki kopya yuzunden 10 sn'de bir yeniden baslama olmamali
const before = exits.length;
await new Promise((r) => setTimeout(r, 25_000));
check(exits.length - before <= 1, 'Döngü sürekli yeniden başlamıyor', `${exits.length - before} çıkış / 25 sn; kodlar ${exits.map((e) => e.code).join(',')}`);

const log = fs.readFileSync(path.join(home, 'nerv-pc.log'), 'utf8');
console.log('günlük olayları:', [...log.matchAll(/"olay":"([^"]+)"/g)].map((m) => m[1]).filter((o) => o !== 'poll').slice(-25).join(' '));

// Temizlik: donguyu durdur, yardimcilari kapat
loopOn = false;
fs.writeFileSync(path.join(home, 'DURDUR'), 'durdur');
await new Promise((r) => setTimeout(r, 4000));
try { current?.kill(); } catch { /* */ }
try {
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${home.replace(/'/g, "''")}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { stdio: 'ignore' });
} catch { /* */ }
server.close();
await new Promise((r) => setTimeout(r, 1500));
try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* */ }
}

console.log(failed ? `\nSONUÇ: ${failed} adım KALDI` : '\nSONUÇ: hepsi GEÇTİ');
process.exit(failed ? 1 : 0);
