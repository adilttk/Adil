// Nerv'i konusarak gelistirme: yardimci tarafi.
// "Nerv, kendini gelistir: ..." -> Nerv reposunun (cfg.devDir) ayri bir dalinda Claude Code is modunda calisir;
// sonra YARDIMCI testleri ve build'i kendisi calistirir, degisikligi o dalda commit'ler ve sonucu Nerv'e bildirir.
// Yayin (wrangler deploy + git push) ve geri alma (wrangler rollback + git revert) yalnizca Nerv'deki onaydan
// sonra gelen komutla, burada sabit komutlarla yapilir. Claude'un kendisi yayinlayamaz, push edemez.
//
// Bilinen risk: testler ve build, Claude'un yazdigi kodu bu kullanicinin yetkisiyle calistirir.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const BRANCH_RE = /^nerv\/gelistir-[a-z0-9]{4,24}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{40}$/;
const TAIL = 4000;

export const DEV_SUFFIX = [
  '',
  '---',
  'Nerv geliştirme işi: Nerv\'in kendi reposundasın (çalışma klasörü). İsteneni yap.',
  'Sonra testleri çalıştır (npm test; e2e testi varsa onu da) ve build al (npm run build). Hata varsa düzelt.',
  'Sonucu iki cümleyle özetle: ne değişti, testler geçti mi.',
  'YAPMA: yayınlama (wrangler deploy/rollback/secret), git push, git commit, dal değiştirme. Bunları Nerv yapar.',
  '.env, .dev.vars ve kimlik bilgisi dosyalarını okuma.',
].join('\n');

/** Gercek komut calistirici: kabuk yok, cikti birlesik, sure siniri. */
export function realExec(cmd, args, { cwd, timeoutMs = 10 * 60_000, env } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: env || process.env, windowsHide: true, shell: false, windowsVerbatimArguments: cmd === 'cmd.exe' });
    } catch (e) { resolve({ code: -1, out: e.message }); return; }
    const add = (d) => { out = (out + d).slice(-200_000); };
    child.stdout?.on('data', add);
    child.stderr?.on('data', add);
    const timer = setTimeout(() => { add('\n[zaman aşımı]'); child.kill(); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: `${out}${e.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out }); });
  });
}

/** npm/npx: Windows'ta .cmd dosyasi kabuksuz calismaz; komut metni sabit ya da dogrulanmistir. */
function npmCmd(line, platform) {
  return platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', `"${line}"`]] : ['sh', ['-c', line]];
}

/** "wrangler deployments list --json" ciktisindan su an yayindaki surum kimligi. */
export function currentVersion(jsonText) {
  let list;
  try { list = JSON.parse(String(jsonText).slice(String(jsonText).indexOf('['))); } catch { return null; }
  if (!Array.isArray(list) || !list.length) return null;
  const last = [...list].sort((a, b) => String(a.created_on).localeCompare(String(b.created_on))).at(-1);
  const v = [...(last.versions || [])].sort((a, b) => (b.percentage || 0) - (a.percentage || 0))[0];
  return v && UUID_RE.test(v.version_id) ? v.version_id : null;
}

export function createDev({ cfg, log = () => {}, exec = realExec, bridge, send, platform = process.platform, exists = fs.existsSync }) {
  let running = null; // { job, cancelled }
  const dir = () => cfg.devDir;
  const git = (...a) => exec('git', a, { cwd: dir(), timeoutMs: 120_000 });
  const npm = (line, timeoutMs) => { const [c, a] = npmCmd(line, platform); return exec(c, a, { cwd: dir(), timeoutMs }); };
  const tail = (s) => String(s || '').slice(-TAIL);
  const report = (body) => send(body).catch(() => null);

  async function ready() {
    if (!dir() || !exists(path.join(dir(), '.git'))) throw new Error('Nerv reposu bu makinede kurulu değil (gelistirme-kur.bat).');
  }
  async function clean() {
    const s = await git('status', '--porcelain');
    if (s.code !== 0) throw new Error(`git çalışmadı: ${tail(s.out).slice(-200)}`);
    return !s.out.trim();
  }
  async function baseBranch() {
    if (cfg.devBase) return cfg.devBase;
    const r = await git('rev-parse', '--abbrev-ref', 'HEAD');
    return r.out.trim();
  }
  async function ensureIdentity() {
    const r = await git('config', 'user.email');
    return r.out.trim() ? [] : ['-c', 'user.name=Nerv', '-c', 'user.email=nerv@localhost'];
  }
  /** Yarim kalan degisikligi dalda birakir (silmez) ve ana dala doner. */
  async function park(branch, base, msg) {
    const head = (await git('rev-parse', '--abbrev-ref', 'HEAD')).out.trim();
    if (head === branch && !(await clean())) {
      await git('add', '-A');
      await git(...(await ensureIdentity()), 'commit', '-m', msg);
    }
    await git('checkout', base);
  }

  return {
    busy: () => !!running,

    /** Gelistirme isi: dal, Claude, test, build, commit, sonuc. */
    async develop({ job, prompt, branch }) {
      if (running) return report({ job, done: true, ok: false, error: 'Bir geliştirme işi zaten sürüyor.' });
      if (bridge.busy?.()) return report({ job, done: true, ok: false, error: 'Claude başka bir soruyu cevaplıyor; biraz sonra tekrar dene.' });
      if (!BRANCH_RE.test(String(branch || ''))) return report({ job, done: true, ok: false, error: 'Dal adı geçersiz.' });
      running = { job, cancelled: false };
      let base = null;
      try {
        await ready();
        if (!(await clean())) throw new Error('Repoda kaydedilmemiş değişiklik var; önce onları kaydet ya da geri al.');
        base = await baseBranch();
        const has = (await git('rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).code === 0;
        const co = has ? await git('checkout', branch) : await git('checkout', '-b', branch, base);
        if (co.code !== 0) throw new Error(`Dal açılamadı: ${tail(co.out).slice(-200)}`);
        await report({ job, phase: 'claude', text: '' });
        let claude = { ok: false, error: 'Claude çalışmadı.', result: '' };
        await bridge.run({ id: job, mode: 'is', prompt: `${String(prompt).slice(0, 8000)}${DEV_SUFFIX}`, trust: 'dikkatli', rules: [] }, async (part) => {
          if (part.done) claude = { ok: !!part.ok, error: part.error || null, result: part.result || '' };
          const r = await report({ job, phase: 'claude', text: part.text || '', ...(part.audit ? { audit: part.audit } : {}) });
          if (r?.cancel) running.cancelled = true;
          return r?.cancel ? { cancel: true } : {};
        }, { devDir: dir() });
        if (running.cancelled) {
          await park(branch, base, 'Nerv: iptal edilen değişiklik (yarım)');
          return report({ job, done: true, ok: false, cancelled: true, branch, base });
        }
        await report({ job, phase: 'test', text: '' });
        const tests = await npm('npm test', 15 * 60_000);
        await report({ job, phase: 'build', text: '' });
        const build = await npm('npm run build', 10 * 60_000);
        await git('add', '-A');
        const staged = (await git('diff', '--cached', '--name-only')).out.trim();
        if (staged) {
          const c = await git(...(await ensureIdentity()), 'commit', '-m', `Nerv geliştirme: ${String(prompt).replace(/\s+/g, ' ').slice(0, 72)}`);
          if (c.code !== 0) throw new Error(`commit olmadı: ${tail(c.out).slice(-200)}`);
        }
        const commit = (await git('rev-parse', 'HEAD')).out.trim();
        const files = (await git('diff', '--name-only', `${base}...${branch}`)).out.split(/\r?\n/).filter(Boolean).slice(0, 300);
        const stat = tail((await git('diff', '--stat', `${base}...${branch}`)).out);
        const diff = (await git('diff', `${base}...${branch}`)).out.slice(0, 150_000);
        await git('checkout', base);
        log({ olay: 'gelistir-bitti', job, commit, dosya: files.length, test: tests.code === 0, build: build.code === 0 });
        return report({ job, done: true, ok: claude.ok, error: claude.error, branch, base, commit, files, stat, diff, summary: tail(claude.result).slice(-1500), tests: { ok: tests.code === 0, tail: tail(tests.out) }, build: { ok: build.code === 0, tail: tail(build.out) } });
      } catch (e) {
        log({ olay: 'gelistir-hata', job, hata: e.message });
        if (base) await park(branch, base, 'Nerv: hata sonrası yarım değişiklik').catch(() => {});
        return report({ job, done: true, ok: false, error: e.message, branch, base });
      } finally {
        running = null;
      }
    },

    /** Yayin: dal ana dala ileri sarilir, build, wrangler deploy, git push. Onceki surum kaydedilir. */
    async publish({ job, commit, branch, base }) {
      const fail = (error) => report({ job, phase: 'yayin', done: true, ok: false, error });
      if (running) return fail('Geliştirme işi sürerken yayınlanmaz.');
      if (!BRANCH_RE.test(String(branch)) || !SHA_RE.test(String(commit)) || !base) return fail('Yayın bilgisi bozuk.');
      try {
        await ready();
        if (!(await clean())) return fail('Repoda kaydedilmemiş değişiklik var.');
        if ((await git('rev-parse', `refs/heads/${branch}`)).out.trim() !== commit) return fail('Dal, onaylanan commit\'te değil; yeniden test edilmeli.');
        const prevVersion = currentVersion((await npm('npx wrangler deployments list --json', 120_000)).out);
        if (!prevVersion) return fail('Şu anki yayın sürümü okunamadı (wrangler girişi yapılmış mı?). Yayınlanmadı.');
        await git('checkout', base);
        const baseBefore = (await git('rev-parse', 'HEAD')).out.trim();
        const m = await git('merge', '--ff-only', branch);
        if (m.code !== 0) return fail(`Ana dal ileri sarılamadı: ${tail(m.out).slice(-200)}`);
        const undo = async () => { await git('reset', '--keep', baseBefore); };
        const build = await npm('npm run build', 10 * 60_000);
        if (build.code !== 0) { await undo(); return fail(`Build olmadı: ${tail(build.out).slice(-300)}`); }
        const dep = await npm('npx wrangler deploy', 10 * 60_000);
        if (dep.code !== 0) { await undo(); return fail(`wrangler deploy olmadı: ${tail(dep.out).slice(-300)}`); }
        const newVersion = currentVersion((await npm('npx wrangler deployments list --json', 120_000)).out);
        const push = await git('push', 'origin', base);
        log({ olay: 'yayin', job, prevVersion, newVersion, push: push.code === 0 });
        return report({ job, phase: 'yayin', done: true, ok: true, prevVersion, newVersion, baseBefore, commit, pushed: push.code === 0, pushError: push.code === 0 ? null : tail(push.out).slice(-300), deployTail: tail(dep.out).slice(-800) });
      } catch (e) {
        return fail(e.message);
      }
    },

    /** Geri alma: onceki surume wrangler rollback, git'te revert commit'i ve push. */
    async rollback({ job, prevVersion, baseBefore, commit, base }) {
      const fail = (error) => report({ job, phase: 'geri', done: true, ok: false, error });
      if (running) return fail('Geliştirme işi sürerken geri alınmaz.');
      if (!UUID_RE.test(String(prevVersion)) || !SHA_RE.test(String(baseBefore)) || !SHA_RE.test(String(commit)) || !base) return fail('Geri alma bilgisi bozuk.');
      try {
        await ready();
        const rb = await npm(`npx wrangler rollback ${prevVersion} --message "Nerv geri al" --yes`, 5 * 60_000);
        if (rb.code !== 0) return fail(`wrangler rollback olmadı: ${tail(rb.out).slice(-300)}`);
        let reverted = false;
        let pushed = false;
        if (await clean()) {
          await git('checkout', base);
          const rv = await git(...(await ensureIdentity()), 'revert', '--no-edit', `${baseBefore}..${commit}`);
          reverted = rv.code === 0;
          if (!reverted) await git('revert', '--abort');
          else pushed = (await git('push', 'origin', base)).code === 0;
        }
        log({ olay: 'geri-al', job, prevVersion, reverted, pushed });
        return report({ job, phase: 'geri', done: true, ok: true, prevVersion, reverted, pushed });
      } catch (e) {
        return fail(e.message);
      }
    },

    /** Yayinlanmamis degisikligi birakir: dal silinmez, ana dala donulur. */
    async cancel({ job, branch, base }) {
      if (running && running.job === job) {
        running.cancelled = true;
        bridge.cancel(job);
        return; // develop() kendisi park eder ve bildirir
      }
      try {
        await ready();
        if (BRANCH_RE.test(String(branch)) && base) await park(branch, base, 'Nerv: iptal edilen değişiklik (yarım)');
        return report({ job, phase: 'iptal', done: true, ok: true });
      } catch (e) {
        return report({ job, phase: 'iptal', done: true, ok: false, error: e.message });
      }
    },
  };
}
