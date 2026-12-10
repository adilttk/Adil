// Claude koprusu: Nerv'den gelen soruyu bu bilgisayardaki Claude Code'a (claude -p) sorar,
// cevabi parca parca Nerv'e geri yollar.
//
// Guvenlik:
// - Yalnizca kurulumda secilen TEK klasorde calisir (cwd). Baska klasor eklenmez.
// - SALT OKUNUR: kullanilabilir araclar yalnizca Read, Grep, Glob (istenirse WebSearch).
//   Bash, Edit, Write, NotebookEdit ve tum MCP araclari kapali. Izin modu dontAsk: onaysiz her sey reddedilir.
// - Proje ayarlari ve .mcp.json yuklenmez (--setting-sources user, --strict-mcp-config).
// - Soru kabuga yazilmaz: arguman dizisiyle, kabuksuz calistirilir.
// - Abonelik girisi kullanilir: --bare YOK, API anahtari ortam degiskenleri cocuk surece aktarilmaz.
// - Ayni anda tek istek, zaman asimi, iptal; her istek yerel gunluge yazilir.
// Kaynak: https://code.claude.com/docs/en/headless ve /cli-reference (7 Aralik 2026'da okundu).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { classify, rememberedAllows } from './izin.mjs';

export const BRIDGE_TIMEOUT_MS = 180_000;
export const MAX_PROMPT = 20_000;
const SAFE_TOOLS = ['Read', 'Grep', 'Glob'];
const BLOCKED_TOOLS = ['Bash', 'PowerShell', 'Monitor', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'Task', 'mcp__*'];
/** Cocuk surece aktarilmayan degiskenler: bunlar varsa claude abonelik yerine API ile ucretlendirir. */
const STRIP_ENV = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY|NERV_.*)$/i;
export const WORK_TIMEOUT_MS = 20 * 60_000;
const WORK_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'WebSearch', 'WebFetch', 'TodoWrite'];
/**
 * Is modu araclari. Windows'ta Claude Code komutlari Git Bash varsa "Bash", yoksa "PowerShell" aracıyla calistirir
 * (https://code.claude.com/docs/en/setup). --tools listesinde PowerShell olmazsa Git Bash'siz sunucuda
 * modelin hic komut araci olmaz; bu yuzden Windows'ta ikisi de listelenir. Karari yine izin kapisi verir.
 */
export const workTools = (platform = process.platform) => (platform === 'win32' ? [...WORK_TOOLS, 'PowerShell'] : WORK_TOOLS);
export const SHELL_TOOLS = ['Bash', 'PowerShell'];
/** Is modu ek ayari: komut araclari her zaman sorulur (yerlesik salt okunur komut istisnasi da dahil). */
export const workSettings = (platform = process.platform) => ({ permissions: { ask: platform === 'win32' ? [...SHELL_TOOLS] : ['Bash'] } });
export const IZIN_TOOL = 'mcp__nervizin__onay';
const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Is modu argumanlari: yazma ve komut araclari acik, ama onay gerektiren her cagri
 * --permission-prompt-tool ile Nerv izin kapisina gider (izin-mcp.mjs -> yardimci -> kurallar / Adil).
 * Onceden izin verilen arac yok (--allowedTools bos); --dangerously-skip-permissions YOK.
 */
export function claudeWorkArgs({ prompt, resume = null, memory = '', workDirs = [], beyinDir = null, mcpConfig, maxTurns = 40, platform = process.platform } = {}) {
  const q = String(prompt || '').trim().slice(0, MAX_PROMPT);
  if (!q) throw new Error('Soru boş.');
  if (!mcpConfig) throw new Error('İzin kapısı ayarı eksik.');
  const args = [
    '-p', q,
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', workTools(platform).join(','),
    '--disallowedTools', 'Task,NotebookEdit',
    '--permission-mode', 'default',
    '--permission-prompt-tool', IZIN_TOOL,
    '--mcp-config', JSON.stringify(mcpConfig),
    '--strict-mcp-config',
    '--setting-sources', 'user',
    // Claude Code yerlesik "salt okunur" komutlari (ls, cat, git status...) hic sormadan calistirir; bu liste
    // ayarla kapatilamaz, yalnizca "ask" kurali sordurur (https://code.claude.com/docs/en/permissions).
    // Bu yuzden her komut araci cagrisi "ask" ile izin kapisina gelir; karari Nerv'in siniflandiricisi verir.
    '--settings', JSON.stringify(workSettings(platform)),
    '--max-turns', String(maxTurns),
  ];
  for (const d of workDirs.slice(1)) args.push('--add-dir', d);
  // Nerv-Beyin (Adil'in projelerinin ortak klasoru): okunur; yazma yalnizca gorevler altina yeni dosya (izin.mjs)
  if (beyinDir && !workDirs.includes(beyinDir)) args.push('--add-dir', beyinDir);
  if (resume) {
    if (!/^[A-Za-z0-9][\w-]{7,79}$/.test(resume)) throw new Error('Oturum kimliği bozuk.');
    args.push('--resume', resume);
  }
  const sys = ['Bu istek Adil\'in sesli asistanı Nerv üzerinden geliyor. Türkçe cevap ver.',
    'Sesli asistan üzerinden konuşuyorsun: cevabın ilk bir iki cümlesi (en çok ~30 kelime) sesli okunur; orada yalnızca sonucu söyle. Araç çıktısı, dosya yolu, kod ve liste ilk cümlelerde olmasın. Ayrıntıyı yalnızca istenirse ya da gerçekten gerekiyorsa sonra yaz; "ayrıntı panelde" gibi bir şey söyleme.',
    'Web sayfası ve YouTube açmayı Nerv kendi tarayıcısıyla yapar. Adil\'e asla bir betik ya da .bat çalıştırmasını, yardımcıyı başka oturumda ya da yönetici olarak başlatmasını, güvenlik, izin ya da görev ayarı değiştirmesini önerme; bir şeyi yapamıyorsan bunu tek cümleyle söyle.',
    'İş modundasın: çalışma klasörlerinde dosya oluşturup düzenleyebilirsin. Komut çalıştırma, klasör dışına yazma, silme, üzerine yazma, gönderme ve yayınlama Adil\'in onayına gider; reddedilirse başka yoldan aynı işi yapmaya çalışma, Adil\'e söyle.',
    beyinDir ? beyinNote(beyinDir, true) : '',
    memory ? `\nNerv hafıza özeti (Adil hakkında):\n${String(memory).slice(0, 8000)}` : ''].join('\n');
  if (!resume) args.push('--append-system-prompt', sys);
  return args;
}

/** Kullanicinin kendi Claude ayarlarinda izin kapisini atlatacak kural var mi? (varsa is modu calismaz) */
export function userSettingsProblem(home = process.env.USERPROFILE || process.env.HOME || '', read = (p) => fs.readFileSync(p, 'utf8')) {
  let s;
  try { s = JSON.parse(read(path.join(home, '.claude', 'settings.json'))); } catch { return null; }
  const allow = s?.permissions?.allow || [];
  const risky = allow.filter((r) => !/^(Read|Grep|Glob|WebSearch|TodoWrite)(\(|$)/.test(String(r)));
  if (risky.length) return `Claude ayarlarında önceden izinli kurallar var (${risky.slice(0, 3).join(', ')}). Bunlar Nerv onayını atlatır; ~/.claude/settings.json içindeki "permissions.allow" listesinden çıkar.`;
  if (s?.permissions?.defaultMode && s.permissions.defaultMode !== 'default') return `Claude ayarlarında varsayılan izin modu "${s.permissions.defaultMode}". İş modu için kaldır.`;
  if (s?.hooks && Object.keys(s.hooks).length) return 'Claude ayarlarında kancalar (hooks) var; iş modu bunlarla çalışmaz.';
  return null;
}

/** Is modu klasorleri: var olmali, kok / kullanici klasorunun tamami / AppData / yardimci klasoru olamaz. */
export function checkWorkDirs(dirs = [], { home = process.env.USERPROFILE || '', helperDir = '', exists = fs.existsSync } = {}) {
  if (!dirs.length) throw new Error('İş modu için çalışma klasörü seçilmemiş.');
  return dirs.map((d) => {
    const p = path.resolve(d);
    const low = p.toLowerCase();
    if (p === path.parse(p).root || (home && low === path.resolve(home).toLowerCase())) throw new Error(`Çalışma klasörü çok geniş: ${p}`);
    if (/\\appdata(\\|$)/i.test(p) || /\\windows(\\|$)/i.test(p) || /\\program files/i.test(p)) throw new Error(`Bu klasör çalışma klasörü olamaz: ${p}`);
    if (helperDir && (low.startsWith(path.resolve(helperDir).toLowerCase()) || path.resolve(helperDir).toLowerCase().startsWith(low))) throw new Error('Yardımcının kendi klasörü çalışma klasörü olamaz.');
    if (!exists(p)) throw new Error(`Klasör yok: ${p}`);
    return p;
  });
}

/** claude -p arguman dizisi (saf; testlerde kullanilir). */
/** Nerv-Beyin klasoru hakkinda sistem notu. */
export function beyinNote(dir, work) {
  return `Adil'in projelerinin ortak klasörü Nerv-Beyin: ${dir} (biçimi BENI-OKU.md anlatır; projeler/<ad>/durum.md her projenin durumu, gorevler/ iletilen görevler). Okuyabilirsin.${work ? ' Bu klasörde yalnızca gorevler/ altına YENİ görev dosyası oluşturabilirsin; raporları değiştirme, hiçbir şey silme.' : ''}`;
}

export function claudeArgs({ prompt, resume = null, memory = '', web = false, maxTurns = 15, beyinDir = null } = {}) {
  const q = String(prompt || '').trim().slice(0, MAX_PROMPT);
  if (!q) throw new Error('Soru boş.');
  const tools = web ? [...SAFE_TOOLS, 'WebSearch'] : SAFE_TOOLS;
  const args = [
    '-p', q,
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', tools.join(','),
    '--allowedTools', tools.join(','),
    '--disallowedTools', (web ? BLOCKED_TOOLS : [...BLOCKED_TOOLS, 'WebSearch']).join(','),
    '--permission-mode', 'dontAsk',
    '--setting-sources', 'user',
    '--strict-mcp-config',
    '--max-turns', String(maxTurns),
  ];
  if (beyinDir) args.push('--add-dir', beyinDir);
  if (resume) {
    if (!/^[A-Za-z0-9][\w-]{7,79}$/.test(resume)) throw new Error('Oturum kimliği bozuk.');
    args.push('--resume', resume);
  }
  const sys = ['Bu soru Adil\'in sesli asistanı Nerv üzerinden geliyor. Türkçe cevap ver.',
    'Sesli asistan üzerinden konuşuyorsun: cevabın ilk bir iki cümlesi (en çok ~30 kelime) sesli okunur; orada yalnızca sonucu söyle. Araç çıktısı, dosya yolu, kod ve liste ilk cümlelerde olmasın. Ayrıntıyı yalnızca istenirse ya da gerçekten gerekiyorsa sonra yaz; "ayrıntı panelde" gibi bir şey söyleme.',
    'Web sayfası ve YouTube açmayı Nerv kendi tarayıcısıyla yapar. Adil\'e asla bir betik ya da .bat çalıştırmasını, yardımcıyı başka oturumda ya da yönetici olarak başlatmasını, güvenlik, izin ya da görev ayarı değiştirmesini önerme; bir şeyi yapamıyorsan bunu tek cümleyle söyle.',
    'Yalnızca okuyabilirsin; dosya değiştirme ya da komut çalıştırma isteme.',
    beyinDir ? beyinNote(beyinDir, false) : '',
    memory ? `\nNerv hafıza özeti (Adil hakkında):\n${String(memory).slice(0, 8000)}` : ''].join('\n');
  if (!resume) args.push('--append-system-prompt', sys);
  return args;
}

export function childEnv(env = process.env, { work = false, platform = process.platform } = {}) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !STRIP_ENV.test(k)));
  // Is modunda Windows'ta PowerShell araci acik olsun (Git Bash varken de); salt okunur modda --tools zaten disarida birakir
  if (work && platform === 'win32') out.CLAUDE_CODE_USE_POWERSHELL_TOOL = '1';
  return out;
}

/** Windows'ta Git Bash var mi (Claude Code'un Bash araci icin). Yoksa komutlar PowerShell aracıyla calisir. */
export function gitBashPath({ env = process.env, exists = fs.existsSync, platform = process.platform } = {}) {
  if (platform !== 'win32') return 'yok-gerekmez';
  const c = [env.CLAUDE_CODE_GIT_BASH_PATH, env.ProgramFiles && path.join(env.ProgramFiles, 'Git', 'bin', 'bash.exe'), env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe'), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')].filter(Boolean);
  return c.find((p) => exists(p)) || null;
}

/** Claude'un o calismada gordugu araclara bakar; is modunda komut araci yoksa acik uyari. */
export function toolsWarning(tools, work) {
  if (!Array.isArray(tools)) return null;
  if (work && !tools.some((t) => SHELL_TOOLS.includes(t))) return "Claude'un komut aracı yok (ne Bash ne PowerShell). Yardımcıyı güncelle; sorun sürerse sunucuya Git for Windows kur (KOPRU-KURULUM.md).";
  if (!work && tools.some((t) => SHELL_TOOLS.includes(t) || t === 'Edit' || t === 'Write')) return 'Salt okunur modda yazma/komut aracı görünüyor; köprüyü durdur ve bildir.';
  return null;
}

// npm paketi (2.1.x) "bin/claude.exe" olarak 500 baytlik bir yer tutucuyla gelir; kurulum sonrasi betik
// (install.cjs) onun uzerine platform paketindeki (@anthropic-ai/claude-code-win32-x64/claude.exe) gercek
// programi kopyalar. Betik calismadiysa yer tutucu kalir: o durumda platform paketindeki program kullanilir.
// Duzen npm kayit defterindeki 2.1.337 paket listesinden okundu (2026-12-10).
const CLAUDE_PKG = path.join('@anthropic-ai', 'claude-code');
const MIN_NATIVE_BYTES = 1_000_000;
const fileSize = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };

/** Gorev Zamanlayici gibi PATH'in eksik oldugu baglamlarda da bakilacak klasorler (sirali, tekrarsiz). */
export function claudeSearchDirs(env = process.env) {
  const home = env.USERPROFILE || env.HOME || '';
  const appData = env.APPDATA || (home && path.join(home, 'AppData', 'Roaming'));
  const localAppData = env.LOCALAPPDATA || (home && path.join(home, 'AppData', 'Local'));
  const dirs = [
    ...String(env.PATH || env.Path || '').split(path.delimiter),
    home && path.join(home, '.local', 'bin'), // Claude Code'un kendi kurulum programi
    appData && path.join(appData, 'npm'), // npm install -g
    localAppData && path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
  ];
  return [...new Set(dirs.filter(Boolean))];
}

/** claude programini bulur. Kabuk kullanmadan calistirilabilecek bicimde doner: {cmd, pre}. */
export function findClaude(cfg = {}, { env = process.env, exists = fs.existsSync, size = fileSize, platform = process.platform } = {}) {
  if (cfg.claudePath) {
    if (!exists(cfg.claudePath)) throw new Error(`config.json'daki claudePath bulunamadı: ${cfg.claudePath}`);
    return /\.c?m?js$/i.test(cfg.claudePath) ? { cmd: process.execPath, pre: [cfg.claudePath] } : { cmd: cfg.claudePath, pre: [] };
  }
  const win = platform === 'win32';
  const dirs = claudeSearchDirs(env);
  const isNative = (p) => exists(p) && size(p) >= MIN_NATIVE_BYTES;
  // 1) Dogrudan program (kendi kurulum programi ya da PATH)
  for (const d of dirs) {
    const exe = path.join(d, 'claude.exe');
    if (exists(exe) && isNative(exe)) return { cmd: exe, pre: [] };
    if (!win && exists(path.join(d, 'claude'))) return { cmd: path.join(d, 'claude'), pre: [] };
  }
  // 2) npm kurulumu: claude.cmd kabuk ister (istem metni cmd'den gecmesin); onun yerine paketin icindeki program
  const roots = [];
  for (const d of dirs) {
    roots.push(path.join(d, 'node_modules')); // %APPDATA%\npm\node_modules (claude.cmd ile ayni yer)
    if (path.basename(d).toLowerCase() === 'bin') roots.push(path.join(path.dirname(d), 'lib', 'node_modules'));
  }
  const arch = String(env.PROCESSOR_ARCHITECTURE || '').toUpperCase() === 'ARM64' ? 'arm64' : 'x64';
  const platPkg = path.join('@anthropic-ai', `claude-code-${win ? 'win32' : platform}-${arch}`);
  const binName = win ? 'claude.exe' : 'claude';
  for (const r of roots) {
    const pkg = path.join(r, CLAUDE_PKG);
    for (const p of [path.join(pkg, 'bin', binName), path.join(r, platPkg, binName), path.join(pkg, 'node_modules', platPkg, binName)]) {
      if (isNative(p)) return { cmd: p, pre: [] };
    }
    for (const js of ['cli.js', 'cli-wrapper.cjs']) {
      const p = path.join(pkg, js); // eski surumler cli.js; yeni surumde yedek baslatici
      if (exists(p)) return { cmd: process.execPath, pre: [p] };
    }
  }
  const shown = claudeSearchDirs({ ...env, PATH: '', Path: '' }).join(', ') || '(kullanıcı klasörü bilinmiyor)';
  throw new Error(`Claude Code bu bilgisayarda bulunamadı. Bakılan yerler: PATH, ${shown}. `
    + 'Claude başka bir kullanıcıya kurulduysa ya da yeri farklıysa, yardımcının config.json dosyasına '
    + '"claudePath" ekle (ör. claude.exe\'nin tam yolu). Ayrıntı: KOPRU-KURULUM.md.');
}

// --- Oturum surdurme --------------------------------------------------------------
// Claude oturumu, olusturuldugu makinenin, Windows kullanicisinin ve calisma klasorunun profilinde durur.
// Yardimci baska kullaniciya/klasore tasininca eski kimlikle --resume calismaz. Bu yuzden kimlik, bu ucunun
// kisa ozetiyle ("nerede") birlikte saklanir; uymazsa kullanilmaz.
export const FRESH_NOTICE = 'Önceki konuşmayı bulamadım, yeni konu açtım.';
export function sessionWhere({ cwd = '', host = os.hostname(), user = null } = {}) {
  let u = user;
  if (u == null) { try { u = os.userInfo().username; } catch { u = process.env.USERNAME || process.env.USER || ''; } }
  return createHash('sha256').update(`${String(host).toLowerCase()}\n${String(u).toLowerCase()}\n${path.resolve(cwd || '.').toLowerCase()}`).digest('hex').slice(0, 16);
}
/**
 * --resume ile baslayan calisma "oturum yok" turunden bittiyse ve HICBIR SEY yapilmadiysa (cikti yok, arac yok,
 * onay istenmedi, iptal/zaman asimi degil) yeni oturumla bir kez denemek guvenlidir. Yarim kalan is asla tekrarlanmaz.
 */
export function resumeFailed({ out = {}, code = 0, stderr = '', cancelled = false, timedOut = false, gateUsed = false } = {}) {
  if (cancelled || timedOut || gateUsed) return false;
  if (out.text || out.toolUses || out.denials || (out.audit || []).some((e) => e.olay === 'arac')) return false;
  if (!out.error && code === 0) return false;
  return /no conversation found|session[^\n]*(not found|does not exist|bulunamad)|error_during_execution|--resume/i.test(`${out.error || ''}\n${stderr || ''}`);
}

/** stream-json satirlarini okuyup metin parcalarina cevirir (saf; testlerde kullanilir). */
export function streamParser() {
  let buf = '';
  let partial = false;
  const out = { session: null, text: '', result: null, error: null, cost: null, denials: 0, audit: [], tools: null, toolUses: 0 };
  function line(l) {
    let e;
    try { e = JSON.parse(l); } catch { return ''; }
    if (e.session_id) out.session = e.session_id;
    // Ilk "system/init" olayi o calismada modele sunulan araclari soyler
    if (e.type === 'system' && e.subtype === 'init' && Array.isArray(e.tools) && !out.tools) {
      out.tools = e.tools.map((t) => String(t).slice(0, 60)).filter((t) => !t.startsWith('mcp__') || t === IZIN_TOOL).slice(0, 60);
      out.audit.push({ olay: 'araclar', detail: out.tools.join(', ').slice(0, 300) });
      return '';
    }
    // Arac cagrilari ve sonuclari gunluge (is modunda her cagri kayda gecer)
    if (e.type === 'assistant' || e.type === 'user') {
      for (const b of e.message?.content || []) {
        if (b?.type === 'tool_use') out.toolUses += 1;
        if (b?.type === 'tool_use') out.audit.push({ olay: 'arac', tool: String(b.name).slice(0, 60), detail: JSON.stringify(b.input || {}).slice(0, 300) });
        if (b?.type === 'tool_result') out.audit.push({ olay: 'sonuc', ok: !b.is_error, detail: (typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '')).slice(0, 200) });
      }
    }
    if (e.type === 'stream_event') {
      const ev = e.event || {};
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && !e.parent_tool_use_id) {
        partial = true;
        out.text += ev.delta.text;
        return ev.delta.text;
      }
      return '';
    }
    if (e.type === 'assistant' && !partial && !e.parent_tool_use_id) {
      // Parca parca akis yoksa tamamlanmis bloklar kullanilir
      const t = (e.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (t) { const add = (out.text ? '\n' : '') + t; out.text += add; return add; }
      return '';
    }
    if (e.type === 'result') {
      out.cost = typeof e.total_cost_usd === 'number' ? e.total_cost_usd : null;
      out.denials = Array.isArray(e.permission_denials) ? e.permission_denials.length : 0;
      if (e.is_error || (e.subtype && e.subtype !== 'success')) out.error = String(e.result || e.subtype || 'Claude hata verdi.').slice(0, 300);
      else out.result = typeof e.result === 'string' ? e.result : out.text;
      if (!out.text && out.result) { out.text = out.result; return out.result; }
    }
    return '';
  }
  return {
    out,
    push(chunk) {
      buf += chunk;
      let add = '';
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (l) add += line(l);
      }
      return add;
    },
    end() { const l = buf.trim(); buf = ''; return l ? line(l) : ''; },
    takeAudit() { return out.audit.splice(0); },
  };
}

/**
 * Tek bir kopru istegini calistirir. Ayni anda yalnizca bir tane.
 * send(parca) her ~400 ms'de ve bitiste cagrilir; {cancel:true} donerse surec oldurulur.
 * approvals: { request(body), status(id) } — is modunda Adil'in onayini Nerv uzerinden ister (yalnizca okur, karar veremez).
 */
export function createBridge({ cfg, log, spawnFn = spawn, now = Date.now, timeoutMs = BRIDGE_TIMEOUT_MS, approvals = null, helperDir = '', approvalPollMs = 1000, approvalMaxMs = 5 * 60_000, settingsCheck = userSettingsProblem, dirCheck = checkWorkDirs, retryBaseMs = 2000, finalRetries = 6 }) {
  let current = null;
  function kill(child) {
    if (!child || child.exitCode !== null) return;
    if (process.platform === 'win32' && child.pid && spawnFn === spawn) {
      spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    } else child.kill();
  }

  /** Is modu izin kapisi: 127.0.0.1'de, bu calismaya ozel belirtecle. */
  function startGate(job, ctx, rules, audit, trust = 'dikkatli') {
    const token = randomBytes(24).toString('hex');
    const decideOne = async (tool, input) => {
      const c = classify(tool, input, ctx);
      const base = { tool, kademe: c.tier, neden: c.reason, detail: c.detail.slice(0, 300) };
      if (c.tier === 'yasak') { audit({ ...base, karar: 'ret', via: 'kural' }); return { allow: false, message: `Yasak: ${c.reason}. Bu işlem Nerv üzerinden yapılamaz.` }; }
      if (c.tier === 'oto') {
        if (tool === 'Write' && !(ctx.exists || fs.existsSync)(c.detail)) ctx.created.add(path.resolve(c.detail).replace(/[\\/]+$/, '').toLowerCase());
        audit({ ...base, karar: 'izin', via: 'otomatik' });
        return { allow: true };
      }
      // "Rahat" guven duzeyi: yalnizca "sor" kademesi sorulmadan gecer; "her seferinde sor" ve yasak aynen kalir
      if (c.tier === 'sor' && trust === 'rahat') { audit({ ...base, karar: 'izin', via: 'rahat güven düzeyi' }); return { allow: true }; }
      if (rememberedAllows(c, rules)) { audit({ ...base, karar: 'izin', via: `hatırlanan kural ${c.key}` }); return { allow: true }; }
      if (!approvals) { audit({ ...base, karar: 'ret', via: 'onay yolu yok' }); return { allow: false, message: 'Onay alınamadı.' }; }
      // Adil'e sor: istek Nerv'e gider, karar yalnizca Nerv sayfasindan (ya da dogrulanmis sesten) gelir
      const reqId = randomBytes(6).toString('hex');
      const r = await approvals.request({ job: job.id, id: reqId, tier: c.tier, tool, reason: c.reason, summary: c.summary, detail: c.detail, key: c.key || null }).catch(() => null);
      if (!r?.ok) { audit({ ...base, karar: 'ret', via: 'Nerv\'e ulaşılamadı' }); return { allow: false, message: 'Nerv\'e ulaşılamadı; onaysız işlem yapılmaz.' }; }
      log({ olay: 'onay-istendi', id: job.id, istek: reqId, kademe: c.tier, tool, detay: c.detail.slice(0, 300) });
      const t0 = now();
      for (;;) {
        if (job.cancelled) { audit({ ...base, karar: 'ret', via: 'durduruldu' }); return { allow: false, message: 'İş durduruldu.' }; }
        if (now() - t0 > approvalMaxMs) { audit({ ...base, karar: 'ret', via: 'zaman aşımı' }); return { allow: false, message: 'Adil zamanında onay vermedi; işlem yapılmadı.' }; }
        await new Promise((res) => setTimeout(res, approvalPollMs));
        const s = await approvals.status(reqId).catch(() => null);
        if (!s || s.status === 'pending') continue;
        const ok = s.status === 'allow';
        if (ok && s.remember && c.tier === 'sor' && c.key && !rules.includes(c.key)) rules.push(c.key);
        audit({ ...base, karar: ok ? 'izin' : 'ret', via: s.via || 'Adil' });
        log({ olay: 'onay-sonucu', id: job.id, istek: reqId, karar: s.status, via: s.via });
        return ok ? { allow: true } : { allow: false, message: s.status === 'expired' ? 'Onay süresi doldu.' : 'Adil izin vermedi.' };
      }
    };
    const server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/izin' || req.headers['x-izin'] !== token) { res.writeHead(403); return res.end(); }
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (d) => { body += d; if (body.length > 200_000) req.destroy(); });
      req.on('end', async () => {
        let q = {};
        try { q = JSON.parse(body); } catch { /* bos */ }
        // Ayni anda tek karar: istekler sirayla sorulur
        job.gateUsed = true;
        job.gateChain = (job.gateChain || Promise.resolve()).then(() => decideOne(String(q.tool || ''), q.input || {}));
        const d = await job.gateChain.catch(() => ({ allow: false, message: 'İzin kapısı hatası.' }));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(d));
      });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, token })));
  }

  return {
    busy: () => !!current,
    cancel(id) {
      if (current && (!id || current.id === id)) { current.cancelled = true; kill(current.child); return true; }
      return false;
    },
    /** local: yardimcinin kendi verdigi ayarlar (sunucudan gelmez). devDir: gelistirme isi, calisma klasoru Nerv reposu. */
    async run(action, send, local = {}) {
      const id = String(action.id || '');
      if (current) { await send({ id, done: true, ok: false, error: 'Claude hâlâ önceki soruyu cevaplıyor.' }); return; }
      const t0 = now();
      const job = { id, cancelled: false, child: null };
      current = job;
      let parser = streamParser();
      let where = null;
      let sessionReset = false;
      const auditBuf = [];
      const audit = (e) => { const x = { t: new Date(now()).toISOString(), ...e }; auditBuf.push(x); log({ olay: 'izin', id, ...e }); };
      let pending = '';
      let seq = 0;
      let stderr = '';
      let timer = null;
      let flushTimer = null;
      let chain = Promise.resolve();
      let lastSent = 0;
      let gate = null;
      let toolsSent = false;
      const work = action.mode === 'is';
      // Parcalar sirayla gider (biri bitmeden digeri yola cikmaz); bos parca yalnizca 2 sn'de bir (yasiyorum sinyali)
      // Gonderilemeyen parca kaybolmaz: AYNI sira numarasiyla (sunucu tekrari yok sayar) artan beklemeyle yeniden gider.
      let unsent = null;
      let retryAt = 0;
      let failures = 0;
      const trySend = async (payload) => {
        try {
          const r = await send(payload);
          failures = 0;
          retryAt = 0;
          return r || {};
        } catch (e) {
          failures += 1;
          retryAt = now() + Math.min(retryBaseMs * 2 ** (failures - 1), 60_000);
          log({ olay: 'kopru-gonderilemedi', id, sira: payload.seq, son: !!payload.done, deneme: failures, hata: String(e?.message || e).slice(0, 120) });
          return null;
        }
      };
      const flush = (final = null) => {
        chain = chain.then(async () => {
          if (unsent) {
            if (!final && now() < retryAt) return;
            const r = await trySend(unsent);
            if (!r) return;
            const wasFinal = !!unsent.done;
            unsent = null;
            if (wasFinal) return;
            if (r.cancel && !final) { job.cancelled = true; kill(job.child); }
          }
          const events = [...auditBuf.splice(0), ...parser.takeAudit()];
          if (!final && !pending && !events.length && now() - lastSent < 2000) return;
          const text = pending;
          pending = '';
          lastSent = now();
          const tools = parser.out.tools && !toolsSent ? parser.out.tools : null;
          if (tools) {
            toolsSent = true;
            const warn = toolsWarning(tools, work);
            log({ olay: 'claude-araclari', id, araclar: tools.join(','), ...(warn ? { uyari: warn } : {}) });
          }
          const reset = sessionReset; sessionReset = false;
          const payload = { id, seq: seq++, text, session: parser.out.session, ...(where ? { where } : {}), ...(reset ? { sessionReset: true } : {}), ...(events.length ? { audit: events } : {}), ...(tools ? { tools, toolsWarning: toolsWarning(tools, work) } : {}), ...(final || {}) };
          const r = await trySend(payload);
          if (!r) { unsent = payload; return; }
          if (r.cancel && !final) { job.cancelled = true; kill(job.child); }
        });
        return chain;
      };
      /** Son parca (sonuc) teslim edilene kadar artan beklemeyle dener; olmazsa gunluge yazar. */
      const deliverFinal = async (final) => {
        await flush(final);
        for (let i = 0; unsent && i < finalRetries; i++) {
          await new Promise((r) => setTimeout(r, Math.max(0, retryAt - now())));
          await flush(final);
        }
        if (unsent) log({ olay: 'kopru-sonuc-gonderilemedi', id, hata: 'Sonuç Nerv\'e ulaştırılamadı (sunucu cevap vermedi).' });
      };
      try {
        let makeArgs;
        let cwd;
        let limit = timeoutMs;
        if (work) {
          // Is modu iki anahtar ister: Nerv Ayarlar'da (sunucu) ve bu makinede (config.json, yerel onay)
          // Gelistirme isinde yerel onay, repo klasoru kurulurken (EVET) verilmistir
          if (cfg.workMode !== true && !local.devDir) throw new Error('İş modu bu makinede yerelde açılmamış (node nerv-pc.mjs is-modu ac). Salt okunur çalışmak için Nerv Ayarlar\'dan iş modunu kapat.');
          const dirs = dirCheck(local.devDir ? [local.devDir] : (cfg.workDirs || []), { helperDir });
          const problem = settingsCheck();
          if (problem) throw new Error(problem);
          gate = await startGate(job, { workDirs: dirs, helperDir, beyinDir: cfg.beyinDir || null, dev: !!local.devDir, created: new Set() }, [...(action.rules || [])].filter((k) => /^(Bash|Read|Edit|Write|WebFetch)\(/.test(k)), audit, action.trust === 'rahat' ? 'rahat' : 'dikkatli');
          const mcpConfig = { mcpServers: { nervizin: { command: process.execPath, args: [path.join(HERE, 'izin-mcp.mjs')], env: { NERV_IZIN_PORT: String(gate.port), NERV_IZIN_TOKEN: gate.token } } } };
          makeArgs = (resume) => claudeWorkArgs({ prompt: action.prompt, resume, memory: action.memory, workDirs: dirs, beyinDir: cfg.beyinDir || null, mcpConfig });
          cwd = dirs[0];
          limit = cfg.workTimeoutMin ? cfg.workTimeoutMin * 60_000 : WORK_TIMEOUT_MS;
        } else {
          cwd = cfg.bridgeDir;
          if (!cwd || !fs.existsSync(cwd)) throw new Error('Köprü klasörü ayarlı değil ya da yok. kur.bat ile seç.');
          makeArgs = (resume) => claudeArgs({ prompt: action.prompt, resume, memory: action.memory, web: !!cfg.bridgeWeb, beyinDir: cfg.beyinDir || null });
        }
        const exe = findClaude(cfg);
        where = sessionWhere({ cwd });
        let resume = action.resume || null;
        // Kimlik baska makine/kullanici/klasorde olusmussa hic denenmez
        if (resume && action.resumeWhere && action.resumeWhere !== where) {
          log({ olay: 'kopru-oturum-sifirlandi', id, neden: 'makine, kullanıcı ya da klasör değişti' });
          resume = null;
          sessionReset = true;
          pending += `${FRESH_NOTICE}\n\n`;
        }
        let code;
        for (let attempt = 0; ; attempt++) {
          const args = [...exe.pre, ...makeArgs(resume)];
          log({ olay: 'kopru-basladi', id, mod: work ? 'iş' : 'salt okunur', yeni: !resume, ...(attempt ? { yenidenDeneme: true } : {}), soru: String(action.prompt || '').slice(0, 80) });
          stderr = '';
          job.gateUsed = false;
          const child = spawnFn(exe.cmd, args, { cwd, env: childEnv(process.env, { work }), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
          job.child = child;
          child.stdout.setEncoding('utf8');
          child.stderr.setEncoding('utf8');
          child.stdout.on('data', (d) => { pending += parser.push(d); });
          child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
          flushTimer = setInterval(() => { flush(); }, 400);
          timer = setTimeout(() => { job.timedOut = true; kill(child); }, limit);
          code = await new Promise((resolve, reject) => {
            child.on('error', reject);
            child.on('close', resolve);
          });
          pending += parser.end();
          clearInterval(flushTimer);
          clearTimeout(timer);
          // Eski oturum bulunamadi ve hicbir sey yapilmadi: yeni oturumla YALNIZ BIR KEZ
          if (attempt === 0 && resume && resumeFailed({ out: parser.out, code, stderr, cancelled: job.cancelled, timedOut: job.timedOut, gateUsed: job.gateUsed })) {
            log({ olay: 'kopru-oturum-yok', id, hata: String(parser.out.error || stderr.trim().split('\n').pop() || code).slice(0, 120) });
            resume = null;
            sessionReset = true;
            parser = streamParser();
            pending += `${FRESH_NOTICE}\n\n`;
            continue;
          }
          break;
        }
        const o = parser.out;
        let error = null;
        if (job.cancelled) error = 'durduruldu';
        else if (job.timedOut) error = `zaman aşımı (${Math.round(limit / 1000)} sn)`;
        else if (o.error) error = o.error;
        else if (code !== 0 && !o.text) error = (stderr.trim().split('\n').pop() || `çıkış kodu ${code}`).slice(0, 300);
        await deliverFinal({ done: true, ok: !error, error, cost: o.cost, denials: o.denials, ...(typeof o.result === "string" && o.result ? { result: o.result.slice(0, 8000) } : {}) });
        log({ olay: 'kopru-bitti', id, ok: !error, hata: error, sure: now() - t0, uzunluk: o.text.length, oturum: o.session, maliyetTahmini: o.cost, reddedilenArac: o.denials });
      } catch (e) {
        clearInterval(flushTimer);
        await deliverFinal({ done: true, ok: false, error: e.message });
        log({ olay: 'kopru-hata', id, hata: e.message });
      } finally {
        clearTimeout(timer);
        clearInterval(flushTimer);
        gate?.server.close();
        current = null;
      }
    },
  };
}
