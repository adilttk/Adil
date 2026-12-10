// Nerv bilgisayar yardimcisi (ilk surum, Windows).
// Disari dogru baglanir (port acmaz), Nerv'in kuyruguna birakilan komutlari ceker,
// yalnizca IZIN LISTESINDEKI isleri yapar ve her seyi yerel gunluge yazar.
//
//   node nerv-pc.mjs eslestir <nerv adresi> <cihaz anahtari>   ilk kurulum
//   node nerv-pc.mjs                                           calistir
//   node nerv-pc.mjs --kuru                                    hicbir sey yapmadan ne yapacagini yazar
//   node nerv-pc.mjs kopru <klasor>                            Claude koprusunun okuyacagi tek klasor
//   node nerv-pc.mjs is-modu ac <klasor...> | kapat              is modunun yerel onayi
//   node nerv-pc.mjs durdur                                    calisan yardimciyi durdurur
//   node nerv-pc.mjs gelistirme <repo> [dal]                   Nerv'i konusarak gelistirme: reponun yeri (yerel onay)
//   node nerv-pc.mjs beyin <klasor>                            Nerv-Beyin'in yerel Drive klasoru (gorev dosyalari icin)
//   node guncelle.mjs                                          dosyalari Nerv'den indirip SHA-256 ile dogrular
//
// Claude koprusu (kopru.mjs): Nerv'den gelen soruyu bu bilgisayardaki Claude Code'a salt okunur sorar.
// Bu surumde YAPILMAYANLAR: dosya silme/tasima, istege bagli komut calistirma,
// klavyeden yazi yazma, odeme ve sifre isleri.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridge, checkWorkDirs, gitBashPath } from './kopru.mjs';
import { applyUpdate } from './guncelle.mjs';
import { createDev } from './gelistir.mjs';

/** Yardimcinin surumu: Nerv Ayarlar'da gosterilir, yenisi varsa "Yardimciyi guncelle" cikar. */
export const HELPER_VERSION = '1.2.4';

export const HOME_DIR = process.env.NERV_PC_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), 'NervPC');
const CONFIG = path.join(HOME_DIR, 'config.json');
const LOG = path.join(HOME_DIR, 'nerv-pc.log');
const STOP = path.join(HOME_DIR, 'DURDUR');
const POLL_MS = 2000;
const POLL_WAIT_S = 25;
export const DEFAULT_SERVER = 'https://nerv.ahmettetik-tr.workers.dev';

/** Girilen adres gecerli bir https adresi degilse (ya da bos ise) varsayilan Nerv adresi kullanilir. */
export function serverFrom(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return u.origin;
  } catch { /* gecersiz adres */ }
  return DEFAULT_SERVER;
}

/** Kurulum girdisi temizligi: bastaki/sondaki bosluk, tirnak, virgul, noktali virgul atilir. */
export function cleanInput(v) {
  return String(v ?? '').replace(/^[\s"'“”‘’`,;]+|[\s"'“”‘’`,;]+$/g, '');
}

/** Klasor yolunu temizler ve dogrular. Gecersizse {error}, gecerliyse {dir}. (Var olup olmadigina bakmaz.) */
export function cleanDir(v, { home = os.homedir(), platform = process.platform } = {}) {
  let p = cleanInput(v);
  if (!p) return { error: 'Klasör yolu boş.' };
  if (/[<>"|?*]/.test(p.replace(/^[a-z]:/i, ''))) return { error: `Klasör yolunda geçersiz karakter var: ${p}` };
  if (platform === 'win32' ? !/^([a-z]:[\\/]|\\\\)/i.test(p) : !path.isAbsolute(p)) return { error: `Tam yol yaz (ör. C:\\Isler): ${p}` };
  p = path.resolve(p);
  if (p === path.parse(p).root || p.toLowerCase() === path.resolve(home).toLowerCase()) return { error: 'Diskin kökü ya da kullanıcı klasörünün tamamı seçilemez; ayrı bir klasör seç.' };
  return { dir: p };
}

/** Kayitli ayardaki hatali yollari (sondaki virgul vb.) duzeltir. Degisiklik varsa yeni ayari dondurur. */
export function repairConfig(cfg) {
  if (!cfg) return null;
  const next = { ...cfg };
  let changed = false;
  if (typeof cfg.key === 'string' && cleanInput(cfg.key) !== cfg.key) { next.key = cleanInput(cfg.key); changed = true; }
  if (cfg.bridgeDir) {
    const r = cleanDir(cfg.bridgeDir);
    if (r.dir !== cfg.bridgeDir) { next.bridgeDir = r.dir || null; changed = true; }
  }
  if (Array.isArray(cfg.workDirs)) {
    const dirs = [...new Set(cfg.workDirs.map((d) => cleanDir(d).dir).filter(Boolean))];
    if (JSON.stringify(dirs) !== JSON.stringify(cfg.workDirs)) { next.workDirs = dirs; changed = true; }
  }
  return changed ? next : null;
}

// ---- Nerv-Beyin -----------------------------------------------------------------
// Google Drive masaustu uygulamasinin yerel klasorundeki Nerv-Beyin. Yardimci burada YALNIZCA
// gorevler\ altina YENI dosya olusturur: uzerine yazma, silme, baska klasor yok.

export const TASK_FILE_RE = /^\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9][a-z0-9-]{0,90}\.md$/;

/** Nerv-Beyin klasoru: ayardaki yol, NERV_BEYIN ortam degiskeni ya da Drive'in bilinen yerleri. */
export function findBeyin(cfg = {}, { env = process.env, exists = fs.existsSync, platform = process.platform } = {}) {
  const ok = (p) => { try { return !!p && exists(path.join(p, 'gorevler')) ? path.resolve(p) : null; } catch { return null; } };
  if (cfg.beyinDir) return ok(cfg.beyinDir);
  if (env.NERV_BEYIN) return ok(env.NERV_BEYIN);
  if (platform !== 'win32') return null;
  for (const letter of 'GHIJKLMNOPDEF') {
    for (const name of ["Drive'ım", 'My Drive', 'Drive’ım']) {
      const hit = ok(path.win32.join(`${letter}:\\`, name, 'Nerv-Beyin'));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Gorev dosyasini yazar. Yalnizca <beyin>\gorevler\<ad>.md, yalnizca yeni dosya (varsa hata).
 * Ad ve yol dogrulanir; sembolik baglantiyla klasor disina cikilamaz.
 */
export function writeTask(beyinDir, file, content, { fsImpl = fs } = {}) {
  if (!beyinDir) throw new Error('Nerv-Beyin klasörü bu bilgisayarda bulunamadı.');
  const name = String(file || '');
  if (!TASK_FILE_RE.test(name)) throw new Error('Görev dosyası adı geçersiz.');
  const text = String(content ?? '');
  if (!text.trim() || text.length > 20_000) throw new Error('Görev metni boş ya da çok uzun.');
  const root = fsImpl.realpathSync(beyinDir);
  const dir = fsImpl.realpathSync(path.join(root, 'gorevler'));
  if (path.dirname(dir) !== root || path.basename(dir) !== 'gorevler') throw new Error('gorevler klasörü Nerv-Beyin içinde değil.');
  const target = path.join(dir, name);
  if (path.dirname(target) !== dir) throw new Error('Görev dosyası yolu geçersiz.');
  try {
    fsImpl.writeFileSync(target, text, { encoding: 'utf8', flag: 'wx' }); // wx: dosya varsa yazmaz
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error('Bu adla görev dosyası zaten var.');
    throw e;
  }
  return target;
}

async function ask(q) {
  const rl = (await import('node:readline')).createInterface({ input: process.stdin, output: process.stdout });
  const a = await new Promise((r) => rl.question(q, r));
  rl.close();
  return a;
}

/** Klasoru sorar: gecersizse yeniden sorar, yoksa "olusturayim mi" der. */
async function askDir(initial, fallback) {
  let input = initial;
  for (let i = 0; i < 10; i++) {
    if (input === undefined || input === null) input = await ask(`Klasör (boş bırakırsan: ${fallback}): `);
    const r = cleanDir(cleanInput(input) || fallback);
    input = null;
    if (r.error) { console.log(`  ${r.error}`); continue; }
    if (!fs.existsSync(r.dir)) {
      const yes = cleanInput(await ask(`  "${r.dir}" yok. Oluşturayım mı? (E/H): `)).toLocaleLowerCase('tr');
      if (yes !== 'e' && yes !== 'evet') continue;
      fs.mkdirSync(r.dir, { recursive: true });
    } else if (!fs.statSync(r.dir).isDirectory()) { console.log('  Bu bir dosya, klasör değil.'); continue; }
    return r.dir;
  }
  throw new Error('Geçerli bir klasör seçilmedi.');
}

const ascii = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[^a-z0-9]+/g, ' ').trim();

/** Acilabilecek programlar. Anahtar: soylenen ad (sade harf), deger: Windows "start" hedefi. */
export const APPS = {
  chrome: 'chrome', 'google chrome': 'chrome',
  edge: 'msedge', 'microsoft edge': 'msedge',
  firefox: 'firefox',
  'not defteri': 'notepad', notepad: 'notepad',
  'hesap makinesi': 'calc', calculator: 'calc',
  'dosya gezgini': 'explorer', dosyalar: 'explorer', explorer: 'explorer', 'bilgisayarim': 'explorer',
  spotify: 'spotify:',
  whatsapp: 'whatsapp:',
  ayarlar: 'ms-settings:',
  word: 'winword', excel: 'excel', powerpoint: 'powerpnt', outlook: 'outlook',
  'vs code': 'code', vscode: 'code', 'visual studio code': 'code',
  paint: 'mspaint',
  'gorev yoneticisi': 'taskmgr',
};

/** Bilinen klasor adlari. */
const FOLDERS = { masaustu: 'Desktop', belgeler: 'Documents', indirilenler: 'Downloads', resimler: 'Pictures', muzik: 'Music', videolar: 'Videos' };

/** Acilmasina izin verilmeyen dosya turleri (program ya da betik calistirmasin). */
const BLOCKED_EXT = new Set(['.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.msi', '.msp', '.scr', '.pif', '.lnk', '.reg', '.cpl', '.hta', '.jar', '.url', '.appref-ms', '.application', '.gadget', '.inf', '.sct', '.dll', '.sys']);

const PLACES = new Set(['tam', 'sol', 'sag', 'ust', 'alt', 'sol-ust', 'sag-ust', 'sol-alt', 'sag-alt']);
const VK = { ac: 175, kis: 174, sessiz: 173, oynat: 179, sonraki: 176, onceki: 177 };

const WINDOW_PS = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public class NervW {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool r);
}
'@
[NervW]::SetProcessDPIAware() | Out-Null
$s = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object { $_.Bounds.X })
$i = [Math]::Min([int]$env:NERV_SCREEN, $s.Count) - 1
$a = $s[$i].WorkingArea
$x = $a.X; $y = $a.Y; $w = $a.Width; $h = $a.Height
switch ($env:NERV_PLACE) {
  'sol' { $w = [int]($w / 2) }
  'sag' { $x += [int]($w / 2); $w = [int]($w / 2) }
  'ust' { $h = [int]($h / 2) }
  'alt' { $y += [int]($h / 2); $h = [int]($h / 2) }
  'sol-ust' { $w = [int]($w / 2); $h = [int]($h / 2) }
  'sag-ust' { $x += [int]($w / 2); $w = [int]($w / 2); $h = [int]($h / 2) }
  'sol-alt' { $y += [int]($h / 2); $w = [int]($w / 2); $h = [int]($h / 2) }
  'sag-alt' { $x += [int]($w / 2); $y += [int]($h / 2); $w = [int]($w / 2); $h = [int]($h / 2) }
}
$hw = [NervW]::GetForegroundWindow()
[NervW]::ShowWindow($hw, 9) | Out-Null
[NervW]::MoveWindow($hw, $x, $y, $w, $h, $true) | Out-Null
`;

const KEYS_PS = `$w = New-Object -ComObject WScript.Shell; for ($n = 0; $n -lt [int]$env:NERV_TIMES; $n++) { $w.SendKeys([string][char][int]$env:NERV_VK) }`;

function ps(script, env) {
  return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], env };
}

/**
 * Bir komutu calistirilacak surece cevirir; izin listesinde degilse hata firlatir.
 * Hicbir sey calistirmaz (testlerde ve --kuru modunda kullanilir).
 * Kullanicinin verdigi degerler asla kabuga (cmd/powershell metnine) yazilmaz: ya argumandir ya ortam degiskeni.
 * @returns {{cmd:string, args:string[], env?:Record<string,string>, say:string}}
 */
export function plan(action, { apps = {}, home = os.homedir(), exists = fs.existsSync } = {}) {
  if (!action || typeof action !== 'object') throw new Error('Komut bozuk.');
  switch (action.do) {
    case 'app': {
      const key = ascii(action.name);
      const target = APPS[key];
      const own = Object.entries(apps).find(([k]) => ascii(k) === key)?.[1];
      if (target) return { cmd: 'cmd.exe', args: ['/d', '/c', 'start', '""', target], verbatim: true, say: `program: ${key}` };
      if (own && exists(own)) return { cmd: own, args: [], detached: true, say: `program: ${key}` };
      throw new Error(`"${action.name}" izin listesinde yok. Eklemek için config.json içindeki "apps" bölümüne yaz.`);
    }
    case 'path': {
      const raw = String(action.path || '').trim();
      const known = FOLDERS[ascii(raw)];
      let p = known ? [path.join(home, known), path.join(home, 'OneDrive', known)].find((x) => exists(x)) : raw;
      if (!p || !path.isAbsolute(p)) throw new Error('Klasör bulunamadı ya da tam yol değil.');
      p = path.normalize(p);
      if (!exists(p)) throw new Error('Böyle bir dosya ya da klasör yok.');
      if (BLOCKED_EXT.has(path.extname(p).toLowerCase())) throw new Error('Program ya da betik dosyaları açılmaz.');
      return { cmd: 'explorer.exe', args: [p], say: `aç: ${p}` };
    }
    case 'url': {
      let u;
      try { u = new URL(String(action.url)); } catch { throw new Error('Adres bozuk.'); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Yalnızca http/https adresleri açılır.');
      return { cmd: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', u.href], say: `site: ${u.href}` };
    }
    case 'window': {
      const screen = Math.min(9, Math.max(1, Math.floor(Number(action.screen)) || 1));
      const place = PLACES.has(action.place) ? action.place : 'tam';
      return { ...ps(WINDOW_PS, { NERV_SCREEN: String(screen), NERV_PLACE: place }), say: `pencere: ekran ${screen} ${place}` };
    }
    case 'volume': {
      if (!['ac', 'kis', 'sessiz'].includes(action.dir)) throw new Error('Ses yönü bilinmiyor.');
      const times = action.dir === 'sessiz' ? 1 : Math.min(10, Math.max(1, Math.floor(Number(action.steps)) || 2)) * 2;
      return { ...ps(KEYS_PS, { NERV_VK: String(VK[action.dir]), NERV_TIMES: String(times) }), say: `ses: ${action.dir}` };
    }
    case 'media': {
      if (!['oynat', 'sonraki', 'onceki'].includes(action.key)) throw new Error('Medya tuşu bilinmiyor.');
      return { ...ps(KEYS_PS, { NERV_VK: String(VK[action.key]), NERV_TIMES: '1' }), say: `medya: ${action.key}` };
    }
    case 'lock':
      return { cmd: 'rundll32.exe', args: ['user32.dll,LockWorkStation'], say: 'ekranı kilitle' };
    default:
      throw new Error(`"${action.do}" bu sürümde kapalı.`);
  }
}

function log(entry) {
  const line = JSON.stringify({ t: new Date().toISOString(), ...entry });
  console.log(line);
  try {
    // Yeni gunluk BOM'lu UTF-8 baslar: Windows'ta Not Defteri/Get-Content Turkce harfleri dogru gosterir
    const fresh = !fs.existsSync(LOG) || fs.statSync(LOG).size === 0;
    fs.appendFileSync(LOG, `${fresh ? '﻿' : ''}${line}\n`);
  } catch { /* gunluk yazilamadiysa da devam */ }
}

function run(p) {
  return new Promise((resolve, reject) => {
    const child = spawn(p.cmd, p.args, { env: { ...process.env, ...(p.env || {}) }, windowsHide: true, windowsVerbatimArguments: !!p.verbatim, detached: !!p.detached, stdio: 'ignore' });
    child.on('error', reject);
    if (p.detached) { child.unref(); return resolve(); }
    const timer = setTimeout(() => { child.kill(); reject(new Error('zaman aşımı')); }, 15000);
    child.on('exit', (code) => { clearTimeout(timer); code === 0 || p.cmd === 'explorer.exe' ? resolve() : reject(new Error(`çıkış kodu ${code}`)); });
  });
}

// --- Tek kopya kilidi ---------------------------------------------------------
// Ayni kurulum klasorunde ikinci yardimci calismasin (ayni isi iki kez yapmasin). Windows'ta adlandirilmis kanal
// (named pipe) kullanilir: surec olunce (cokse bile) isletim sistemi kanali kendiliginden birakir, takili kalmaz.
// Kanal adi kurulum klasorunun ozetinden gelir; baska kullanici/klasor baska kanal kullanir.
// Diger sistemlerde klasordeki bir soket dosyasi; ona baglanilamiyorsa (eski surec olmus) silinip yeniden alinir.
export const ALREADY_RUNNING_CODE = 4;
export function lockPath(dir = HOME_DIR, platform = process.platform) {
  const id = createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 16);
  return platform === 'win32' ? `\\\\.\\pipe\\nerv-pc-${id}` : path.join(dir, `.nerv-pc-${id}.sock`);
}
const listenOnce = (where) => new Promise((resolve, reject) => {
  const srv = net.createServer((c) => c.end());
  srv.once('error', reject);
  srv.listen(where, () => { srv.off('error', reject); srv.unref(); resolve(srv); });
});
const isAlive = (where) => new Promise((resolve) => {
  const c = net.connect(where);
  c.once('connect', () => { c.destroy(); resolve(true); });
  c.once('error', () => resolve(false));
});
/**
 * Kilidi alir; baska kopya calisiyorsa null doner. waitMs boyunca tekrar dener:
 * guncellemeden sonra eski surec kapanirken yenisi baslarsa kilide takilmasin.
 */
export async function acquireLock(dir = HOME_DIR, { waitMs = 0, platform = process.platform } = {}) {
  const where = lockPath(dir, platform);
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      return await listenOnce(where);
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
      // Soket dosyasi kalmis ama sahibi yok: eski surec olmus, dosyayi kaldir
      if (platform !== 'win32' && !(await isAlive(where))) { try { fs.unlinkSync(where); } catch { /* */ } continue; }
      if (Date.now() >= until) return null;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
export const releaseLock = (lock) => new Promise((resolve) => { if (!lock) return resolve(); lock.close(() => resolve()); });

// servis.bat (sunucuda zamanlanmis gorev) altinda calisirken yeniden baslatmayi o yapar: cikis kodu 3
export const SERVIS_RESTART_CODE = 3;
export const underServis = (env = process.env) => env.NERV_PC_SERVIS === '1';

let helperLock = null;

/** Guncellemeden sonra yeni dosyalarla yeniden baslar (kucuk pencerede). Servis altinda yalniz cikar. */
function restartSelf() {
  log({ olay: 'yeniden-basliyor', servis: underServis() });
  // Kilit yeni surec baslamadan birakilir (yenisi ayrica birkac saniye bekleyerek dener)
  if (helperLock) { helperLock.close(); helperLock = null; }
  if (underServis()) return;
  const bat = path.join(HOME_DIR, 'baslat.bat');
  if (process.platform === 'win32' && fs.existsSync(bat)) {
    spawn('cmd.exe', ['/d', '/c', 'start', '"Nerv PC Yardimcisi"', '/min', `"${bat}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, cwd: HOME_DIR }).unref();
  } else {
    spawn(process.execPath, [path.join(HOME_DIR, 'nerv-pc.mjs')], { detached: true, stdio: 'ignore', cwd: HOME_DIR }).unref();
  }
}

function readConfig() {
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return null; }
  // Eski kurulumdan kalan hatali yollar (sondaki virgul, tirnak...) acilista duzeltilir
  const fixed = repairConfig(cfg);
  if (fixed) {
    try { fs.writeFileSync(CONFIG, JSON.stringify(fixed, null, 2)); } catch { /* yazilamazsa bellekte duzeltilmis hali kullanilir */ }
    log({ olay: 'ayar-duzeltildi', bridgeDir: fixed.bridgeDir ?? null, workDirs: fixed.workDirs ?? null });
    return fixed;
  }
  return cfg;
}

async function call(cfg, p, body, timeoutMs = 15000) {
  let res;
  try {
    res = await fetch(new URL(p, cfg.server), {
      method: body ? 'POST' : 'GET',
      headers: { 'x-nerv-device': cfg.key, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error(`Ağ sorunu: ${cfg.server} adresine ulaşılamadı. İnternet bağlantısını kontrol et.`);
  }
  if (res.status === 401) throw Object.assign(new Error('Anahtar sorunu: cihaz anahtarı geçersiz. Nerv Ayarlar\'dan yeni anahtar oluşturup tekrar dene (yeni anahtar eskisini geçersiz yapar).'), { fatal: true });
  if (res.status === 404 || res.status === 405) throw Object.assign(new Error(`Adres sorunu: ${cfg.server} bir Nerv sunucusu değil ya da Nerv güncel değil.`), { fatal: true });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw Object.assign(new Error(`Sunucu sorunu: Nerv ${res.status} hatası verdi, biraz sonra tekrar dene.`), errorDetail(res.status, p, body, cfg.key));
  }
  return res.json();
}

/**
 * Gunluge yazilacak hata ayrintisi: durum kodu, istek yolu (sorgu dizgisi yok) ve cevabin ilk 200 karakteri.
 * Cihaz anahtari, yetki basligi ya da sifre gunluge girmez (cevapta gecse bile maskelenir).
 */
export function errorDetail(status, p, body, key = '') {
  const yol = String(p || '').split(/[?#]/)[0].slice(0, 80);
  let govde = String(body || '').replace(/\s+/g, ' ').trim();
  if (key && key.length >= 8) govde = govde.split(key).join('***');
  govde = govde.replace(/(bearer|authorization|x-nerv-device|password|sifre|şifre|key|anahtar)("?\s*[:=]\s*"?)[^\s",}]+/gi, '$1$2***');
  let kod = null;
  try { kod = JSON.parse(body)?.code || null; } catch { /* JSON degil */ }
  return { status, path: yol, body: govde.slice(0, 200), code: kod };
}

/**
 * Hatadan sonra ne kadar beklenecek. 5xx ve ag hatalarinda en az 5 sn'den baslayip ikiye katlanir (en cok 5 dk);
 * Cloudflare gunluk siniri (503 kota) doluysa 15 dk. Boylece sorunlu sunucu daha da yorulmaz.
 */
export function nextWait(prev, e = {}) {
  if (e.status === 503 && e.code === 'kota') return 15 * 60_000;
  if (!e.status || e.status >= 500 || e.status === 429) return Math.min(Math.max(prev * 2, 5_000), 5 * 60_000);
  return Math.min(Math.max(prev * 2, 2_000), 30_000);
}

async function main(argv) {
  fs.mkdirSync(HOME_DIR, { recursive: true });
  const [cmd, a1, a2] = argv;
  if (cmd === 'eslestir') {
    const key = cleanInput(a2);
    if (key.length < 20) throw new Error('Anahtar sorunu: cihaz anahtarı boş ya da çok kısa. Nerv Ayarlar\'dan kopyalayıp yapıştır.');
    const server = serverFrom(cleanInput(a1));
    if (a1 && server !== cleanInput(a1).replace(/\/+$/, '')) console.log(`Girilen adres geçerli değil, varsayılan adres kullanılıyor.`);
    console.log(`Nerv adresi: ${server}`);
    const old = readConfig() || {};
    const cfg = { apps: {}, ...old, server, key };
    await call(cfg, '/api/pc/poll'); // anahtar calisiyor mu
    fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
    log({ olay: 'eslesti', server });
    return;
  }
  if (cmd === 'kopru') {
    // Claude koprusunun calisacagi TEK klasor (yalnizca bu klasor okunabilir)
    const cfg = readConfig();
    if (!cfg) throw new Error('Önce eşleştir.');
    // Arguman verilmisse (kur.bat'tan) once o denenir; gecersizse yeniden sorulur
    const dir = await askDir(a1, path.join(os.homedir(), 'Nerv Kopru'));
    fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, bridgeDir: dir }, null, 2));
    log({ olay: 'kopru-klasoru', dir });
    console.log(`Claude köprüsü klasörü: ${dir}`);
    return;
  }
  if (cmd === 'is-modu') {
    // Is modunun YEREL onayi. Nerv Ayarlar'daki onay da gerekir; ikisi birden yoksa calismaz.
    const cfg = readConfig();
    if (!cfg) throw new Error('Önce eşleştir.');
    if (a1 === 'kapat') {
      fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, workMode: false }, null, 2));
      log({ olay: 'is-modu', acik: false });
      console.log('İş modu bu makinede kapatıldı. Köprü salt okunur çalışır.');
      return;
    }
    if (a1 !== 'ac') throw new Error('Kullanım: node nerv-pc.mjs is-modu ac <klasör> [klasör...]  |  is-modu kapat');
    const given = argv.slice(2).map(cleanInput).filter(Boolean);
    const dirs = checkWorkDirs(given.length ? given.map((d) => { const r = cleanDir(d); if (r.error) throw new Error(r.error); return r.dir; }) : [cfg.bridgeDir].filter(Boolean), { helperDir: HOME_DIR });
    console.log('İŞ MODU: Claude bu makinede şu klasörlerde dosya oluşturup düzenleyebilecek:');
    for (const d of dirs) console.log(`  ${d}`);
    console.log('Komut çalıştırma, klasör dışına yazma, silme, gönderme gibi işler her seferinde Nerv ekranında senin onayını bekler.');
    const rl = (await import('node:readline')).createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((r) => rl.question('Açmak için büyük harflerle EVET yaz: ', r));
    rl.close();
    if (answer.trim() !== 'EVET') { console.log('Açılmadı.'); return; }
    fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, workMode: true, workDirs: dirs }, null, 2));
    log({ olay: 'is-modu', acik: true, klasorler: dirs });
    console.log('Bu makinede iş modu açıldı. Nerv › Ayarlar › Bilgisayar yardımcısı bölümünde bu makine için de açman gerekir. Yardımcıyı yeniden başlat.');
    return;
  }
  if (cmd === 'gelistirme') {
    // Nerv'i konusarak gelistirme: Claude bu repoda (ayri dalda) calisir; yayin ve push yalnizca Nerv'deki onayla
    const cfg = readConfig();
    if (!cfg) throw new Error('Önce eşleştir.');
    const r = cleanDir(a1);
    if (r.error) throw new Error(r.error);
    if (!fs.existsSync(path.join(r.dir, '.git'))) throw new Error(`"${r.dir}" bir git reposu değil. Önce gelistirme-kur.bat ile klonla.`);
    checkWorkDirs([r.dir], { helperDir: HOME_DIR });
    const base = cleanInput(a2) || null;
    if (base && !/^[\w./-]{1,100}$/.test(base)) throw new Error('Dal adı geçersiz.');
    console.log(`GELİŞTİRME: Nerv'e "kendini geliştir" dediğinde Claude ${r.dir} içinde ayrı bir dalda dosya oluşturup düzenleyebilecek.`);
    console.log("Testleri ve build'i yardımcı çalıştırır (Claude'un yazdığı kod bu kullanıcının yetkisiyle çalışır).");
    console.log("Yayın (wrangler deploy) ve git push yalnızca Nerv ekranındaki onayla yapılır. Nerv Ayarlar'da bu makine için iş modu da açık olmalı.");
    const rl = (await import('node:readline')).createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((res) => rl.question('Açmak için büyük harflerle EVET yaz: ', res));
    rl.close();
    if (answer.trim() !== 'EVET') { console.log('Açılmadı.'); return; }
    fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, devDir: r.dir, devBase: base }, null, 2));
    log({ olay: 'gelistirme-klasoru', dir: r.dir, dal: base });
    console.log('Tamam. Yardımcıyı yeniden başlat.');
    return;
  }
  if (cmd === 'beyin') {
    const cfg = readConfig();
    if (!cfg) throw new Error('Önce eşleştir.');
    const r = cleanDir(a1);
    if (r.error) throw new Error(r.error);
    if (!fs.existsSync(path.join(r.dir, 'gorevler'))) throw new Error(`"${r.dir}" içinde gorevler klasörü yok. Google Drive masaüstü uygulamasındaki Nerv-Beyin klasörünü seç.`);
    fs.writeFileSync(CONFIG, JSON.stringify({ ...cfg, beyinDir: r.dir }, null, 2));
    log({ olay: 'beyin-klasoru', dir: r.dir });
    console.log(`Nerv-Beyin klasörü: ${r.dir}`);
    return;
  }
  if (cmd === 'durdur') {
    fs.writeFileSync(STOP, 'durdur');
    console.log('Durdurma isteği bırakıldı; yardımcı birkaç saniye içinde kapanır.');
    return;
  }
  const dry = cmd === '--kuru';
  const cfg = readConfig();
  if (!cfg?.server || !cfg?.key) throw new Error('Önce eşleştir: node nerv-pc.mjs eslestir <nerv adresi> <cihaz anahtarı>');
  helperLock = await acquireLock(HOME_DIR, { waitMs: 8000 });
  if (!helperLock) {
    log({ olay: 'zaten-calisiyor', mesaj: 'Bu klasörde başka bir yardımcı zaten çalışıyor; bu kopya kapandı.' });
    console.log('Yardımcı bu bilgisayarda (bu klasörde) zaten çalışıyor; ikinci kopya açılmadı.');
    process.exitCode = ALREADY_RUNNING_CODE;
    return;
  }
  try { fs.unlinkSync(STOP); } catch { /* yoksa sorun yok */ }
  process.title = 'Nerv PC Yardimcisi';
  const beyinDir = findBeyin(cfg);
  log({ olay: 'basladi', server: cfg.server, kuru: dry, beyin: beyinDir });
  if (beyinDir) cfg.beyinDir = beyinDir; // kopru de okuyabilsin (yalnizca bellekte)
  const bridge = createBridge({
    cfg, log, helperDir: HOME_DIR,
    // Is modu onaylari: yardimci yalnizca ister ve sonucu okur; karari Nerv sayfasi verir
    approvals: { request: (b) => call(cfg, '/api/pc/approval', b), status: (id) => call(cfg, `/api/pc/approval?id=${encodeURIComponent(id)}`) },
  });
  // Windows'ta Git Bash yoksa Claude komutlari PowerShell araciyla calistirir (is modu ikisini de acar)
  const win = process.platform === 'win32';
  const gb = win ? gitBashPath() : null;
  if (win) log(gb ? { olay: 'git-bash', yol: gb } : { olay: 'uyari', mesaj: 'Git for Windows (Git Bash) bulunamadı: Claude komutları PowerShell aracıyla çalıştıracak. Sorun olursa Git for Windows kur (KOPRU-KURULUM.md).' });
  // Kopru bilgisi Nerv'e bildirilir (klasor ayarli mi); soru icerigi degil
  await call(cfg, '/api/pc/hello', { bridge: { version: HELPER_VERSION, platform: process.platform, ...(win ? { gitBash: !!gb } : {}), dir: cfg.bridgeDir ? path.basename(cfg.bridgeDir) : null, ready: !!(cfg.bridgeDir && fs.existsSync(cfg.bridgeDir)), work: cfg.workMode === true, beyin: !!beyinDir, dev: !!(cfg.devDir && fs.existsSync(path.join(cfg.devDir, '.git'))), workDirs: (cfg.workDirs || []).map((d) => path.basename(d)) } }).catch(() => {});
  const dev = createDev({ cfg, log, bridge, send: (b) => call(cfg, '/api/pc/dev', b) });
  const DEV_OPS = { gelistir: 'develop', yayinla: 'publish', geri_al: 'rollback', gelistir_iptal: 'cancel' };
  let wait = POLL_MS;
  for (;;) {
    if (fs.existsSync(STOP)) {
      try { fs.unlinkSync(STOP); } catch { /* */ }
      log({ olay: 'durduruldu' });
      return;
    }
    try {
      // Uzun bekleme: sunucu is gelene ya da 25 sn dolana kadar bekletir (Cloudflare ucretsiz gunluk istek siniri).
      // Sunucu bekletmeden hemen dondurduyse (eski sunucu) eski hizda (2 sn) sorulur.
      const t0 = Date.now();
      const { commands = [] } = await call(cfg, `/api/pc/poll?wait=${POLL_WAIT_S}`, undefined, (POLL_WAIT_S + 15) * 1000);
      wait = commands.length || Date.now() - t0 > 1500 ? 100 : POLL_MS;
      for (const c of commands) {
        if (c.action?.do === 'claude_sor') {
          if (dry) { log({ olay: 'kopru', id: c.id, kuru: true }); continue; }
          // Beklenmez: calisirken iptal komutu da gelebilsin
          bridge.run({ ...c.action, id: c.action.job || c.id }, (part) => call(cfg, '/api/pc/bridge', part));
          continue;
        }
        if (c.action?.do === 'guncelle') {
          // Yalnizca Adil'in Ayarlar'daki dugmesiyle gelir. Claude isi surerken guncellenmez.
          if (dry || bridge.busy()) {
            const message = dry ? 'kuru çalışma: güncellenmedi' : 'Claude işi sürüyor; bitince tekrar dene.';
            log({ olay: 'guncelle', ok: false, message });
            await call(cfg, '/api/pc/result', { id: c.id, do: 'guncelle', ok: false, message }).catch(() => {});
            continue;
          }
          try {
            const r = await applyUpdate({ server: cfg.server, dir: HOME_DIR, log });
            const message = r.changed.length ? `güncellendi: ${r.version}` : `zaten güncel: ${r.version}`;
            await call(cfg, '/api/pc/result', { id: c.id, do: 'guncelle', ok: true, message }).catch(() => {});
            if (r.changed.length) { restartSelf(); setTimeout(() => process.exit(underServis() ? SERVIS_RESTART_CODE : 0), 300); return; }
          } catch (e) {
            log({ olay: 'guncelle', ok: false, message: e.message });
            await call(cfg, '/api/pc/result', { id: c.id, do: 'guncelle', ok: false, message: e.message }).catch(() => {});
          }
          continue;
        }
        if (DEV_OPS[c.action?.do]) {
          if (dry) { log({ olay: 'gelistir', do: c.action.do, kuru: true }); continue; }
          // Beklenmez: is surerken iptal komutu da gelebilsin. Klasor sunucudan degil, bu makinenin ayarindan gelir.
          dev[DEV_OPS[c.action.do]](c.action).catch((e) => log({ olay: 'gelistir-hata', hata: e.message }));
          continue;
        }
        if (c.action?.do === 'gorev_yaz') {
          let ok = true;
          let message;
          try {
            if (dry) message = 'kuru çalışma: yazılmadı';
            else message = `yazıldı: ${path.basename(writeTask(beyinDir, c.action.file, c.action.content))}`;
          } catch (e) { ok = false; message = e.message; }
          log({ olay: 'gorev', id: c.id, dosya: String(c.action.file || '').slice(0, 120), ok, message });
          await call(cfg, '/api/pc/result', { id: c.id, do: 'gorev_yaz', file: c.action.file, ok: ok && !dry, message }).catch(() => {});
          continue;
        }
        if (c.action?.do === 'claude_dur') {
          log({ olay: 'kopru-durdur', id: c.action.job, oldu: bridge.cancel(c.action.job) });
          continue;
        }
        let ok = true;
        let message = '';
        try {
          const p = plan(c.action, { apps: cfg.apps || {} });
          message = p.say;
          if (!dry) await run(p);
        } catch (e) {
          ok = false;
          message = e.message;
        }
        log({ olay: 'komut', id: c.id, do: c.action?.do, ok, message, kuru: dry });
        await call(cfg, '/api/pc/result', { id: c.id, do: c.action?.do, ok, message }).catch(() => {});
      }
    } catch (e) {
      log({ olay: 'hata', message: e.message, ...(e.status ? { durum: e.status, yol: e.path, govde: e.body } : {}) });
      if (e.fatal) process.exit(2);
      wait = nextWait(wait, e); // sunucu ya da ag sorunu: artan bekleme
    }
    await new Promise((r) => setTimeout(r, wait));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
