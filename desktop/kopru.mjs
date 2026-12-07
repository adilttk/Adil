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

export const BRIDGE_TIMEOUT_MS = 180_000;
export const MAX_PROMPT = 20_000;
const SAFE_TOOLS = ['Read', 'Grep', 'Glob'];
const BLOCKED_TOOLS = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'Task', 'mcp__*'];
/** Cocuk surece aktarilmayan degiskenler: bunlar varsa claude abonelik yerine API ile ucretlendirir. */
const STRIP_ENV = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)$/i;

/** claude -p arguman dizisi (saf; testlerde kullanilir). */
export function claudeArgs({ prompt, resume = null, memory = '', web = false, maxTurns = 15 } = {}) {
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
  if (resume) {
    if (!/^[A-Za-z0-9][\w-]{7,79}$/.test(resume)) throw new Error('Oturum kimliği bozuk.');
    args.push('--resume', resume);
  }
  const sys = ['Bu soru Adil\'in sesli asistanı Nerv üzerinden geliyor. Türkçe cevap ver.',
    'İlk cümlen sesli okunacak: tek başına anlamlı, kısa bir özet olsun. Ayrıntıyı sonra yaz.',
    'Yalnızca okuyabilirsin; dosya değiştirme ya da komut çalıştırma isteme.',
    memory ? `\nNerv hafıza özeti (Adil hakkında):\n${String(memory).slice(0, 8000)}` : ''].join('\n');
  if (!resume) args.push('--append-system-prompt', sys);
  return args;
}

export function childEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !STRIP_ENV.test(k)));
}

/** claude programini bulur. Kabuk kullanmadan calistirilabilecek bicimde doner: {cmd, pre}. */
export function findClaude(cfg = {}, { env = process.env, exists = fs.existsSync } = {}) {
  if (cfg.claudePath) {
    if (!exists(cfg.claudePath)) throw new Error(`config.json'daki claudePath bulunamadı: ${cfg.claudePath}`);
    return /\.m?js$/i.test(cfg.claudePath) ? { cmd: process.execPath, pre: [cfg.claudePath] } : { cmd: cfg.claudePath, pre: [] };
  }
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const home = env.USERPROFILE || env.HOME || '';
  if (home) dirs.push(path.join(home, '.local', 'bin'));
  for (const d of dirs) {
    for (const n of ['claude.exe', 'claude']) {
      const p = path.join(d, n);
      if (exists(p) && (n.endsWith('.exe') || process.platform !== 'win32')) return { cmd: p, pre: [] };
    }
  }
  // npm ile kurulduysa claude.cmd kabuk ister; onun yerine paketin kendi betigi node ile calistirilir
  const npmRoots = [env.APPDATA && path.join(env.APPDATA, 'npm', 'node_modules'), ...dirs.map((d) => path.join(d, 'node_modules'))].filter(Boolean);
  for (const r of npmRoots) {
    const p = path.join(r, '@anthropic-ai', 'claude-code', 'cli.js');
    if (exists(p)) return { cmd: process.execPath, pre: [p] };
  }
  throw new Error('Claude Code bu bilgisayarda bulunamadı. KOPRU-KURULUM.md\'deki kurulum adımına bak.');
}

/** stream-json satirlarini okuyup metin parcalarina cevirir (saf; testlerde kullanilir). */
export function streamParser() {
  let buf = '';
  let partial = false;
  const out = { session: null, text: '', result: null, error: null, cost: null, denials: 0 };
  function line(l) {
    let e;
    try { e = JSON.parse(l); } catch { return ''; }
    if (e.session_id) out.session = e.session_id;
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
  };
}

/**
 * Tek bir kopru istegini calistirir. Ayni anda yalnizca bir tane.
 * send(parca) her ~400 ms'de ve bitiste cagrilir; {cancel:true} donerse surec oldurulur.
 */
export function createBridge({ cfg, log, spawnFn = spawn, now = Date.now, timeoutMs = BRIDGE_TIMEOUT_MS }) {
  let current = null;
  function kill(child) {
    if (!child || child.exitCode !== null) return;
    if (process.platform === 'win32' && child.pid && spawnFn === spawn) {
      spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    } else child.kill();
  }
  return {
    busy: () => !!current,
    cancel(id) {
      if (current && (!id || current.id === id)) { current.cancelled = true; kill(current.child); return true; }
      return false;
    },
    async run(action, send) {
      const id = String(action.id || '');
      if (current) { await send({ id, done: true, ok: false, error: 'Claude hâlâ önceki soruyu cevaplıyor.' }); return; }
      const dir = cfg.bridgeDir;
      const t0 = now();
      const job = { id, cancelled: false, child: null };
      current = job;
      const parser = streamParser();
      let pending = '';
      let seq = 0;
      let stderr = '';
      let timer = null;
      let flushTimer = null;
      let chain = Promise.resolve();
      let lastSent = 0;
      // Parcalar sirayla gider (biri bitmeden digeri yola cikmaz); bos parca yalnizca 2 sn'de bir (yasiyorum sinyali)
      const flush = (final = null) => {
        chain = chain.then(async () => {
          if (!final && !pending && now() - lastSent < 2000) return;
          const text = pending;
          pending = '';
          lastSent = now();
          const r = await send({ id, seq: seq++, text, session: parser.out.session, ...(final || {}) }).catch(() => null);
          if (r?.cancel && !final) { job.cancelled = true; kill(job.child); }
        });
        return chain;
      };
      try {
        if (!dir || !fs.existsSync(dir)) throw new Error('Köprü klasörü ayarlı değil ya da yok. kur.bat ile seç.');
        const exe = findClaude(cfg);
        const args = [...exe.pre, ...claudeArgs({ prompt: action.prompt, resume: action.resume, memory: action.memory, web: !!cfg.bridgeWeb })];
        log({ olay: 'kopru-basladi', id, yeni: !action.resume, soru: String(action.prompt || '').slice(0, 300) });
        const child = spawnFn(exe.cmd, args, { cwd: dir, env: childEnv(), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
        job.child = child;
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (d) => { pending += parser.push(d); });
        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
        flushTimer = setInterval(() => { flush(); }, 400);
        timer = setTimeout(() => { job.timedOut = true; kill(child); }, timeoutMs);
        const code = await new Promise((resolve, reject) => {
          child.on('error', reject);
          child.on('close', resolve);
        });
        pending += parser.end();
        clearInterval(flushTimer);
        const o = parser.out;
        let error = null;
        if (job.cancelled) error = 'durduruldu';
        else if (job.timedOut) error = `zaman aşımı (${Math.round(timeoutMs / 1000)} sn)`;
        else if (o.error) error = o.error;
        else if (code !== 0 && !o.text) error = (stderr.trim().split('\n').pop() || `çıkış kodu ${code}`).slice(0, 300);
        await flush({ done: true, ok: !error, error, cost: o.cost, denials: o.denials });
        log({ olay: 'kopru-bitti', id, ok: !error, hata: error, sure: now() - t0, uzunluk: o.text.length, oturum: o.session, maliyetTahmini: o.cost, reddedilenArac: o.denials });
      } catch (e) {
        clearInterval(flushTimer);
        await flush({ done: true, ok: false, error: e.message });
        log({ olay: 'kopru-hata', id, hata: e.message });
      } finally {
        clearTimeout(timer);
        clearInterval(flushTimer);
        current = null;
      }
    },
  };
}
