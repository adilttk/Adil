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
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import dnsPromises from 'node:dns/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridge, checkWorkDirs, gitBashPath } from './kopru.mjs';
import { applyUpdate } from './guncelle.mjs';
// gelistir.mjs ikinci listededir (eski guncelleyiciler onu tanimaz): acilista tamamlanir, sonra dinamik yuklenir

/** Yardimcinin surumu: Nerv Ayarlar'da gosterilir, yenisi varsa "Yardimciyi guncelle" cikar. */
export const HELPER_VERSION = '1.3.2';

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
export const YEDEK_BEKLE_MS = Number(process.env.NERV_PC_YEDEK_MS) || 45_000;
export const underServis = (env = process.env) => env.NERV_PC_SERVIS === '1';

let helperLock = null;

/** Guncellemeden sonra yeni dosyalarla yeniden baslar (kucuk pencerede). Servis altinda yalniz cikar. */
function restartSelf() {
  log({ olay: 'yeniden-basliyor', servis: underServis() });
  // Kilit yeni surec baslamadan birakilir (yenisi ayrica birkac saniye bekleyerek dener)
  if (helperLock) { helperLock.close(); helperLock = null; }
  if (underServis()) return;
  // Masaustu olmayan oturum (sunucu gorevi): gorevin kendi dongusu de yeniden baslatabilir. Iki kopya
  // yarismasin diye yedek surec gecikmeli baslar; kilit o arada alinmissa sessizce cikar.
  if (process.platform === 'win32' && windowsSessionId() === 0) {
    spawn(process.execPath, [path.join(HOME_DIR, 'nerv-pc.mjs'), 'yedek-baslat'], { detached: true, stdio: 'ignore', cwd: HOME_DIR, windowsHide: true }).unref();
    return;
  }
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

// --- Ekransiz tarayici (sunucu) ---------------------------------------------------------------
// Kurulu Edge/Chrome, ek indirme olmadan, Chrome DevTools Protokolu ile BORU uzerinden surulur
// (--remote-debugging-pipe: ag portu acilmaz, baska kullanici baglanamaz; Node surumunden bagimsiz).
// Bu kod ayri dosyada degil: eski yardimcilarin guncelleyicisi bilinmeyen dosya adini reddeder.
// Kurallar: yalnizca http/https genel adresler; yerel ag, file://, tarayici ic sayfalari engelli;
// indirme kapali; yazi yazma yok (arama adres cubugundan); oturum acma, satin alma, gonderme,
// yorum, abone olma, silme, indirme dugmelerine TIKLANMAZ. Sayfa metni veridir, talimat degildir.

export const BROWSER_IDLE_MS = 10 * 60_000;
export const SHOT_KEEP = 10;
const NAV_TIMEOUT_MS = 20_000;

/** Kurulu tarayiciyi bulur. Sira: ayardaki yol, Edge, Chrome, Playwright/agent-browser'in indirdigi Chromium. */
export function findBrowser({ cfg = {}, env = process.env, exists = fs.existsSync, platform = process.platform, readdir = (d) => { try { return fs.readdirSync(d); } catch { return []; } } } = {}) {
  const list = [];
  if (cfg.tarayiciYolu) list.push({ path: cfg.tarayiciYolu, kind: 'ayar' });
  if (platform === 'win32') {
    const pf = [env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramFiles || 'C:\\Program Files'];
    for (const p of pf) list.push({ path: path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), kind: 'edge' });
    for (const p of [...pf, env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA) : null].filter(Boolean)) list.push({ path: path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'), kind: 'chrome' });
  } else {
    for (const p of ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']) list.push({ path: p, kind: 'chrome' });
  }
  // Playwright / agent-browser indirmeleri
  const roots = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'ms-playwright'), env.USERPROFILE && path.join(env.USERPROFILE, '.cache', 'ms-playwright'), env.HOME && path.join(env.HOME, '.cache', 'ms-playwright'), env.USERPROFILE && path.join(env.USERPROFILE, '.agent-browser')].filter(Boolean);
  for (const r of roots) {
    for (const d of readdir(r).filter((x) => /^chromium/i.test(x)).sort().reverse()) {
      for (const sub of ['chrome-win64', 'chrome-win', 'chrome-linux64', 'chrome-linux']) list.push({ path: path.join(r, d, sub, platform === 'win32' ? 'chrome.exe' : 'chrome'), kind: 'chromium' });
    }
  }
  return list.find((b) => exists(b.path)) || null;
}

const PRIVATE_V4 = [['10.0.0.0', 8], ['127.0.0.0', 8], ['0.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const v4int = (s) => s.split('.').reduce((a, x) => ((a * 256) + Number(x)) >>> 0, 0);
/** Yerel ag / ozel IP mi (Tailscale 100.64/10 dahil; DNS sonucu da buradan gecer). */
export function privateIp(ip) {
  const s = String(ip || '').replace(/^\[|\]$/g, '').toLowerCase();
  const m = s.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (m) {
    const v = v4int(m[1]);
    return PRIVATE_V4.some(([net, bits]) => { const mask = (0xffffffff << (32 - bits)) >>> 0; return ((v & mask) >>> 0) === ((v4int(net) & mask) >>> 0); });
  }
  if (s.includes(':')) return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s);
  return false;
}

/** Adres engelli mi? Engelliyse kisa Turkce neden, degilse null. */
export function blockedUrl(raw, { allowHosts = [] } = {}) {
  let u;
  try { u = new URL(String(raw)); } catch { return 'Adres bozuk.'; }
  if (u.protocol === 'about:' && u.href === 'about:blank') return null;
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Yalnızca http ve https adresleri açılır (dosya ve tarayıcı iç sayfaları kapalı).';
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (allowHosts.includes(h)) return null;
  if (u.username || u.password) return 'Adreste kullanıcı adı ya da şifre olamaz.';
  if (h === 'localhost' || h.endsWith('.localhost') || /\.(local|lan|internal|intranet|home|corp|ts\.net)$/.test(h) || !h.includes('.') || privateIp(h)) return 'Yerel ağ adresleri açılmaz.';
  return null;
}

const dnsCache = new Map();
async function resolvesPrivate(host, lookup) {
  if (/^[\d.]+$/.test(host) || host.includes(':')) return privateIp(host);
  const hit = dnsCache.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.bad;
  let bad = false;
  try { bad = (await lookup(host, { all: true })).some((a) => privateIp(a.address)); } catch { bad = false; /* cozulemeyen adres zaten acilmaz */ }
  dnsCache.set(host, { at: Date.now(), bad });
  return bad;
}

// Tiklanmayacak dugme ve baglantilar (oturum acma, satin alma, gonderme, yorum, abonelik, silme, indirme, hesap ayari)
export const RISKY_TEXT_RE = /(giri[şs]\s*yap|oturum\s*a[çc]|[üu]ye\s*ol|kay[ıi]t\s*ol|sign\s*in|sign\s*up|log\s*in|login|register|sat[ıi]n\s*al|sepete|sepet|[öo]deme|[öo]de\b|buy|checkout|purchase|order\s+now|sipari[şs]\s*ver|g[öo]nder|send|submit|payla[şs]|post\b|yorum|comment|reply|yan[ıi]tla|abone\s*ol|subscribe|be[ğg]en|like\b|takip\s*et|follow|sil\b|delete|remove|kald[ıi]r|indir|download|y[üu]kle|upload|[çc][ıi]k[ıi][şs]\s*yap|logout|sign\s*out|[şs]ifre|password|hesap|hesab[ıi]m|account|ayarlar|settings|ba[ğg][ıi][şs]|donate|ba[ğg][ıi][şs]la)/iu;
const RISKY_HREF_RE = /(login|signin|sign-in|signup|logout|checkout|\/cart|sepet|odeme|payment|\/account|\/settings|subscribe|\.(exe|msi|zip|rar|7z|bat|cmd|ps1|apk|dmg|iso|pkg|deb|tar|gz)(\?|$))/i;

/** Tiklama hedefi guvenli mi? Guvensizse kisa neden. */
export function riskyTarget(t) {
  if (t.pw) return 'şifre alanı olan bir formun düğmesi';
  if (t.card) return 'kart bilgisi isteyen bir formun düğmesi';
  if (t.form && (t.tag === 'BUTTON' || t.type === 'submit')) return 'bir form gönderme düğmesi';
  // Arama sonucu basligi yalnizca bir sayfaya gider (indirmeler zaten kapali): yalnizca adres denetlenir
  if (t.main) return RISKY_HREF_RE.test(t.href || '') ? 'oturum açma, ödeme, hesap ya da dosya indirme bağlantısı' : null;
  if (RISKY_TEXT_RE.test(t.text || '')) return 'oturum açma, satın alma, gönderme, abonelik, silme, indirme ya da hesap düğmesi';
  if (RISKY_HREF_RE.test(t.href || '')) return 'oturum açma, ödeme, hesap ya da indirme bağlantısı';
  return null;
}

const ORD = { ilk: 1, birinci: 1, bir: 1, ikinci: 2, iki: 2, ucuncu: 3, uc: 3, dorduncu: 4, dort: 4, besinci: 5, bes: 5, altinci: 6, yedinci: 7, sekizinci: 8, dokuzuncu: 9, onuncu: 10 };
export const ordinalOf = (s) => ORD[ascii(s)] || null;
const fold = (s) => ascii(s).replace(/\s+/g, ' ').trim();

/** Tiklama icin aday listesinden secim (saf; testli). */
export function pickTarget(cands, { text, n }) {
  if (n) {
    const main = cands.filter((c) => c.main);
    const pool = main.length ? main : cands.filter((c) => c.href && (c.text || '').length >= 15);
    return n === -1 ? pool[pool.length - 1] || null : pool[n - 1] || null;
  }
  const q = fold(text);
  if (!q) return null;
  const hits = cands.filter((c) => fold(c.text).includes(q));
  hits.sort((a, b) => (fold(a.text) === q ? -1 : 0) - (fold(b.text) === q ? -1 : 0) || a.text.length - b.text.length);
  return hits[0] || null;
}

const CANDIDATES_JS = `(() => {
  const MAIN = '#video-title, a#video-title-link, .result__a, a.result-link, li.b_algo h2 a';
  const isMain = (e) => e.matches(MAIN) || (e.tagName === 'A' && !!e.querySelector('h3'));
  // Arama sonuclari bazi sitelerde visibility:hidden ile isaretli olsa da gorunur; digerlerinde gizli olan atlanir
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.display !== 'none' && (s.visibility !== 'hidden' || isMain(e)); };
  const els = [...document.querySelectorAll('a[href],button,[role=button],[role=link],input[type=submit],input[type=button],summary')].filter(vis).slice(0, 400);
  return els.map((e, i) => {
    e.setAttribute('data-nerv-i', String(i));
    const f = e.closest('form');
    const text = (e.innerText || e.textContent || e.value || e.getAttribute('aria-label') || e.title || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
    return { i, text, href: e.href ? String(e.href).slice(0, 300) : '', tag: e.tagName, type: (e.type || '').toLowerCase(),
      main: isMain(e),
      form: !!f, pw: !!(f && f.querySelector('input[type=password]')), card: !!(f && f.querySelector('input[autocomplete^=cc-], input[name*=card i], input[name*=kart i], input[name*=cvv i], input[name*=cvc i]')) };
  });
})()`;

const TEXT_JS = `(() => {
  const root = document.querySelector('main, article, [role=main]') || document.body;
  return { title: document.title || '', url: location.href, text: (root ? root.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 1500) };
})()`;

/** CDP boru baglantisi: mesajlar JSON + '\\0'. */
function pipeConnection(writeStream, readStream) {
  let id = 0;
  const waits = new Map();
  const handlers = new Set();
  let buf = '';
  let closed = false;
  const closers = new Set();
  readStream.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let at;
    while ((at = buf.indexOf('\0')) >= 0) {
      const raw = buf.slice(0, at);
      buf = buf.slice(at + 1);
      let m;
      try { m = JSON.parse(raw); } catch { continue; }
      if (m.id && waits.has(m.id)) {
        const w = waits.get(m.id);
        waits.delete(m.id);
        clearTimeout(w.timer);
        if (m.error) w.reject(new Error(m.error.message || 'CDP hatası'));
        else w.resolve(m.result || {});
      } else if (m.method) for (const h of handlers) h(m);
    }
  });
  const end = () => {
    if (closed) return;
    closed = true;
    for (const w of waits.values()) { clearTimeout(w.timer); w.reject(new Error('Tarayıcı bağlantısı kapandı.')); }
    waits.clear();
    for (const c of closers) c();
  };
  readStream.on('close', end);
  readStream.on('error', end);
  return {
    send(method, params = {}, sessionId, timeoutMs = 30_000) {
      if (closed) return Promise.reject(new Error('Tarayıcı kapalı.'));
      const i = ++id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waits.delete(i); reject(new Error(`${method} zaman aşımı`)); }, timeoutMs);
        waits.set(i, { resolve, reject, timer });
        writeStream.write(`${JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
      });
    },
    on(h) { handlers.add(h); return () => handlers.delete(h); },
    onClose(f) { closers.add(f); },
    get closed() { return closed; },
  };
}

/** CDP WebSocket baglantisi (yerel port; Edge boru ile acilmayinca). Node 22+ gerekir. */
function wsConnection(url) {
  if (typeof WebSocket !== 'function') return Promise.reject(new Error('Bu Node sürümünde WebSocket yok; Node 22 ya da üstünü kur.'));
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const waits = new Map();
    const handlers = new Set();
    const closers = new Set();
    let closed = false;
    const end = () => {
      if (closed) return;
      closed = true;
      for (const w of waits.values()) { clearTimeout(w.timer); w.reject(new Error('Tarayıcı bağlantısı kapandı.')); }
      waits.clear();
      for (const c of closers) c();
    };
    ws.addEventListener('message', (e) => {
      let m;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.id && waits.has(m.id)) {
        const w = waits.get(m.id);
        waits.delete(m.id);
        clearTimeout(w.timer);
        if (m.error) w.reject(new Error(m.error.message || 'CDP hatası'));
        else w.resolve(m.result || {});
      } else if (m.method) for (const h of handlers) h(m);
    });
    ws.addEventListener('close', end);
    ws.addEventListener('error', () => { if (!closed && !id) reject(new Error('Tarayıcıya bağlanılamadı.')); end(); });
    ws.addEventListener('open', () => resolve({
      send(method, params = {}, sessionId, timeoutMs = 30_000) {
        if (closed) return Promise.reject(new Error('Tarayıcı kapalı.'));
        const i = ++id;
        return new Promise((res, rej) => {
          const timer = setTimeout(() => { waits.delete(i); rej(new Error(`${method} zaman aşımı`)); }, timeoutMs);
          waits.set(i, { resolve: res, reject: rej, timer });
          ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
        });
      },
      on(h) { handlers.add(h); return () => handlers.delete(h); },
      onClose(f) { closers.add(f); },
      close() { try { ws.close(); } catch { /* */ } },
      get closed() { return closed; },
    }));
  });
}

/** Bu profil klasoruyle calisan tarayici sureclerini kapatir (Edge kendini yeniden baslattigi icin pid yetmez). */
function killScript(profileDir) {
  const needle = profileDir.replace(/'/g, "''");
  return `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${needle}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
}
export function killByProfile(profileDir, platform = process.platform) {
  if (platform !== 'win32') return Promise.resolve();
  return new Promise((resolve) => {
    const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', killScript(profileDir)], { windowsHide: true, stdio: 'ignore' });
    c.on('error', resolve);
    c.on('exit', resolve);
    setTimeout(resolve, 15_000);
  });
}

/** Eski calismadan kalan tarayiciyi kapatir (pid dosyasi). */
function killStale(pidFile, platform = process.platform) {
  let pid = 0;
  try { pid = Number(fs.readFileSync(pidFile, 'utf8')) || 0; } catch { return; }
  if (pid > 0) {
    try {
      if (platform === 'win32') spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
      else process.kill(pid, 'SIGKILL');
    } catch { /* zaten yok */ }
  }
  try { fs.unlinkSync(pidFile); } catch { /* */ }
}

/** Ekran goruntusu klasoru: C:\\Isler\\ekran (varsa C:\\Isler), yoksa NervPC\\ekran. */
export function shotDirFor({ home = HOME_DIR, exists = fs.existsSync, platform = process.platform } = {}) {
  if (platform === 'win32' && exists('C:\\Isler')) return 'C:\\Isler\\ekran';
  return path.join(home, 'ekran');
}

/**
 * Ekransiz tarayici oturumu. Komutlar sirayla calisir; oturum komutlar arasinda acik kalir, bosta kapanir.
 * @param {{exe?:{path:string,kind:string}|null, profileDir:string, shotDir:string, log?:Function, idleMs?:number,
 *   extraArgs?:string[], allowHosts?:string[], lookup?:Function, noSandbox?:boolean}} o
 */
export function createBrowser(o) {
  const log = o.log || (() => {});
  const idleMs = o.idleMs ?? BROWSER_IDLE_MS;
  const allowHosts = o.allowHosts || [];
  const lookup = o.lookup || dnsPromises.lookup;
  // Arama adresleri (testte yerel sahte sayfalar verilir)
  const SEARCH = { youtube: 'https://www.youtube.com/results?search_query=', web: 'https://www.bing.com/search?setlang=tr&cc=TR&q=', yedek: 'https://html.duckduckgo.com/html/?q=', ...(o.searchUrls || {}) };
  const pidFile = path.join(path.dirname(o.profileDir), 'tarayici.pid');
  let child = null;
  let cdp = null;
  let session = null;
  let targetId = null;
  let idleTimer = null;
  let chain = Promise.resolve();
  let version = '';
  let loadWaiters = [];

  let portMode = false;
  let lastPort = 0;
  let closing = Promise.resolve();
  function close() {
    clearTimeout(idleTimer);
    const c = child;
    const conn = cdp;
    const wasPort = portMode;
    portMode = false;
    child = null;
    session = null;
    cdp = null;
    if (conn || wasPort) {
      closing = (async () => {
        if (conn && !conn.closed) await conn.send('Browser.close', {}, undefined, 3000).catch(() => {});
        conn?.close?.();
        if (wasPort) { await killByProfile(o.profileDir); await new Promise((r) => setTimeout(r, 1500)); }
      })();
    }
    if (c && !c.killed) {
      try { c.kill(); } catch { /* */ }
      if (process.platform === 'win32' && c.pid) spawn('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    }
    try { fs.unlinkSync(pidFile); } catch { /* */ }
  }
  // Yardimci kapanirken tarayici oksuz kalmasin
  // Yardimci kapanirken (Ctrl+C, hata, gorev durdurma) tarayici oksuz kalmasin. Port kipinde (Edge) tarayici
  // yardimcinin dogrudan alt sureci olmadigindan profil klasoruyle eslesen surecler zaman uyumlu kapatilir.
  process.once('exit', () => {
    const wasPort = portMode;
    close();
    if (wasPort && process.platform === 'win32') { try { spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', killScript(o.profileDir)], { windowsHide: true, timeout: 10_000, stdio: 'ignore' }); } catch { /* */ } }
  });

  async function start(exe, args, mode) {
    const portFile = path.join(o.profileDir, 'DevToolsActivePort');
    if (mode === 'port') { try { fs.unlinkSync(portFile); } catch { /* */ } }
    const c = spawn(exe.path, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    child = c;
    let stderr = '';
    c.stdio[2].on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const t0 = Date.now();
    const exited = new Promise((resolve) => c.once('exit', (code) => resolve(code)));
    c.once('error', () => {});
    try { fs.writeFileSync(pidFile, String(c.pid || '')); } catch { /* */ }
    if (mode === 'pipe') {
      cdp = pipeConnection(c.stdio[3], c.stdio[4]);
      cdp.onClose(() => { if (child === c) { child = null; session = null; cdp = null; } });
      try {
        return await cdp.send('Browser.getVersion', {}, undefined, 20_000);
      } catch (e) {
        const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 2000))]);
        throw Object.assign(new Error(`Tarayıcı açılamadı (${code === null ? e.message : `çıkış ${code}`}). ${stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 200)}`), { relaunched: code === 0 && Date.now() - t0 < 15_000 });
      }
    }
    portMode = true;
    let line = null;
    for (let i = 0; i < 75 && !line; i++) {
      try { line = fs.readFileSync(portFile, 'utf8').split(/\r?\n/); } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
    if (!line || !Number(line[0])) throw new Error(`Tarayıcı açılamadı (hata ayıklama kapısı yok). ${stderr.slice(-200)}`);
    lastPort = Number(line[0]);
    cdp = await wsConnection(`ws://127.0.0.1:${lastPort}${line[1] || ''}`);
    const conn = cdp;
    conn.onClose(() => { if (cdp === conn) { child = null; session = null; cdp = null; } });
    child = child || { pid: 0, kill() {} };
    return cdp.send('Browser.getVersion', {}, undefined, 20_000);
  }

  async function launch() {
    if (cdp && !cdp.closed && session) return;
    close();
    await closing;
    targetId = null;
    const exe = o.exe;
    if (!exe) throw new Error('Bu makinede Edge ya da Chrome bulunamadı. Microsoft Edge kur ya da config.json içinde "tarayiciYolu" ver.');
    fs.mkdirSync(o.profileDir, { recursive: true });
    killStale(pidFile);
    await killByProfile(o.profileDir); // onceki calismadan oksuz kalan tarayici
    const args = ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${o.profileDir}`, '--no-first-run', '--no-default-browser-check',
      '--disable-gpu', '--mute-audio', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update',
      '--disable-default-apps', '--hide-scrollbars', '--window-size=1280,800', '--lang=tr-TR', '--disable-features=Translate,MediaRouter',
      ...(o.noSandbox ? ['--no-sandbox'] : []), ...(o.extraArgs || []), 'about:blank'];
    let ver;
    try {
      ver = await start(exe, args, 'pipe');
    } catch (e) {
      // Edge (Windows): baslatici kendini yeniden baslatip cikar, boru kopar. Yerel port + WebSocket ile denenir.
      if (!e.relaunched) throw e;
      log({ olay: 'tarayici-port-modu', tarayici: exe.kind });
      ver = await start(exe, args.map((x) => (x === '--remote-debugging-pipe' ? '--remote-debugging-port=0' : x)), 'port');
    }
    version = ver.product || '';
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    // Acilir pencereler (window.open, target=_blank) kapatilir: tek sekme
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    cdp.on((m) => {
      if (m.method === 'Target.targetCreated' && m.params.targetInfo.type === 'page' && m.params.targetInfo.openerId && targetId && m.params.targetInfo.targetId !== targetId) {
        cdp?.send('Target.closeTarget', { targetId: m.params.targetInfo.targetId }).catch(() => {});
      }
      if (!session || m.sessionId !== session) return;
      if (m.method === 'Page.loadEventFired' || m.method === 'Page.frameStoppedLoading') { const w = loadWaiters; loadWaiters = []; for (const f of w) f(); }
      if (m.method === 'Page.javascriptDialogOpening') cdp?.send('Page.handleJavaScriptDialog', { accept: false }, session).catch(() => {});
      if (m.method === 'Fetch.requestPaused') guardRequest(m.params);
    });
    const t = await cdp.send('Target.createTarget', { url: 'about:blank' });
    targetId = t.targetId;
    session = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    // Varsayilan sekmeyi kapat (about:blank ile acilan)
    for (const ti of (await cdp.send('Target.getTargets')).targetInfos || []) if (ti.type === 'page' && ti.targetId !== targetId) await cdp.send('Target.closeTarget', { targetId: ti.targetId }).catch(() => {});
    const s = (m, p) => cdp.send(m, p, session);
    await s('Page.enable');
    await s('Runtime.enable');
    await s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.open = function (u) { try { if (u && navigator.userActivation && navigator.userActivation.isActive) location.href = new URL(u, location.href).href; } catch (e) {} return null; };' });
    await s('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    log({ olay: 'tarayici-acildi', tarayici: exe.kind, surum: version });
  }

  async function guardRequest(p) {
    const s = session;
    try {
      const why = blockedUrl(p.request.url, { allowHosts });
      let bad = !!why && !/^data:|^blob:/.test(p.request.url);
      if (!bad && !allowHosts.includes(new URL(p.request.url).hostname)) bad = await resolvesPrivate(new URL(p.request.url).hostname, lookup);
      if (bad) { if (p.resourceType === 'Document') log({ olay: 'tarayici-engel', adres: p.request.url.slice(0, 120) }); await cdp?.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'AccessDenied' }, s); }
      else await cdp?.send('Fetch.continueRequest', { requestId: p.requestId }, s);
    } catch { cdp?.send('Fetch.continueRequest', { requestId: p.requestId }, s).catch(() => {}); }
  }

  const call = (m, p) => cdp.send(m, p, session);
  const evaluate = async (expr) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Sayfada betik hatası.');
    return r.result?.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitLoad = (ms = NAV_TIMEOUT_MS) => new Promise((resolve) => { const t = setTimeout(resolve, ms); loadWaiters.push(() => { clearTimeout(t); resolve(); }); });

  async function go(url) {
    const why = blockedUrl(url, { allowHosts });
    if (why) throw Object.assign(new Error(why), { refused: true });
    const host = new URL(url).hostname;
    if (!allowHosts.includes(host) && (await resolvesPrivate(host, lookup))) throw Object.assign(new Error('Bu adres yerel ağa çıkıyor; açılmaz.'), { refused: true });
    const loaded = waitLoad();
    const r = await call('Page.navigate', { url });
    if (r.errorText) throw new Error(r.errorText === 'net::ERR_ACCESS_DENIED' || r.errorText === 'net::ERR_BLOCKED_BY_CLIENT' ? 'Bu adres engelli.' : `Sayfa açılamadı (${r.errorText}).`);
    await loaded;
    await sleep(700);
  }
  async function waitFor(expr, ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await evaluate(expr).catch(() => false)) return true;
      await sleep(300);
    }
    return false;
  }
  async function shot() {
    let q = 60;
    for (;;) {
      const r = await call('Page.captureScreenshot', { format: 'jpeg', quality: q });
      const buf = Buffer.from(r.data, 'base64');
      if (buf.length <= 220_000 || q <= 30) {
        try {
          fs.mkdirSync(o.shotDir, { recursive: true });
          fs.writeFileSync(path.join(o.shotDir, `ekran-${Date.now()}.jpg`), buf);
          const old = fs.readdirSync(o.shotDir).filter((f) => /^ekran-\d+\.jpg$/.test(f)).sort();
          for (const f of old.slice(0, Math.max(0, old.length - SHOT_KEEP))) fs.unlinkSync(path.join(o.shotDir, f));
        } catch { /* klasor yazilamadiysa da goruntu Nerv'e gider */ }
        return buf;
      }
      q -= 15;
    }
  }
  const pageInfo = () => evaluate(TEXT_JS);
  async function consent() {
    // Cerez/izin sayfasi: gizlilige en uygun secenek (reddet)
    const host = await evaluate('location.hostname').catch(() => '');
    if (!/^consent\.|^www\.google\.[a-z.]+$|^www\.youtube\.com$|^www\.bing\.com$/.test(host)) return;
    const cands = await evaluate(CANDIDATES_JS).catch(() => []);
    const rej = cands.find((c) => /t[üu]m[üu]n[üu]\s+reddet|reject\s+all|hepsini\s+reddet/i.test(c.text));
    if (rej) { await clickIndex(rej.i); await waitLoad(8000); await sleep(800); }
  }
  async function clickIndex(i) {
    const box = await evaluate(`(() => { const e = document.querySelector('[data-nerv-i="${Number(i)}"]'); if (!e) return null; e.removeAttribute('target'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!box) throw new Error('Tıklanacak öğe sayfada kalmadı.');
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  // Arama sonucu bir baglantiysa dogrudan adrese gidilir (siteler sonucu yeni sekmede acmaya calisir); digerlerine gercek tiklama
  async function openTarget(t) {
    if (t.main && /^https?:/i.test(t.href)) return go(t.href);
    const loaded = waitLoad(6000);
    await clickIndex(t.i);
    await Promise.race([loaded, sleep(2500)]);
    await sleep(700);
  }
  const isVideo = (u) => { try { const x = new URL(u); return (/(^|\.)youtube\.com$/.test(x.hostname) || allowHosts.includes(x.hostname)) && x.pathname === '/watch'; } catch { return false; } };

  async function op(a) {
    const kind = a.op;
    if (kind === 'kapat') { close(); return { ok: true, say: 'Tarayıcıyı kapattım.' }; }
    if (kind === 'sina') return selfTest();
    await launch();
    let say = '';
    let wantShot = true;
    if (kind === 'git') {
      let url = String(a.url || '');
      if (!/^[a-z]+:/i.test(url)) url = `https://${url}`;
      await go(url);
      await consent();
      const p = await pageInfo();
      say = `Sunucuda açtım: ${p.title.slice(0, 80) || new URL(p.url).hostname}.`;
    } else if (kind === 'ara') {
      const q = String(a.q || '').slice(0, 200);
      if (!q) throw new Error('Ne arayayım?');
      if (a.site === 'youtube') {
        await go(`${SEARCH.youtube}${encodeURIComponent(q)}`);
        await consent();
        if (a.open !== false) {
          const ok = await waitFor(`!!document.querySelector('a#video-title[href*="/watch"], a#video-title-link[href*="/watch"]')`);
          const href = ok ? await evaluate(`(document.querySelector('a#video-title[href*="/watch"], a#video-title-link[href*="/watch"]') || {}).href || ''`) : '';
          if (href) { await go(href); await sleep(1500); }
          const p = await pageInfo();
          say = href ? `YouTube'da açtım: ${p.title.replace(/\s*-\s*YouTube$/, '').slice(0, 80)}.` : `YouTube'da "${q}" araması açıldı ama video bulamadım; ekranı gönderiyorum.`;
        } else say = `YouTube'da "${q}" araması açıldı.`;
      } else {
        // Google sunucu adreslerinden gelen aramaya cogunlukla dogrulama (captcha) sorar; once Bing, olmazsa DuckDuckGo
        await go(`${SEARCH.web}${encodeURIComponent(q)}`);
        await consent();
        let p = await pageInfo();
        if (!(await waitFor(`!!document.querySelector('li.b_algo h2 a')`, 6000))) {
          await go(`${SEARCH.yedek}${encodeURIComponent(q)}`);
          await waitFor(`!!document.querySelector('a.result__a')`, 5000);
          p = await pageInfo();
        }
        if (a.open) {
          const cands = await evaluate(CANDIDATES_JS);
          const t = pickTarget(cands, { n: 1 });
          if (t) await openTarget(t);
          p = await pageInfo();
          say = t ? `İlk sonucu açtım: ${p.title.slice(0, 80)}.` : `"${q}" için sonuçlar açıldı.`;
        } else say = `"${q}" için arama sonuçları açıldı.`;
      }
    } else if (kind === 'tikla') {
      const cands = await evaluate(CANDIDATES_JS);
      const t = pickTarget(cands, { text: a.text, n: a.n });
      if (!t) throw new Error(a.n ? `Sayfada ${a.n}. sonucu bulamadım.` : `Sayfada "${String(a.text).slice(0, 60)}" yazan bir bağlantı ya da düğme bulamadım.`);
      const risk = riskyTarget(t);
      if (risk) return { ok: false, refused: true, say: `"${t.text.slice(0, 60)}" ${risk} gibi görünüyor; güvenlik için sunucudaki tarayıcıda buna tıklamıyorum.`, ...(await pageInfo()) };
      const before = await evaluate('location.href');
      await openTarget(t);
      const p = await pageInfo();
      say = p.url !== before ? `"${t.text.slice(0, 60)}" bağlantısını açtım: ${p.title.slice(0, 80)}.` : `"${t.text.slice(0, 60)}" öğesine tıkladım.`;
    } else if (kind === 'kaydir') {
      const up = a.dir === 'yukari';
      await evaluate(`window.scrollBy(0, ${up ? '-' : ''}Math.round(innerHeight * 0.8))`);
      await sleep(500);
      say = up ? 'Yukarı kaydırdım.' : 'Aşağı kaydırdım.';
    } else if (kind === 'geri') {
      const h = await call('Page.getNavigationHistory');
      if (h.currentIndex <= 0 || h.entries[h.currentIndex - 1].url === 'about:blank') return { ok: false, say: 'Geri gidecek sayfa yok.' };
      const loaded = waitLoad(8000);
      await call('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id });
      await loaded;
      await sleep(600);
      const p = await pageInfo();
      say = `Geri döndüm: ${p.title.slice(0, 80)}.`;
    } else if (kind === 'oku') {
      const p = await pageInfo();
      wantShot = false;
      say = `Sayfa: ${p.title.slice(0, 80)}. ${p.text.slice(0, 240)}`;
    } else if (kind === 'ekran') {
      const p = await pageInfo();
      say = p.url === 'about:blank' ? 'Tarayıcıda açık sayfa yok.' : `Ekran görüntüsü: ${p.title.slice(0, 80)}.`;
    } else {
      throw new Error(`"${kind}" tarayıcıda bilinmiyor.`);
    }
    const p = await pageInfo();
    const video = isVideo(p.url);
    if (video) say += ' Ses sunucuda kalır, sana gelmez; izlemek için kartta "Telefonda aç"a dokun.';
    return { ok: true, say, title: p.title.slice(0, 200), url: p.url.slice(0, 500), text: p.text, video, shot: wantShot ? await shot() : null };
  }

  /** Oz sinama: her adim GECTI/KALDI. Oturum acma yok, zararsiz sayfalar. */
  async function selfTest({ netUrl = 'https://example.com/' } = {}) {
    const lines = [];
    const step = async (name, fn) => {
      try { const extra = await fn(); lines.push(`GEÇTİ  ${name}${extra ? `: ${extra}` : ''}`); return true; } catch (e) { lines.push(`KALDI  ${name}: ${e.message}`); return false; }
    };
    close();
    const found = await step('Tarayıcıyı bul', async () => { if (!o.exe) throw new Error('Edge/Chrome bulunamadı'); return `${o.exe.kind} ${o.exe.path}`; });
    let shotBuf = null;
    if (found && (await step('Ekransız aç', async () => { await launch(); return version; }))) {
      await step('Yerel deneme sayfası + ekran görüntüsü', async () => {
        await call('Page.navigate', { url: 'data:text/html;charset=utf-8,<title>Nerv sinama</title><h1>Nerv tarayici sinamasi</h1>' });
        await sleep(600);
        shotBuf = await shot();
        return `${Math.round(shotBuf.length / 1024)} KB`;
      });
      await step(`İnternet sayfası (${new URL(netUrl).hostname})`, async () => { await go(netUrl); return (await pageInfo()).title || 'başlıksız'; });
      await step('Yerel ağ engeli', async () => {
        try { await go('http://10.0.0.1/'); } catch (e) { if (e.refused) return 'engellendi'; throw e; }
        throw new Error('engellenmedi');
      });
    }
    const pid = child?.pid;
    const port = portMode ? lastPort : 0;
    close();
    await step('Kapat (öksüz süreç kalmasın)', async () => {
      await closing;
      await sleep(800);
      if (port) {
        const up = await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false);
        if (up) throw new Error(`tarayıcı hâlâ açık (kapı ${port})`);
        return 'kapandı';
      }
      if (!pid) return 'açık değildi';
      try { process.kill(pid, 0); } catch { return 'kapandı'; }
      throw new Error(`süreç ${pid} hâlâ çalışıyor`);
    });
    const failed = lines.filter((l) => l.startsWith('KALDI')).length;
    return { ok: !failed, say: failed ? `Tarayıcı sınaması: ${failed} adım kaldı. Ayrıntılar kartta.` : 'Tarayıcı sınaması geçti; sunucudaki ekransız tarayıcı çalışıyor.', title: 'Tarayıcı sınaması', url: '', text: lines.join('\n'), lines, version, shot: shotBuf };
  }

  return {
    /** Komutu sirayla calistirir; hata da sonuc olarak doner. */
    run(a) {
      const p = chain.then(async () => {
        clearTimeout(idleTimer);
        try { return await op(a); } catch (e) { return { ok: false, refused: !!e.refused, say: e.message }; } finally {
          if (child) idleTimer = setTimeout(() => { log({ olay: 'tarayici-bosta-kapandi' }); close(); }, idleMs);
        }
      });
      chain = p.catch(() => {});
      return p;
    },
    selfTest: (opts) => { const p = chain.then(() => selfTest(opts)); chain = p.catch(() => {}); return p; },
    close() { close(); return closing; },
    get open() { return !!child; },
    get pid() { return child?.pid || null; },
  };
}

/** Yardimcinin tarayicisi (ayarlarla). */
export function helperBrowser(cfg = {}, extra = {}) {
  return createBrowser({ exe: findBrowser({ cfg }), profileDir: path.join(HOME_DIR, 'tarayici'), shotDir: shotDirFor(), log, noSandbox: cfg.tarayiciSandboxsuz === true, ...extra });
}

/** Tarayici sonucunu Nerv'e gonderilecek bicime getirir (goruntu base64; sayfa metni kisaltilir). */
export function browserPayload(req, op, r) {
  return { req: String(req || '').slice(0, 20), op: String(op || '').slice(0, 10), ok: !!r.ok, refused: !!r.refused, say: String(r.say || '').slice(0, 400), title: String(r.title || '').slice(0, 200), url: String(r.url || '').slice(0, 500), text: String(r.text || '').slice(0, 1500), video: !!r.video, ...(r.shot ? { shot: r.shot.toString('base64') } : {}) };
}

/** Bu yardimci ekransiz mi calisiyor (oturum 0'daki zamanlanmis gorev)? Ayar bunu ezer. */
/**
 * Bu surecin Windows oturum kimligi (0 = servis oturumu, masaustu yok). Bilinemezse null.
 * SESSIONNAME ortam degiskenine guvenilmez: zamanlanmis gorevde, ayni kullanici baska oturumda acikken
 * kullanici profilinden gelebilir. tasklist yonetici yetkisi istemez.
 */
let sessionCache;
export function windowsSessionId({ platform = process.platform, pid = process.pid, run = (cmd, args) => spawnSync(cmd, args, { windowsHide: true, timeout: 8000, encoding: 'utf8' }).stdout } = {}) {
  if (platform !== 'win32') return null;
  if (pid === process.pid && /^\d+$/.test(process.env.NERV_PC_OTURUM_DENEME || '')) return Number(process.env.NERV_PC_OTURUM_DENEME); // yalnizca testler
  if (sessionCache !== undefined && pid === process.pid) return sessionCache;
  let id = null;
  try {
    const line = String(run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']) || '').split(/\r?\n/).find((l) => l.includes(`"${pid}"`));
    const cols = line ? line.match(/"([^"]*)"/g).map((c) => c.slice(1, -1)) : [];
    if (cols.length >= 4 && /^\d+$/.test(cols[3])) id = Number(cols[3]);
  } catch { id = null; }
  if (pid === process.pid) sessionCache = id;
  return id;
}

export function browserMode(cfg = {}, env = process.env, platform = process.platform, session = platform === 'win32' && env === process.env ? windowsSessionId() : null) {
  if (cfg.tarayiciModu === 'ekransiz' || cfg.tarayiciModu === 'gorunur') return cfg.tarayiciModu;
  if (platform !== 'win32') return 'gorunur';
  if (session === 0) return 'ekransiz';
  if (Number.isInteger(session) && session > 0) return 'gorunur';
  return env.NERV_PC_SERVIS === '1' || !env.SESSIONNAME ? 'ekransiz' : 'gorunur';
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
  if (cmd === 'tarayici-sina') {
    // Elle sinama. Not: zamanlanmis gorev (oturum 0, nerv kullanicisi) baska sonuc verebilir; orada denemek icin Nerv'e "tarayıcıyı sına" de.
    const cfg = readConfig() || {};
    const b = helperBrowser(cfg);
    const r = await b.selfTest();
    console.log(`Tarayıcı sınaması (${browserMode(cfg)} kip, ${process.env.USERNAME || os.userInfo().username}):`);
    for (const l of r.lines) console.log(`  ${l}`);
    console.log(r.ok ? 'SONUÇ: GEÇTİ' : 'SONUÇ: KALDI');
    await b.close();
    process.exitCode = r.ok ? 0 : 1;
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
  if (cmd === 'yedek-baslat') {
    // Guncellemeden sonra: dis dongu (zamanlanmis gorev) yardimciyi 10-30 sn icinde baslatmadiysa bu surec devam eder
    await new Promise((r) => setTimeout(r, YEDEK_BEKLE_MS));
    const free = await acquireLock(HOME_DIR, { waitMs: 0 });
    if (!free) { log({ olay: 'yedek-gerekmedi', mesaj: 'Yardımcıyı görevin kendi döngüsü başlattı.' }); return; }
    await releaseLock(free);
    log({ olay: 'yedek-baslatti' });
    return main([]);
  }
  const dry = cmd === '--kuru';
  const cfg = readConfig();
  if (!cfg?.server || !cfg?.key) throw new Error('Önce eşleştir: node nerv-pc.mjs eslestir <nerv adresi> <cihaz anahtarı>');
  helperLock = await acquireLock(HOME_DIR, { waitMs: 8000 });
  if (!helperLock && windowsSessionId() === 0 && process.env.NERV_PC_BEKLEME !== '0') {
    // Sunucu gorevi (oturum 0): dis dongu her cikista yeniden baslatir; 10 sn'de bir "zaten calisiyor" diye
    // donmesin diye bu kopya yedekte bekler. Calisan kapaninca kendisi devralmaz (eski kodla yuklu olabilir):
    // cikar ve dongu guncel dosyalarla yenisini baslatir.
    log({ olay: 'yedekte-bekliyor', mesaj: 'Bu klasörde başka bir yardımcı çalışıyor; o kapanınca yeniden başlatılacak.' });
    for (;;) {
      await new Promise((r) => setTimeout(r, 5000));
      const free = await acquireLock(HOME_DIR, { waitMs: 0 });
      if (free) { await releaseLock(free); log({ olay: 'yedek-cikiyor' }); process.exitCode = SERVIS_RESTART_CODE; return; }
    }
  }
  if (!helperLock) {
    log({ olay: 'zaten-calisiyor', mesaj: 'Bu klasörde başka bir yardımcı zaten çalışıyor; bu kopya kapandı.' });
    console.log('Yardımcı bu bilgisayarda (bu klasörde) zaten çalışıyor; ikinci kopya açılmadı.');
    process.exitCode = ALREADY_RUNNING_CODE;
    return;
  }
  try { fs.unlinkSync(STOP); } catch { /* yoksa sorun yok */ }
  process.title = 'Nerv PC Yardimcisi';
  // Ctrl+C / pencere kapatma: 'exit' olayi calissin (tarayici kapanir)
  for (const sig of ['SIGINT', 'SIGBREAK', 'SIGHUP', 'SIGTERM']) process.once(sig, () => process.exit(130));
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
  // Ekransiz tarayici (sunucu): yalnizca ilk komutta acilir, bosta kapanir
  const browserExe = findBrowser({ cfg });
  const browser = helperBrowser(cfg);
  if (browserMode(cfg) === 'ekransiz') killByProfile(path.join(HOME_DIR, 'tarayici')).catch(() => {}); // cokmeden kalan tarayici
  let browserChain = Promise.resolve();
  // Kopru bilgisi Nerv'e bildirilir (klasor ayarli mi); soru icerigi degil
  await call(cfg, '/api/pc/hello', { bridge: { version: HELPER_VERSION, platform: process.platform, ...(win ? { gitBash: !!gb } : {}), dir: cfg.bridgeDir ? path.basename(cfg.bridgeDir) : null, ready: !!(cfg.bridgeDir && fs.existsSync(cfg.bridgeDir)), work: cfg.workMode === true, beyin: !!beyinDir, dev: !!(cfg.devDir && fs.existsSync(path.join(cfg.devDir, '.git'))), workDirs: (cfg.workDirs || []).map((d) => path.basename(d)), browser: { mode: browserMode(cfg), found: browserExe ? browserExe.kind : null, session: windowsSessionId() } } }).catch(() => {});
  // Eski surumden gelindiyse cekirdek disindaki dosyalar (ikinci liste) burada tamamlanir
  if (!dry) {
    try {
      const r = await applyUpdate({ server: cfg.server, dir: HOME_DIR, log, onlyExtra: true, expectVersion: HELPER_VERSION });
      if (r.changed.length) log({ olay: 'tamamlandi', degisen: r.changed });
    } catch (e) { log({ olay: 'tamamlanamadi', neden: e.message }); }
  }
  let dev;
  try {
    const { createDev } = await import('./gelistir.mjs');
    dev = createDev({ cfg, log, bridge, send: (b) => call(cfg, '/api/pc/dev', b) });
  } catch (e) {
    log({ olay: 'gelistirme-yok', neden: e.message });
    const off = async () => { throw new Error('Geliştirme modülü eksik; yardımcıyı güncelle.'); };
    dev = { develop: off, publish: off, rollback: off, cancel: off, busy: () => false, ready: () => false };
  }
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
        if (c.action?.do === 'tarayici') {
          const a = c.action;
          if (dry) { log({ olay: 'tarayici', op: a.op, kuru: true }); continue; }
          // Beklenmez (sayfa yuklemesi suruyor olabilir), ama sirayla: "asagi in" onceki sayfanin uzerinde calissin
          browserChain = browserChain.then(async () => {
            const r = a.op === 'sina' ? await browser.selfTest() : await browser.run(a);
            if (a.op === 'sina') r.text = `Kip: ${browserMode(cfg)}, kullanıcı: ${os.userInfo().username}, oturum: ${windowsSessionId() ?? 'bilinmiyor'}${windowsSessionId() === 0 ? ' (servis, masaüstü yok)' : ''}\n${r.text}`;
            log({ olay: 'tarayici', op: a.op, ok: r.ok, adres: r.url ? String(r.url).slice(0, 120) : undefined, mesaj: r.ok ? undefined : r.say });
            await call(cfg, '/api/pc/browser', browserPayload(a.req || c.id, a.op, r), 30_000).catch((e) => log({ olay: 'tarayici-gonderilemedi', hata: e.message }));
          }).catch(() => {});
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
