// Nerv'i konusarak gelistirme: sunucu (onkosullar, onay, guvenlik dosyalari) ve yardimci (sahte git/npm/wrangler, sahte Claude).
// Gercek git, wrangler ya da Claude calistirilmaz; tum veriler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { devIntent, devTurn, devPart, getDev, requestPublish, securityChanges, takeDevAnnouncements } from '../brain/gelistir.mjs';
import { takeQueue } from '../brain/devices.mjs';
import { createDev, currentVersion, BRANCH_RE, DEV_SUFFIX } from '../desktop/gelistir.mjs';
import { classify, forbiddenPath } from '../desktop/izin.mjs';

const PASS = 'deneme-sifre-7';
const SHA1 = 'a'.repeat(40);
const SHA0 = 'b'.repeat(40);
const V_OLD = '11111111-2222-3333-4444-555555555555';
const V_NEW = '66666666-7777-8888-9999-000000000000';

function makeStore({ workMode = true, dev = true, online = true } = {}) {
  const data = new Map();
  const salt = 'ef'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  data.set('pcs', [{ id: 'pc1', name: 'Sunucu', hash: 'x', createdAt: 1, seenAt: online ? Date.now() : 1, bridge: { dev }, workMode }]);
  data.set('pc:active', 'pc1');
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const api = (store, p, body) => handle(new Request(`https://nerv.test${p}`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store).then((r) => r.json());

/** Gelistirme isini "bitmis" hale getirir (yardimcinin sonucu gibi). */
async function finished(store, { files = ['web/src/ux.js'], tests = true, build = true, diff = '+ yeni satir' } = {}) {
  await devTurn(store, 'Nerv, kendini geliştir: ayarlar sayfasına koyu tema ekle', { via: 'ses' });
  const q = await takeQueue(store, { id: 'pc1' });
  const job = q[0].action.job;
  await devPart(store, { job, done: true, ok: true, branch: q[0].action.branch, base: 'ana', commit: SHA1, files, stat: '1 file changed', diff, summary: 'Koyu tema eklendi. Testler geçti.', tests: { ok: tests, tail: tests ? 'pass 120' : 'fail 1' }, build: { ok: build, tail: 'ok' } }, 'pc1');
  return { job, action: q[0].action };
}

// ---- Sesli komutlar ----------------------------------------------------------------

test('devIntent: emir kipi tetikler, niyet cumlesi tetiklemez', () => {
  assert.deepEqual(devIntent('Nerv, kendini geliştir: hava panelini büyüt'), { op: 'develop', prompt: 'hava panelini büyüt' });
  assert.equal(devIntent('kendini geliştirmek istiyorum'), null);
  assert.equal(devIntent('bugün hava nasıl'), null);
  assert.deepEqual(devIntent('Nerv, yayınla'), { op: 'publish' });
  assert.deepEqual(devIntent('Nerv geri al'), { op: 'rollback' });
  assert.deepEqual(devIntent('Nerv, değişikliği iptal et'), { op: 'cancel' });
});

test('kendini gelistir: is modu kapaliysa ya da repo kurulu degilse baslamaz', async () => {
  const s1 = makeStore({ workMode: false });
  assert.match(await devTurn(s1, 'Nerv, kendini geliştir: deneme özelliği', { via: 'ses' }), /iş modu kapalı/);
  const s2 = makeStore({ dev: false });
  assert.match(await devTurn(s2, 'Nerv, kendini geliştir: deneme özelliği', { via: 'ses' }), /reposu kurulu değil/);
  assert.equal((await takeQueue(s2, { id: 'pc1' })).length, 0);
});

test('kendini gelistir: yardimciya ayri dal ile is gider, sonuc panelde ve duyuruda', async () => {
  const store = makeStore();
  const { action } = await finished(store);
  assert.equal(action.do, 'gelistir');
  assert.match(action.branch, BRANCH_RE);
  const dev = await getDev(store);
  assert.equal(dev.status, 'hazir');
  assert.deepEqual(dev.security, []);
  const [say] = await takeDevAnnouncements(store);
  assert.match(say, /Testler geçti/);
  const st = await api(store, '/api/dev');
  assert.equal(st.dev.commit, SHA1);
  assert.equal((await api(store, '/api/dev/diff')).diff, '+ yeni satir');
});

// ---- Yayin onkosullari ve onay -----------------------------------------------------

test('testler gecmeden yayin reddedilir', async () => {
  const store = makeStore();
  await finished(store, { tests: false });
  assert.match(await devTurn(store, 'Nerv, yayınla', { via: 'ses' }), /testler ve build geçmedi/);
  assert.equal((await getDev(store)).approval, null);
  assert.equal((await takeQueue(store, { id: 'pc1' })).length, 0);
});

test('test edilen commit ile dal ayni degilse yayin reddedilir', async () => {
  const store = makeStore();
  await finished(store);
  const dev = await getDev(store);
  await store.set('dev', { ...dev, commit: SHA0 }); // test edilmemis commit
  assert.match(await requestPublish(store), /testler ve build geçmedi/);
});

test('normal degisiklik: sesle "evet" yayini onaylar, yardimciya yayinla gider', async () => {
  const store = makeStore();
  await finished(store);
  assert.match(await devTurn(store, 'Nerv, yayınla', { via: 'ses' }), /Onaylıyor musun/);
  assert.match(await devTurn(store, 'evet', { via: 'ses' }), /yayınlıyorum/);
  const q = await takeQueue(store, { id: 'pc1' });
  assert.equal(q[0].action.do, 'yayinla');
  assert.equal(q[0].action.commit, SHA1);
});

test('guvenlik dosyasi degisince sesli onay reddedilir, ekrandaki dugme onaylar', async () => {
  const store = makeStore();
  await finished(store, { files: ['web/src/ux.js', 'brain/devices.mjs'] });
  assert.deepEqual((await getDev(store)).security, ['brain/devices.mjs']);
  assert.match(await devTurn(store, 'Nerv, yayınla', { via: 'ses' }), /yalnızca ekrandaki/);
  assert.match(await devTurn(store, 'evet', { via: 'ses' }), /sesle onaylanmaz/);
  assert.match(await devTurn(store, 'evet', { via: 'yazi' }), /sesle onaylanmaz/);
  assert.equal((await takeQueue(store, { id: 'pc1' })).length, 0);
  const { id } = (await getDev(store)).approval;
  const r = await api(store, '/api/dev/decide', { id, ok: true });
  assert.match(r.say, /yayınlıyorum/);
  assert.equal((await takeQueue(store, { id: 'pc1' }))[0].action.do, 'yayinla');
});

test('securityChanges: izin/kopru/yetki dosyalari ve core.mjs yetki satirlari', () => {
  assert.deepEqual(securityChanges(['desktop/izin.mjs', 'web/app.css', 'package.json']), ['desktop/izin.mjs', 'package.json']);
  assert.deepEqual(securityChanges(['README.md']), []);
});

test('geri al: yayindan sonra onayla yardimciya geri_al gider', async () => {
  const store = makeStore();
  const { job } = await finished(store);
  await devTurn(store, 'Nerv, yayınla', { via: 'ses' });
  await devTurn(store, 'evet', { via: 'ses' });
  await takeQueue(store, { id: 'pc1' });
  await devPart(store, { job, phase: 'yayin', done: true, ok: true, prevVersion: V_OLD, newVersion: V_NEW, baseBefore: SHA0, pushed: true }, 'pc1');
  assert.equal((await getDev(store)).status, 'yayinlandi');
  assert.match(await devTurn(store, 'Nerv, geri al', { via: 'ses' }), /önceki sürüme/);
  assert.match(await devTurn(store, 'evet', { via: 'ses' }), /dönüyorum/);
  const q = await takeQueue(store, { id: 'pc1' });
  assert.deepEqual({ ...q[0].action }, { do: 'geri_al', job, prevVersion: V_OLD, baseBefore: SHA0, commit: SHA1, base: 'ana' });
  await devPart(store, { job, phase: 'geri', done: true, ok: true, prevVersion: V_OLD, reverted: true, pushed: true }, 'pc1');
  assert.equal((await getDev(store)).status, 'geri-alindi');
});

test('baska makineden gelen sonuc kabul edilmez', async () => {
  const store = makeStore();
  await devTurn(store, 'Nerv, kendini geliştir: deneme', { via: 'ses' });
  const [{ action }] = await takeQueue(store, { id: 'pc1' });
  assert.equal((await devPart(store, { job: action.job, done: true, commit: SHA1, files: ['x'], tests: { ok: true }, build: { ok: true } }, 'pc2')).ok, false);
  assert.equal((await getDev(store)).status, 'calisiyor');
});

// ---- Yardimci: sahte git / npm / wrangler / Claude -------------------------------------

function fakeWorld({ testsOk = true, deployOk = true, dirty = false } = {}) {
  const calls = [];
  let head = 'ana';
  const deployments = [{ id: 'd1', created_on: '2026-01-01T00:00:00Z', versions: [{ version_id: V_OLD, percentage: 100 }] }];
  const exec = async (cmd, args) => {
    const line = cmd === 'git' ? `git ${args.filter((a) => !a.startsWith('user.')).filter((a) => a !== '-c').join(' ')}` : args.at(-1).replace(/^"|"$/g, '');
    calls.push(line);
    if (line === 'git status --porcelain') return { code: 0, out: dirty ? ' M x' : '' };
    if (line === 'git rev-parse --abbrev-ref HEAD') return { code: 0, out: `${head}\n` };
    if (line.startsWith('git rev-parse --verify')) return { code: 1, out: '' };
    if (line.startsWith('git checkout -b ')) { head = args[2]; return { code: 0, out: '' }; }
    if (line.startsWith('git checkout ')) { head = args[1]; return { code: 0, out: '' }; }
    if (line === 'git config user.email') return { code: 0, out: 'deneme@example.test\n' };
    if (line === 'git diff --cached --name-only') return { code: 0, out: 'web/src/ux.js\n' };
    if (line.startsWith('git rev-parse refs/heads/') || line === 'git rev-parse HEAD') return { code: 0, out: `${SHA1}\n` };
    if (line.startsWith('git diff --name-only')) return { code: 0, out: 'web/src/ux.js\n' };
    if (line.startsWith('git diff --stat')) return { code: 0, out: ' web/src/ux.js | 2 +-' };
    if (line.startsWith('git diff ')) return { code: 0, out: '+ koyu tema' };
    if (line === 'npm test') return { code: testsOk ? 0 : 1, out: testsOk ? '# pass 120' : '# fail 1' };
    if (line === 'npm run build') return { code: 0, out: 'build tamam' };
    if (line === 'npx wrangler deployments list --json') return { code: 0, out: JSON.stringify(deployments) };
    if (line === 'npx wrangler deploy') {
      if (!deployOk) return { code: 1, out: 'Authentication error' };
      deployments.push({ id: 'd2', created_on: '2026-02-01T00:00:00Z', versions: [{ version_id: V_NEW, percentage: 100 }] });
      return { code: 0, out: 'Deployed' };
    }
    return { code: 0, out: '' };
  };
  const bridge = {
    runs: [],
    busy: () => false,
    cancel() {},
    async run(action, send, local) {
      this.runs.push({ action, local });
      await send({ text: 'Dosyayı düzenliyorum' });
      await send({ done: true, ok: true, result: 'Koyu tema eklendi. Testler geçti.' });
    },
  };
  const sent = [];
  const dev = createDev({ cfg: { devDir: 'C:\\Isler\\nerv', devBase: 'ana' }, exec, bridge, send: async (b) => { sent.push(b); return {}; }, platform: 'win32', exists: () => true });
  return { dev, calls, sent, bridge };
}

test('yardimci gelistir: Claude repo klasorunde is modunda, test ve build yardimcida, commit dalda, ana dala donulur', async () => {
  const w = fakeWorld();
  await w.dev.develop({ job: 'g1', prompt: 'koyu tema ekle', branch: 'nerv/gelistir-abcd1234' });
  assert.equal(w.bridge.runs[0].action.mode, 'is');
  assert.equal(w.bridge.runs[0].local.devDir, 'C:\\Isler\\nerv');
  assert.ok(w.bridge.runs[0].action.prompt.endsWith(DEV_SUFFIX));
  assert.ok(w.calls.includes('git checkout -b nerv/gelistir-abcd1234 ana'));
  assert.ok(w.calls.includes('npm test') && w.calls.includes('npm run build'));
  assert.ok(w.calls.some((c) => c.startsWith('git commit -m Nerv geliştirme')));
  assert.equal(w.calls.at(-1), 'git checkout ana');
  assert.ok(!w.calls.some((c) => /push|wrangler deploy/.test(c)), 'gelistirmede yayin/push yok');
  const done = w.sent.at(-1);
  assert.equal(done.done, true);
  assert.equal(done.commit, SHA1);
  assert.deepEqual(done.files, ['web/src/ux.js']);
  assert.equal(done.tests.ok, true);
});

test('yardimci gelistir: test kaldiysa sonuc tests.ok=false (sunucu yayini reddeder)', async () => {
  const w = fakeWorld({ testsOk: false });
  await w.dev.develop({ job: 'g2', prompt: 'deneme', branch: 'nerv/gelistir-abcd1235' });
  assert.equal(w.sent.at(-1).tests.ok, false);
});

test('yardimci gelistir: kaydedilmemis degisiklik varsa baslamaz, gecersiz dal reddedilir', async () => {
  const w = fakeWorld({ dirty: true });
  await w.dev.develop({ job: 'g3', prompt: 'deneme', branch: 'nerv/gelistir-abcd1236' });
  assert.match(w.sent.at(-1).error, /kaydedilmemiş/);
  assert.equal(w.bridge.runs.length, 0);
  const w2 = fakeWorld();
  await w2.dev.develop({ job: 'g4', prompt: 'deneme', branch: 'main; rm -rf' });
  assert.match(w2.sent.at(-1).error, /Dal adı/);
});

test('yardimci yayin: once surum kaydedilir, deploy, push; deploy olmazsa ana dal geri sarilir', async () => {
  const w = fakeWorld();
  await w.dev.publish({ job: 'g1', commit: SHA1, branch: 'nerv/gelistir-abcd1234', base: 'ana' });
  const r = w.sent.at(-1);
  assert.equal(r.ok, true);
  assert.equal(r.prevVersion, V_OLD);
  assert.equal(r.newVersion, V_NEW);
  assert.equal(r.pushed, true);
  const i = (s) => w.calls.indexOf(s);
  assert.ok(i('npx wrangler deployments list --json') < i('npx wrangler deploy') && i('npx wrangler deploy') < i('git push origin ana'));

  const f = fakeWorld({ deployOk: false });
  await f.dev.publish({ job: 'g1', commit: SHA1, branch: 'nerv/gelistir-abcd1234', base: 'ana' });
  assert.equal(f.sent.at(-1).ok, false);
  assert.ok(f.calls.includes(`git reset --keep ${SHA1}`));
  assert.ok(!f.calls.includes('git push origin ana'));
});

test('yardimci geri al: wrangler rollback onceki surume, sonra git revert ve push', async () => {
  const w = fakeWorld();
  await w.dev.rollback({ job: 'g1', prevVersion: V_OLD, baseBefore: SHA0, commit: SHA1, base: 'ana' });
  assert.ok(w.calls.includes(`npx wrangler rollback ${V_OLD} --message "Nerv geri al" --yes`));
  assert.ok(w.calls.includes(`git revert --no-edit ${SHA0}..${SHA1}`));
  assert.deepEqual({ ok: w.sent.at(-1).ok, reverted: w.sent.at(-1).reverted, pushed: w.sent.at(-1).pushed }, { ok: true, reverted: true, pushed: true });
  // Bozuk surum kimligi komuta gecmez
  const b = fakeWorld();
  await b.dev.rollback({ job: 'g1', prevVersion: 'x && del', baseBefore: SHA0, commit: SHA1, base: 'ana' });
  assert.equal(b.sent.at(-1).ok, false);
  assert.ok(!b.calls.some((c) => c.includes('rollback')));
});

test('yardimci iptal: yarim degisiklik dalda kalir (silinmez), ana dala donulur', async () => {
  const w = fakeWorld();
  await w.dev.cancel({ job: 'g9', branch: 'nerv/gelistir-abcd1234', base: 'ana' });
  assert.ok(w.calls.includes('git checkout ana'));
  assert.ok(!w.calls.some((c) => /branch -D|branch -d/.test(c)));
  assert.equal(w.sent.at(-1).phase, 'iptal');
});

test('currentVersion: en yeni dagitimin %100 surumu', () => {
  assert.equal(currentVersion(JSON.stringify([{ created_on: '2026-01-01', versions: [{ version_id: V_OLD, percentage: 100 }] }, { created_on: '2026-02-01', versions: [{ version_id: V_NEW, percentage: 100 }] }])), V_NEW);
  assert.equal(currentVersion('hata'), null);
});

// ---- Izinler: gelistirme isinde Claude yayinlayamaz, push edemez, sir okuyamaz -------------

test('izin: gelistirme isinde yayin/push/commit/dal ve .git ici yasak; sir dosyalari her zaman yasak', () => {
  const ctx = { workDirs: ['C:\\Isler\\nerv'], helperDir: 'C:\\Users\\deneme\\AppData\\Local\\NervPC', dev: true, created: new Set(), exists: () => true };
  for (const c of ['npx wrangler deploy', 'git push origin ana', 'git commit -m x', 'git checkout main', 'npx wrangler rollback', 'git config core.hooksPath x', 'echo x > .git/hooks/pre-push']) {
    assert.equal(classify('Bash', { command: c }, ctx).tier, 'yasak', c);
  }
  assert.equal(classify('Write', { file_path: 'C:\\Isler\\nerv\\.git\\config', content: 'x' }, ctx).tier, 'yasak');
  assert.equal(classify('Read', { file_path: 'C:\\Isler\\nerv\\.dev.vars' }, ctx).tier, 'yasak');
  assert.equal(classify('Read', { file_path: 'C:\\Isler\\nerv\\.env' }, ctx).tier, 'yasak');
  assert.equal(classify('Edit', { file_path: 'C:\\Isler\\nerv\\desktop\\izin.mjs', old_string: 'a', new_string: 'b' }, ctx).tier, 'yasak');
  assert.ok(forbiddenPath('C:\\Users\\deneme\\.wrangler\\config\\default.toml', {}));
  assert.equal(classify('Read', { file_path: 'C:\\Isler\\nerv\\web\\src\\app.js' }, ctx).tier, 'oto');
});
