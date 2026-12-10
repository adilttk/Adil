// Sunucuda oturum acmadan calisma: servis.bat (yeniden baslatma dongusu) ve sunucu-gorev-kur (hak + gorev).
// Gercek zamanlanmis gorev ya da hak degisikligi YAPILMAZ; betikler okunur, servis.bat sahte bir yardimciyla calistirilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HELPER_FILES } from '../desktop/guncelle.mjs';
import { underServis, SERVIS_RESTART_CODE, ALREADY_RUNNING_CODE, acquireLock, releaseLock, lockPath } from '../desktop/nerv-pc.mjs';

const read = (f) => fs.readFileSync(path.join('desktop', f), 'utf8');
const win = process.platform === 'win32';

test('servis.bat: guncellemede (3) hemen, hatada 30 sn sonra yeniden baslar; durdur (0) ve kalici hata (2) biter', () => {
  const s = read('servis.bat');
  assert.ok(!/[^\r]\n/.test(s), 'CRLF satir sonlari');
  assert.match(s, /set "NERV_PC_SERVIS=1"/);
  assert.match(s, /if "%RC%"=="0" exit \/b 0/);
  assert.match(s, /if "%RC%"=="2" exit \/b 2/);
  assert.match(s, /if "%RC%"=="3" goto dongu/);
  assert.match(s, /ping -n 31 127\.0\.0\.1/, 'timeout komutu oturumsuz baglamda calismaz');
  assert.doesNotMatch(s, /^\s*timeout /m);
  assert.equal(SERVIS_RESTART_CODE, 3);
  assert.equal(underServis({ NERV_PC_SERVIS: '1' }), true);
  assert.equal(underServis({}), false, 'masaustunde eski davranis (kendi kendini yeni pencerede baslatir)');
});

test('servis.bat gercekten calisir: 3 ile cikan yardimciyi yeniden baslatir, 0 ile durur', { skip: !win && 'yalniz Windows' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-servis-'));
  try {
    fs.copyFileSync(path.join('desktop', 'servis.bat'), path.join(dir, 'servis.bat'));
    // Sahte yardimci: ilk calismada 3 (guncellendi), ikincide 0 (durduruldu); ortami de kaydeder
    fs.writeFileSync(path.join(dir, 'nerv-pc.mjs'), `import fs from 'node:fs';
const n = (fs.existsSync('sayac') ? Number(fs.readFileSync('sayac', 'utf8')) : 0) + 1;
fs.writeFileSync('sayac', String(n));
fs.appendFileSync('ortam', process.env.NERV_PC_SERVIS + '\\n');
process.exit(n === 1 ? 3 : 0);
`);
    const r = spawnSync('cmd.exe', ['/d', '/c', path.join(dir, 'servis.bat'), process.execPath], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(dir, 'sayac'), 'utf8'), '2');
    assert.equal(fs.readFileSync(path.join(dir, 'ortam'), 'utf8').trim().split(/\r?\n/).join(','), '1,1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('servis.bat yardimci dosyalarinda; kur.bat masaustu davranisi ayni (Baslangic kisayolu duruyor)', () => {
  assert.ok(HELPER_FILES.includes('servis.bat'), 'guncellemeyle sunucuya da gider');
  const kur = read('kur.bat');
  assert.match(kur, /copy \/y "%~dp0servis\.bat" "%DEST%\\servis\.bat"/);
  assert.match(kur, /GetFolderPath\('Startup'\)\+'\\Nerv PC\.lnk'/);
  assert.match(kur, /start "Nerv PC Yardimcisi" \/min "%DEST%\\baslat\.bat"/);
  assert.doesNotMatch(kur, /schtasks|Register-ScheduledTask|secedit/i, 'sunucu isleri kur.bat\'a girmedi');
});

test('sunucu-gorev-kur: yonetici ister, once plani yazar ve onay ister, sifreyi hicbir yere yazmaz', () => {
  const bat = read('sunucu-gorev-kur.bat');
  assert.ok(!/[^\r]\n/.test(bat), 'CRLF');
  assert.match(bat, /-File "%~dp0sunucu-gorev-kur\.ps1" %\*/);
  const ps = read('sunucu-gorev-kur.ps1');
  assert.ok(ps.startsWith('﻿'), 'Windows PowerShell 5.1 icin BOM\'lu UTF-8');
  assert.match(ps, /WindowsBuiltInRole\]::Administrator/);
  // Plan, hak ve gorevden ONCE yazilir ve onay istenir
  const plan = ps.indexOf("Write-Step 'Yapilacaklar:'");
  const onay = ps.indexOf("Confirm-Step 'Devam edilsin mi?'");
  const hak = ps.indexOf('secedit.exe /configure');
  const gorev = ps.indexOf('Register-ScheduledTask -TaskName');
  assert.ok(plan > 0 && plan < onay && onay < hak && hak < gorev);
  assert.match(ps, /SeBatchLogonRight/);
  // Gorev: acilista, oturum acmadan (sifreli), yonetici yetkisi olmadan, servis.bat ile
  assert.match(ps, /New-ScheduledTaskTrigger -AtStartup/);
  assert.match(ps, /-RunLevel Limited/);
  assert.match(ps, /-Execute \$servis/);
  // Sifre: gizli okunur, bellekten silinir; dosyaya/gecmise yazilmaz
  assert.match(ps, /Read-Host [^\n]*-AsSecureString/);
  assert.match(ps, /ZeroFreeBSTR/);
  assert.doesNotMatch(ps, /ConvertFrom-SecureString|Export-Clixml|Add-History/);
  for (const line of ps.split(/\r?\n/).filter((l) => /\$plain/.test(l))) {
    assert.doesNotMatch(line, /Out-File|Set-Content|Add-Content|Write-Host|Write-Output|>>?/, line);
  }
  // Kuru calisma hicbir sey degistirmez
  assert.match(ps, /if \(\$Kuru\) \{ Write-Host ''; Write-Host '  Kuru calisma bitti/);
});

test('sunucu-gorev-kur.ps1 PowerShell tarafindan hatasiz ayristirilir', { skip: !win && 'yalniz Windows' }, () => {
  const file = path.resolve('desktop', 'sunucu-gorev-kur.ps1');
  const cmd = `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${file.replace(/'/g, "''")}',[ref]$null,[ref]$e); $e.Count`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.stdout.trim(), '0', r.stderr);
});

test('tek kopya kilidi: ikinci kopya alamaz, birakilinca ya da surec olunce yeniden alinir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-kilit-'));
  try {
    assert.notEqual(lockPath(dir), lockPath(dir + '-baska'), 'klasor basina ayri kilit');
    const a = await acquireLock(dir);
    assert.ok(a);
    assert.equal(await acquireLock(dir), null, 'ikinci kopya');
    await releaseLock(a);
    const b = await acquireLock(dir);
    assert.ok(b, 'birakildiktan sonra alinir');
    // Guncelleme akisi: eski surec kilidi birakirken yenisi bekleyerek dener
    setTimeout(() => b.close(), 300);
    const c = await acquireLock(dir, { waitMs: 3000 });
    assert.ok(c, 'bekleyen yeni surec kilidi alir');
    await releaseLock(c);
    // Coken surec: kilidi tutan cocuk surec oldurulur, kilit takili kalmaz
    const mod = new URL('../desktop/nerv-pc.mjs', import.meta.url).href;
    const child = (await import('node:child_process')).spawn(process.execPath, ['--input-type=module', '-e',
      `const m = await import(${JSON.stringify(mod)}); const l = await m.acquireLock(${JSON.stringify(dir)}); l.ref(); console.log(l ? 'aldim' : 'yok');`], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((resolve) => child.stdout.on('data', (d) => { if (String(d).includes('aldim')) resolve(); }));
    assert.equal(await acquireLock(dir), null, 'cocuk tutuyor');
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    const d = await acquireLock(dir, { waitMs: 3000 });
    assert.ok(d, 'olen surecin kilidi kendiliginden birakildi');
    await releaseLock(d);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('yardimci zaten calisiyorsa ikinci kopya kisa bir gunluk satiri yazip kod 4 ile cikar', { timeout: 30_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-ikinci-'));
  const held = await acquireLock(dir);
  try {
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ server: 'http://127.0.0.1:9', key: 'k'.repeat(32) }));
    const r = spawnSync(process.execPath, [path.resolve('desktop', 'nerv-pc.mjs')], { env: { ...process.env, NERV_PC_DIR: dir }, encoding: 'utf8', timeout: 25_000 });
    assert.equal(r.status, ALREADY_RUNNING_CODE, r.stderr);
    assert.match(r.stdout, /zaten çalışıyor/);
    assert.match(fs.readFileSync(path.join(dir, 'nerv-pc.log'), 'utf8'), /zaten-calisiyor/);
  } finally {
    await releaseLock(held);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('servis.bat "zaten calisiyor" (4) cikisini tekrar denemez, gorev basariyla biter', { skip: !win && 'yalniz Windows' }, () => {
  assert.match(read('servis.bat'), /if "%RC%"=="4" exit \/b 0/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-servis4-'));
  try {
    fs.copyFileSync(path.join('desktop', 'servis.bat'), path.join(dir, 'servis.bat'));
    fs.writeFileSync(path.join(dir, 'nerv-pc.mjs'), "import fs from 'node:fs'; fs.appendFileSync('sayac', 'x'); process.exit(4);\n");
    const r = spawnSync('cmd.exe', ['/d', '/c', path.join(dir, 'servis.bat'), process.execPath], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'sayac'), 'utf8'), 'x', 'bir kez calisti, dongu yok');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sunucu-gorev-kur: yardimciyi baslatan baska gorev varsa uyarir ve onay ister', { skip: !win && 'yalniz Windows' }, () => {
  const ps = read('sunucu-gorev-kur.ps1');
  const uyari = ps.indexOf('Find-OtherHelperTasks @(Get-ScheduledTask');
  assert.ok(uyari > 0 && uyari < ps.indexOf("Confirm-Step 'Devam edilsin mi?'") && uyari < ps.indexOf('secedit.exe /configure'));
  assert.match(ps, /Confirm-Step 'Buna ragmen devam edilsin mi\?'/);
  const fn = ps.match(/function Find-OtherHelperTasks[\s\S]*?\r?\n}\r?\n/)[0];
  const script = `${fn}
$a = { param($n, $e, $g) [pscustomobject]@{ TaskName = $n; TaskPath = '\\'; State = 'Ready'; Actions = @([pscustomobject]@{ Execute = $e; Arguments = $g; WorkingDirectory = '' }) } }
$t = @(
  (& $a 'Nerv Kopru' 'C:\\Windows\\System32\\cmd.exe' '/c x'),
  (& $a 'Benim gorevim' 'C:\\Program Files\\nodejs\\node.exe' 'C:\\Users\\nerv\\AppData\\Local\\NervPC\\nerv-pc.mjs'),
  (& $a 'Nerv PC Yardimcisi (sunucu)' 'C:\\x\\servis.bat' ''),
  (& $a 'Yedekleme' 'C:\\yedek.exe' '')
)
(Find-OtherHelperTasks $t 'Nerv PC Yardimcisi (sunucu)' | ForEach-Object { $_.TaskName }) -join '|'`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.stdout.trim(), 'Nerv Kopru|Benim gorevim', r.stderr);
});
