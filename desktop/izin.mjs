// Is modu izin siniflandirmasi. KURALLA yapilir, modele birakilmaz; emin olunamayan her sey "her seferinde sor"dur.
//
//   oto    : kendiliginden izinli (okuma/arama, web arama, calisma klasorunde dosya olusturma/duzenleme)
//   sor    : Adil'e sorulur; "bunu hep yap" denirse bu makinede hatirlanir (komut calistirma, paket kurma, klasor disina yazma)
//   hepsor : her seferinde sorulur, hatirlanmaz (silme, ustune yazma, sistem/kayit defteri/servis/guvenlik duvari/kullanici,
//            odeme, gonderme, disari yukleme, git push/yayin, kimlik bilgisi; taninmayan her sey)
//   yasak  : hic yapilmaz (guvenlik yazilimini kapatma, Nerv'in/yardimcinin kendi dosyalari ve izin ayarlari, Claude ayarlari)
import fs from 'node:fs';
import path from 'node:path';

export const TIERS = ['oto', 'sor', 'hepsor', 'yasak'];
const rank = (t) => TIERS.indexOf(t);
const worst = (a, b) => (rank(a.tier) >= rank(b.tier) ? a : b);

const norm = (p) => path.resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();
const inside = (p, dir) => { const a = norm(p); const d = norm(dir); return a === d || a.startsWith(`${d}${path.sep}`) || a.startsWith(`${d}/`); };

/** Hic dokunulmayacak yollar: yardimcinin klasoru, Claude'un ayar/giris dosyalari, SSH anahtarlari, proje izin dosyalari. */
export function forbiddenPath(p, ctx) {
  const n = norm(p).replace(/\//g, '\\');
  if (ctx.helperDir && inside(p, ctx.helperDir)) return 'Nerv yardımcısının kendi dosyaları';
  if (/\\\.claude(\\|$)/.test(n) || /\\\.mcp\.json$/.test(n) || /\\claude_desktop_config\.json$/.test(n)) return 'Claude izin/ayar dosyaları';
  if (/\\\.ssh(\\|$)/.test(n) || /\\\.aws(\\|$)/.test(n) || /\\\.azure(\\|$)/.test(n) || /\\\.gnupg(\\|$)/.test(n) || /\\\.git-credentials$/.test(n) || /\\\.npmrc$/.test(n)) return 'kimlik bilgisi dosyaları';
  // Sirlar: ortam dosyalari, wrangler girisi, GitHub CLI belirteci (gelistirme isinde de okunamaz)
  if (/\\\.env(\.[\w.-]+)?$/.test(n) || /\\\.dev\.vars(\.[\w.-]+)?$/.test(n) || /\\\.wrangler\\config(\\|$)/.test(n) || /\\\.config\\\.wrangler(\\|$)/.test(n) || /\\xdg\.config\\\.wrangler(\\|$)/.test(n) || /\\(github cli|gh)\\hosts\.yml$/.test(n)) return 'gizli bilgi dosyaları (.env, .dev.vars, wrangler/GitHub girişi)';
  if (/\\nervpc(\\|$)/.test(n) || /\\nerv-pc\.(mjs|log)$/.test(n) || /\\kopru\.mjs$/.test(n) || /\\izin(-mcp)?\.mjs$/.test(n)) return 'Nerv yardımcısının kendi dosyaları';
  // Gelistirme isinde .git ici (hook, uzak adres) yasak: yayinda yardimcinin calistirdigi git'i degistiremesin
  if (ctx.dev && /\\\.git(\\|$)/.test(n)) return 'git iç dosyaları (hook, uzak adres)';
  if (/\\windows\\system32\\(config|drivers\\etc)/.test(n)) return 'sistem dosyaları';
  return null;
}

// ---- Komutlar --------------------------------------------------------------

/** Kesin yasak: guvenlik yazilimini kapatma, Nerv/Claude izinlerine dokunma, gizli calistirma kaliplari. */
const CMD_FORBIDDEN = [
  [/set-mppreference|add-mppreference|disablerealtimemonitoring|windefend|\bmpcmdrun\b|tamperprotection/i, 'güvenlik yazılımını değiştirme'],
  [/netsh\s+(adv)?firewall\s+.*\b(off|disable)\b|set-netfirewallprofile\b.*-enabled\s+(false|0)/i, 'güvenlik duvarını kapatma'],
  [/nervpc|nerv-pc|kopru\.mjs|izin(-mcp)?\.mjs|x-nerv-device/i, 'Nerv yardımcısının kendi dosyaları'],
  [/(^|[\s'"=\\/])\.(env|dev\.vars)(\.[\w.-]+)?($|[\s'";|&)])|[\\/]\.wrangler[\\/]config|[\\/]\.config[\\/]\.wrangler|hosts\.yml|wrangler(\.cmd)?\s+(secret|login|logout|whoami)\b|\bgh\s+auth\s+token/i, 'gizli bilgi dosyaları / giriş belirteçleri'],
  [/[\\/]\.claude[\\/]|\.claude\.json|\.credentials\.json|\.mcp\.json|claude\s+config|--dangerously|permission-mode|bypasspermissions/i, 'Claude izin ayarları'],
  [/\b(vssadmin|wbadmin)\b.*\bdelete\b|\bbcdedit\b|\bcipher\s+\/w/i, 'yedek/önyükleme silme'],
];

/** Her seferinde sorulan (hatirlanmaz) komut kaliplari. */
const CMD_ALWAYS = [
  [/(^|[\s;&|(])(rm|rmdir|rd|del|erase|unlink|shred|remove-item|ri|clear-content|move-item|mv|move|ren|rename|rename-item)(\s|$)/i, 'silme / taşıma / yeniden adlandırma'],
  [/(^|[\s;&|(])(format|diskpart|chkdsk|mountvol|fsutil|bcdboot|reg|regedit|sc|net|netsh|icacls|takeown|cacls|attrib|schtasks|wmic|bitsadmin|shutdown|restart-computer|stop-computer|runas)(\.exe)?(\s|$)/i, 'disk / kayıt defteri / servis / ağ / kullanıcı işlemi'],
  // PowerShell: kaldirma/durdurma/disk/izin/uzaktan calistirma (Windows'ta Git Bash yoksa komutlar PowerShell aracıyla gelir)
  [/\b(remove|clear|uninstall|disable|stop|suspend|reset|unregister|dismount|revoke)-[a-z]+\b|\b(format-volume|clear-disk|initialize-disk|new-partition|resize-partition|set-partition|set-disk|set-acl|set-item|new-psdrive|invoke-command|enter-pssession|new-pssession|start-process|install-module|install-package|register-scheduledtask|enable-[a-z]+|set-mp[a-z]*|set-netadapter[a-z]*|rename-computer|add-computer|remove-computer)\b|\b(taskkill|kill|pskill)(\.exe)?\b/i, 'PowerShell: kaldırma / durdurma / disk / sistem işlemi'],
  [/new-localuser|remove-localuser|add-localgroupmember|set-localuser|stop-service|set-service|new-service|remove-service|set-executionpolicy|set-itemproperty\s+.*hk(lm|cu)|new-itemproperty|remove-itemproperty|hklm:|hkcu:|set-netfirewall|new-netfirewallrule/i, 'sistem ayarı / servis / kullanıcı işlemi'],
  [/\bgit\s+(push|reset\s+--hard|clean|rebase|filter-branch|branch\s+-d|checkout\s+--|restore)\b|\b(npm|pnpm|yarn)\s+publish\b|\bgh\s+(release|pr\s+(create|merge)|repo\s+(delete|create))\b|\bwrangler\s+(deploy|publish)\b|\bdocker\s+push\b|\bvercel\b|\bnetlify\s+deploy\b/i, 'yayınlama / git geri alınamaz işlemi'],
  [/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|;&]*(-x\s*(post|put|patch|delete)|--data|-d\s|-f\s|--form|-t\s|--upload|-method\s+(post|put|patch|delete)|-infile|-body)/i, 'dışarıya veri gönderme'],
  [/\b(scp|sftp|ftp|rsync|rclone|azcopy|gsutil|aws\s+s3|send-mailmessage|sendmail|mailx|blat)\b/i, 'dışarıya dosya yükleme / e-posta'],
  [/\b(gh\s+auth|npm\s+(login|adduser|token)|git\s+credential|cmdkey|vaultcmd|security\s+add|ssh-keygen|ssh-add|op\s+signin|az\s+login|aws\s+configure)\b|--password|--passwd|-p\s*['"]?[^\s'"-]{6,}/i, 'kimlik bilgisi işlemi'],
  [/\b(stripe|paypal|iyzico|checkout|purchase|payment|odeme|ödeme|satin|satın|siparis|sipariş)\b/i, 'ödeme / sipariş'],
  [/\b(invoke-expression|iex|-encodedcommand|-enc\s|frombase64string|start-process\s+.*-verb\s+runas|add-type|reflection\.assembly)\b|\beval\b|`|\$\(/i, 'gizli/dolaylı komut çalıştırma'],
  [/(^|[^>])>(?!>)\s*[^\s&|]|\bout-file\b|\bset-content\b|\bcopy-item\b.*-force|\bcopy\s+\/y|\bxcopy\b|\brobocopy\b.*\/(mir|purge)/i, 'üzerine yazarak dosya değiştirme'],
  [/\b(powershell|pwsh|cmd|bash|sh|wsl|python|node|ruby|perl)(\.exe)?\s+(-c|-command|\/c|\/k|-e|--eval)\b/i, 'iç içe komut çalıştırma'],
];

/** Taninan, "sor + hatirlanabilir" komutlar: calistirma, derleme, paket kurma, okuma. */
const CMD_KNOWN = /^(npm|npx|pnpm|yarn|node|deno|bun|tsc|python|python3|py|pip|pip3|uv|poetry|dotnet|cargo|go|java|javac|mvn|gradle|git|ls|dir|cat|type|head|tail|echo|pwd|cd|mkdir|md|find|findstr|grep|rg|where|which|wc|sort|tree|get-childitem|gci|get-content|gc|get-location|select-string|measure-object|test-path|new-item|ni|winget|choco|scoop|code|start|explorer|tar|unzip|expand-archive|compress-archive|ping|nslookup|ipconfig|hostname|whoami|systeminfo|tasklist|get-process|get-item|gi|get-command|gcm|get-date|resolve-path|select-object|where-object|sort-object|format-table|format-list|write-output|write-host|get-filehash|get-childitem|date|time|wrangler|gh|docker|make|cmake|jest|vitest|pytest|eslint|prettier)(\.exe|\.cmd)?$/i;
const INSTALL_RE = /\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\bpip3?\s+install\b|\b(winget|choco|scoop)\s+install\b|\bdotnet\s+add\b|\bcargo\s+(add|install)\b|\bgo\s+(get|install)\b/i;

/** Komutu parcalara boler (&&, ||, ;, |, yeni satir). Tirnak icindekileri bolmez. */
export function splitCommand(cmd) {
  const parts = [];
  let cur = '';
  let q = null;
  const s = String(cmd || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '\n' || c === ';' || c === '|' || c === '&') {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      while (s[i + 1] === '|' || s[i + 1] === '&') i++;
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Hatirlama anahtari: ilk kelime + (varsa) alt komut. Ornek: "npm install", "git status", "python". */
export function commandKey(part) {
  const words = String(part).replace(/^["']|["']$/g, '').split(/\s+/).filter(Boolean);
  const head = (words[0] || '').replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  const sub = words[1] && /^[a-z][\w:-]*$/i.test(words[1]) ? ` ${words[1].toLowerCase()}` : '';
  return `Bash(${head}${sub})`;
}

/** Betik dosyasi calistirma: icerigi gorulmedigi icin siniflandirilamaz, her seferinde sorulur. */
const SCRIPT_RE = /^(?:&\s*)?(?:["']?(?:\.{1,2}[\\/]|[a-z]:[\\/]|[\\/])?[^\s"']*\.(?:ps1|psm1|bat|cmd|sh|bash|vbs|vbe|js|mjs|cjs|py|pyw|rb|pl|exe|msi|com|scr|hta|wsf|lnk)["']?)(?:\s|$)|^(?:python3?|py|node|deno|bun|ruby|perl|bash|sh|zsh|pwsh|powershell|cmd|cscript|wscript|mshta|msiexec|rundll32|regsvr32)(?:\.exe)?\s+(?:-[\w-]+\s+)*["']?[^\s-][^\s"']*\.(?:ps1|psm1|bat|cmd|sh|js|mjs|cjs|py|pyw|rb|pl|vbs|vbe|wsf|hta|msi|dll)\b/i;

const inDirs = (p, dirs) => dirs.some((d) => inside(p, d));
/**
 * Acikca zararsiz, salt okunur tek komutlar: her guven duzeyinde sorulmadan calisir. Liste bilerek dardir.
 * Surum sorgusu (taninan program), dizin listeleme, bulunulan yer, git status/log/diff, calisma klasorundeki dosyayi okuma.
 */
export function safeReadonly(part, { workDirs = [] } = {}) {
  const p = String(part).trim();
  if (/[<>`$]|\.\.[\\/]|--output|\s-o\b/i.test(p)) return false;
  const words = p.split(/\s+/);
  const head = words[0].replace(/^.*[\\/]/, '').replace(/\.(exe|cmd)$/i, '').toLowerCase();
  if (words.length === 2 && /^(--version|-v|-V|version)$/.test(words[1]) && CMD_KNOWN.test(head)) return true;
  if (/^(ls|dir|gci|get-childitem|pwd|get-location)$/.test(head)) return words.slice(1).every((w) => /^-{0,2}[a-z]+$/i.test(w) || (dirs(workDirs) && inDirs(unq(w), workDirs)));
  if (head === 'git' && /^(status|log|diff)$/.test(words[1] || '')) return words.slice(2).every((w) => /^-{1,2}[a-z][\w-]*(=\d+)?$/i.test(w) || /^-\d+$/.test(w));
  if (/^(cat|type|get-content|gc)$/.test(head) && words.length === 2) return dirs(workDirs) && inDirs(path.isAbsolute(unq(words[1])) ? unq(words[1]) : path.join(workDirs[0], unq(words[1])), workDirs) && !forbiddenPath(path.join(workDirs[0], unq(words[1])), {});
  return false;
}
const unq = (w) => String(w).replace(/^["']|["']$/g, '');
const dirs = (d) => Array.isArray(d) && d.length > 0;

export function classifyCommand(cmd, ctx = {}) {
  const c = String(cmd || '').trim();
  if (!c) return { tier: 'hepsor', reason: 'boş komut' };
  if (c.length > 2000) return { tier: 'hepsor', reason: 'çok uzun komut' };
  for (const [re, why] of CMD_FORBIDDEN) if (re.test(c)) return { tier: 'yasak', reason: why };
  for (const [re, why] of CMD_ALWAYS) if (re.test(c)) return { tier: 'hepsor', reason: why };
  const parts = splitCommand(c);
  if (parts.length === 1 && safeReadonly(parts[0], ctx)) return { tier: 'oto', reason: 'zararsız salt okunur komut' };
  let out = null;
  for (const p of parts) {
    const head = p.split(/\s+/)[0].replace(/^["']|["']$/g, '').replace(/^.*[\\/]/, '');
    if (SCRIPT_RE.test(p)) { out = { tier: 'hepsor', reason: 'betik/program dosyası çalıştırma (içeriği görülmedi)' }; continue; }
    const r = CMD_KNOWN.test(head)
      ? { tier: 'sor', reason: INSTALL_RE.test(p) ? 'paket kurma' : 'komut çalıştırma', key: commandKey(p) }
      : { tier: 'hepsor', reason: `tanınmayan komut: ${head.slice(0, 40)}` };
    out = out ? worst(out, r) : r;
  }
  // Birden cok parcali komut tek anahtarla hatirlanmaz
  if (out?.tier === 'sor' && parts.length > 1) out = { ...out, key: null };
  return out || { tier: 'hepsor', reason: 'komut çözülemedi' };
}

// ---- Araclar ----------------------------------------------------------------

const DEV_FORBIDDEN = /\bwrangler(\.cmd)?\s+(deploy|publish|rollback|versions|deployments|secret|delete|d1|kv|r2)\b|\bgit\s+(push|commit|checkout|switch|reset|rebase|merge|branch|tag|remote|config|revert|stash|cherry-pick|worktree)\b|\bnpm\s+publish\b|(^|[\s'"=\\/])\.git([\\/]|\s|$)|hookspath/i;

/**
 * Bir arac cagrisini siniflandirir.
 * ctx: { workDirs: string[], helperDir, created: Set<string> (bu oturumda Claude'un olusturdugu dosyalar), exists(p) }
 * @returns {{tier:'oto'|'sor'|'hepsor'|'yasak', reason:string, key?:string|null, summary:string, detail:string}}
 */
export function classify(tool, input = {}, ctx = {}) {
  const exists = ctx.exists || fs.existsSync;
  const dirs = ctx.workDirs || [];
  const inWork = (p) => dirs.some((d) => inside(p, d));
  const abs = (p) => (path.isAbsolute(String(p || '')) ? String(p) : path.join(dirs[0] || '.', String(p || '')));
  const res = (tier, reason, summary, detail, key = null) => ({ tier, reason, summary, detail: String(detail || '').slice(0, 2000), key: tier === 'sor' ? key : null });

  switch (tool) {
    case 'Read': case 'Grep': case 'Glob': case 'LS': case 'NotebookRead': {
      const p = abs(input.file_path || input.path || input.notebook_path || dirs[0] || '.');
      const bad = forbiddenPath(p, ctx);
      if (bad) return res('yasak', bad, 'Okuma', p);
      if (ctx.beyinDir && inside(p, ctx.beyinDir)) return res('oto', 'Nerv-Beyin okuma', 'Okuma', p);
      if (inWork(p)) return res('oto', 'çalışma klasöründe okuma', 'Okuma', p);
      return res('sor', 'çalışma klasörü dışından okuma', 'Klasör dışından okuma', p, `Read(${path.dirname(norm(p))})`);
    }
    case 'WebSearch':
      return res('oto', 'web araması', 'Web araması', input.query);
    case 'WebFetch': {
      let u;
      try { u = new URL(String(input.url)); } catch { return res('hepsor', 'adres çözülemedi', 'Web sayfası okuma', input.url); }
      // Sorgu dizesi ya da uzun adres veri sizdirmak icin kullanilabilir
      if (u.search || u.href.length > 200 || u.protocol !== 'https:') return res('sor', 'parametreli adres', 'Web sayfası okuma', u.href, `WebFetch(${u.hostname})`);
      return res('oto', 'web sayfası okuma', 'Web sayfası okuma', u.href);
    }
    case 'TodoWrite':
      return res('oto', 'yapılacaklar listesi', 'Plan', '');
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': {
      const p = abs(input.file_path || input.notebook_path);
      const bad = forbiddenPath(p, ctx);
      if (bad) return res('yasak', bad, 'Dosya düzenleme', p);
      if (ctx.beyinDir && inside(p, ctx.beyinDir)) return res('yasak', 'Nerv-Beyin\'de var olan dosya değiştirilmez (yalnızca gorevler/ altına yeni görev)', 'Dosya düzenleme', p);
      if (inWork(p)) return res('oto', 'çalışma klasöründe düzenleme', 'Dosya düzenleme', p);
      return res('sor', 'çalışma klasörü dışına yazma', 'Klasör dışında dosya düzenleme', p, `Edit(${path.dirname(norm(p))})`);
    }
    case 'Write': {
      const p = abs(input.file_path);
      const bad = forbiddenPath(p, ctx);
      if (bad) return res('yasak', bad, 'Dosya yazma', p);
      if (ctx.beyinDir && inside(p, ctx.beyinDir)) {
        const ok = norm(path.dirname(p)) === norm(path.join(ctx.beyinDir, 'gorevler')) && /\.md$/i.test(p) && !exists(p);
        return ok ? res('oto', 'Nerv-Beyin: yeni görev dosyası', 'Yeni görev', p) : res('yasak', 'Nerv-Beyin\'de yalnızca gorevler/ altına yeni görev dosyası yazılır', 'Dosya yazma', p);
      }
      const mine = ctx.created?.has(norm(p));
      if (exists(p) && !mine) return res('hepsor', 'var olan dosyanın üzerine yazma', 'Dosyanın üzerine yazma', p);
      if (inWork(p)) return res('oto', 'çalışma klasöründe yeni dosya', 'Yeni dosya', p);
      return res('sor', 'çalışma klasörü dışına yazma', 'Klasör dışında yeni dosya', p, `Write(${path.dirname(norm(p))})`);
    }
    case 'Bash': case 'PowerShell': {
      // Gelistirme isinde yayin, geri alma, push, commit ve dal degistirme Nerv'in isidir: Claude yapamaz
      if (ctx.dev && DEV_FORBIDDEN.test(String(input.command || ''))) return res('yasak', 'geliştirme işinde yayın / push / commit / dal değiştirme yalnızca Nerv\'in onayıyla yapılır', 'Komut çalıştırma', input.command);
      const r = classifyCommand(input.command, { workDirs: dirs });
      return res(r.tier, r.reason, 'Komut çalıştırma', input.command, r.key);
    }
    default:
      return res(tool === 'Task' || String(tool).startsWith('mcp__') ? 'yasak' : 'hepsor', `tanınmayan araç: ${String(tool).slice(0, 60)}`, `Araç: ${tool}`, JSON.stringify(input).slice(0, 500));
  }
}

/** Hatirlanan kural yalnizca "sor" kademesine uygulanir; "hepsor" ve "yasak" asla. */
export function rememberedAllows(cls, rules = []) {
  return cls.tier === 'sor' && !!cls.key && rules.includes(cls.key);
}
