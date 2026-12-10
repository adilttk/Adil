// Yardimci guncellemesi eski surumleri kirmasin: manifest.json yalniz eski guncelleyicilerin tanidigi adlari
// icerir, gerisi manifest-2.json'da. Gercek eski surumlerden guncelleme: test/e2e/guncelleme-e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CORE_FILES, EXTRA_FILES, HELPER_FILES, checkManifest, safeHelperName, applyUpdate } from '../desktop/guncelle.mjs';
import { browserMode, windowsSessionId } from '../desktop/nerv-pc.mjs';
import { updateMessage } from '../brain/core.mjs';
import { browserIntent } from '../brain/tarayici.mjs';

// git gecmisindeki guncelleyicilerin izinli listeleri (1.0.0: 8abf25b, 1.2.0/1.2.1: 2a2d7a0, 1.2.2-1.3.1: 6a22f61)
const OLD_LISTS = {
  '1.0.0': ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat'],
  '1.2.0': ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'gelistir.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat'],
  '1.2.2': ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'gelistir.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat', 'servis.bat'],
};

test('manifest.json yalniz her eski guncelleyicinin tanidigi adlari icerir', () => {
  for (const [v, list] of Object.entries(OLD_LISTS)) for (const f of CORE_FILES) assert.ok(list.includes(f), `${f} ${v} guncelleyicisinde yok`);
  assert.deepEqual([...CORE_FILES, ...EXTRA_FILES].sort(), [...HELPER_FILES].sort());
  // cekirdek, ikinci liste olmadan calisir: gelistir.mjs statik olarak yuklenmez
  const src = fs.readFileSync('desktop/nerv-pc.mjs', 'utf8');
  for (const f of EXTRA_FILES.filter((x) => x.endsWith('.mjs'))) assert.doesNotMatch(src, new RegExp(`^import .*'\\./${f.replace('.', '\\.')}'`, 'm'), f);
  for (const f of ['kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs']) {
    for (const m of fs.readFileSync(`desktop/${f}`, 'utf8').matchAll(/^import .* from '\.\/([^']+)'/gm)) assert.ok(CORE_FILES.includes(m[1]), `${f} -> ${m[1]} cekirdekte degil`);
  }
});

test('guvenli dosya adi kurali: bilinmeyen ama guvenli ad kabul, kacis ve program uzantisi red', () => {
  for (const n of ['nerv-pc.mjs', 'servis.bat', 'sunucu-gorev-kur.ps1', 'yeni-modul.mjs', 'notlar.md']) assert.equal(safeHelperName(n), true, n);
  for (const n of ['../x.mjs', '..\\x.mjs', 'a/b.mjs', 'C:x.mjs', '.gizli.mjs', 'x.exe', 'x.dll', 'x.msi', 'x.scr', 'x.lnk', 'x.com', 'con.mjs', 'nul.bat', 'config.json', 'a..b.mjs', '', 'x'.repeat(70) + '.mjs']) assert.equal(safeHelperName(n), false, n);
  const sha = 'a'.repeat(64);
  assert.doesNotThrow(() => checkManifest({ version: '9', files: [{ name: 'nerv-pc.mjs', sha256: sha }, { name: 'yeni-modul.mjs', sha256: sha }] }));
  assert.throws(() => checkManifest({ version: '9', files: [{ name: 'nerv-pc.mjs', sha256: sha }, { name: 'nerv-pc.mjs', sha256: sha }] }), /iki kez/);
  assert.throws(() => checkManifest({ version: '9', files: [{ name: 'kopru.mjs', sha256: sha }] }), /yardımcı yok/);
  assert.doesNotThrow(() => checkManifest({ version: '9', files: [{ name: 'servis.bat', sha256: sha }] }, { core: false }));
});

test('guncelleme iki listeyi alir; yalniz ikinci liste ve surum denetimi', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-gnc-'));
  const files = { 'nerv-pc.mjs': 'yeni cekirdek', 'kopru.mjs': 'k', 'servis.bat': '@echo yeni', 'gelistir.mjs': 'g' };
  const ent = (n) => ({ name: n, sha256: createHash('sha256').update(files[n]).digest('hex') });
  const lists = { 'manifest.json': { version: '2.0.0', files: ['nerv-pc.mjs', 'kopru.mjs'].map(ent) }, 'manifest-2.json': { version: '2.0.0', files: ['servis.bat', 'gelistir.mjs'].map(ent) } };
  const fetchImpl = async (u) => {
    const n = path.basename(new URL(u).pathname);
    if (lists[n]) return Response.json(lists[n]);
    return files[n] ? new Response(files[n]) : new Response('', { status: 404 });
  };
  try {
    fs.writeFileSync(path.join(dir, 'nerv-pc.mjs'), 'eski');
    const r = await applyUpdate({ server: 'http://x', dir, fetchImpl });
    assert.deepEqual(r.changed.sort(), ['gelistir.mjs', 'kopru.mjs', 'nerv-pc.mjs', 'servis.bat']);
    assert.equal(fs.readFileSync(path.join(dir, 'onceki', 'nerv-pc.mjs'), 'utf8'), 'eski');
    fs.unlinkSync(path.join(dir, 'servis.bat'));
    const x = await applyUpdate({ server: 'http://x', dir, fetchImpl, onlyExtra: true, expectVersion: '2.0.0' });
    assert.deepEqual(x.changed, ['servis.bat']);
    const y = await applyUpdate({ server: 'http://x', dir, fetchImpl, onlyExtra: true, expectVersion: '1.9.0' });
    assert.equal(y.skipped, true, 'baska surumun ikinci listesi yazilmaz');
    lists['manifest-2.json'].version = '1.0.0';
    fs.unlinkSync(path.join(dir, 'gelistir.mjs'));
    assert.deepEqual((await applyUpdate({ server: 'http://x', dir, fetchImpl })).changed, [], 'surumu tutmayan ikinci liste atlanir');
    files['servis.bat'] = 'bozuk';
    lists['manifest-2.json'].version = '2.0.0';
    await assert.rejects(applyUpdate({ server: 'http://x', dir, fetchImpl }), /doğrulanamadı/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ekransiz algilama oturum kimligiyle; SESSIONNAME yaniltmaz', () => {
  assert.equal(browserMode({}, { SESSIONNAME: 'RDP-Tcp#0' }, 'win32', 0), 'ekransiz', 'oturum 0: profilden gelen SESSIONNAME yaniltmaz');
  assert.equal(browserMode({}, {}, 'win32', 2), 'gorunur', 'masaustu oturumu');
  assert.equal(browserMode({ tarayiciModu: 'gorunur' }, {}, 'win32', 0), 'gorunur', 'ayar ustun');
  assert.equal(browserMode({}, { SESSIONNAME: 'Console' }, 'win32', null), 'gorunur', 'oturum bilinmezse eski kural');
  const run = () => '"node.exe","4242","Services","0","45.000 K"\r\n';
  assert.equal(windowsSessionId({ platform: 'win32', pid: 4242, run }), 0);
  assert.equal(windowsSessionId({ platform: 'win32', pid: 4242, run: () => '"node.exe","4242","Console","3","4 K"' }), 3);
  assert.equal(windowsSessionId({ platform: 'win32', pid: 4242, run: () => 'BILGI: eslesen yok' }), null);
  assert.equal(windowsSessionId({ platform: 'linux' }), null);
});

test('tarayici sinama sozunun yanlis duyulmus bicimleri', () => {
  for (const t of ['Nerv Tarayıcı Sınav', 'Nerv tarayıcı sınama', 'Nerv tarayıcı testi', 'Nerv tarayıcıyı test et', 'Nerv tarayıcıyı dene', 'Nerv tarayıcı sınaması']) assert.deepEqual(browserIntent(t), { op: 'sina' }, t);
});

test('guncelleme hatasi insan diliyle', () => {
  assert.match(updateMessage({ do: 'guncelle', ok: false, message: 'Listede bilinmeyen dosya var: servis.bat' }), /yardımcı eski.*elle güncelleme/);
  assert.equal(updateMessage({ do: 'url', ok: true, message: 'site: x' }), 'site: x');
});
