// Yardimci guncelleme: dosyalar YALNIZCA Nerv'in kendi sitesinden (eslesilen adres) indirilir,
// her biri listedeki SHA-256 ozetiyle dogrulanir. Biri bile tutmazsa hicbir dosyaya dokunulmaz.
// Eski dosyalar "onceki" klasorune yedeklenir. Sessiz/otomatik guncelleme yoktur: yalnizca
// Nerv Ayarlar'daki "Yardimciyi guncelle" dugmesiyle ya da guncelle.bat ile calisir.
//
//   node guncelle.mjs [nerv adresi]     (guncelle.bat bunu cagirir)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Guncellenebilen dosyalar: listede olmayan isim asla yazilmaz. */
export const HELPER_FILES = ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'gelistir.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat', 'servis.bat'];
// /yardimci/manifest.json YALNIZCA bu dosyalari icerir: yardimci 1.0-1.3.1'in guncelleyicisi listede bilmedigi
// bir ad gorunce guncellemeyi tumden reddeder. Bu liste hicbir zaman BUYUMEZ ve kuculmez.
// Digerleri /yardimci/manifest-2.json'dadir; yeni yardimci onlari kendisi alir.
export const CORE_FILES = ['nerv-pc.mjs', 'kopru.mjs', 'izin.mjs', 'izin-mcp.mjs', 'guncelle.mjs', 'baslat.bat', 'durdur.bat', 'guncelle.bat'];
export const EXTRA_FILES = HELPER_FILES.filter((f) => !CORE_FILES.includes(f));

/**
 * Listedeki dosya adi kabul edilir mi? (Yeni dosyalar bilinmese de: SHA'li listeden, ayni siteden.)
 * Kural: yalniz duz dosya adi (klasor, ".." ve "/" "\\" ":" yok), noktayla baslamaz, en cok 60 karakter,
 * uzanti yalniz .mjs .js .json .bat .cmd .ps1 .md .txt. Program/kutuphane uzantilari (.exe .dll .msi .scr .com
 * .lnk vb.) ve Windows aygit adlari (con, nul, aux, prn, com1, lpt1) kabul edilmez.
 */
export function safeHelperName(name) {
  const n = String(name || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(n) || n.includes('..')) return false;
  if (!/\.(mjs|js|json|bat|cmd|ps1|md|txt)$/i.test(n)) return false;
  if (/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(n)) return false;
  return !['config.json', 'manifest.json'].includes(n.toLowerCase());
}
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** Surum karsilastirma: "1.0.2" > "1.0.1". */
export function newer(a, b) {
  const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

/** Sunucudaki listeyi dogrular: guvenli adlar, 64 haneli ozet. Bilinmeyen ama guvenli ad atlanmaz, alinir. */
export function checkManifest(m, { core = true } = {}) {
  if (!m || typeof m !== 'object' || typeof m.version !== 'string' || !Array.isArray(m.files) || m.files.length > 40) throw new Error('Güncelleme listesi bozuk.');
  const seen = new Set();
  for (const f of m.files) {
    if (!safeHelperName(f?.name)) throw new Error(`Listede güvenli olmayan dosya adı var: ${String(f?.name).slice(0, 40)}`);
    if (seen.has(f.name.toLowerCase())) throw new Error(`Listede aynı dosya iki kez var: ${f.name}`);
    seen.add(f.name.toLowerCase());
    if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error(`${f.name} için özet bozuk.`);
  }
  if (core && !m.files.some((f) => f.name === 'nerv-pc.mjs')) throw new Error('Güncelleme listesinde yardımcı yok.');
  return m;
}

async function getManifest(fetchImpl, url, opts) {
  const res = await fetchImpl(url, { cache: 'no-store' });
  if (!res.ok) return { status: res.status };
  return { manifest: checkManifest(await res.json(), opts) };
}

/**
 * Guncellemeyi indirir, dogrular, yazar.
 * @param {{server:string, dir:string, fetchImpl?:typeof fetch, log?:(e:object)=>void}} o
 * @returns {Promise<{version:string, changed:string[]}>}
 */
export async function applyUpdate({ server, dir, fetchImpl = fetch, log = () => {}, onlyExtra = false, expectVersion = null }) {
  const base = new URL('/yardimci/', server);
  const main = await getManifest(fetchImpl, new URL('manifest.json', base));
  if (!main.manifest) throw new Error(`Güncelleme listesi alınamadı (${main.status}).`);
  const manifest = main.manifest;
  if (expectVersion && manifest.version !== expectVersion) return { version: manifest.version, changed: [], skipped: true };
  // Ikinci liste (cekirdek disindaki dosyalar); ayni surumde degilse ya da yoksa atlanir
  let files = manifest.files;
  {
    const extra = await getManifest(fetchImpl, new URL('manifest-2.json', base), { core: false }).catch((e) => { throw new Error(`İkinci liste: ${e.message}`); });
    if (extra.manifest && extra.manifest.version === manifest.version) files = [...files, ...extra.manifest.files.filter((f) => !files.some((x) => x.name === f.name))];
  }
  if (onlyExtra) files = files.filter((f) => !CORE_FILES.includes(f.name));
  // 1) Hepsi indirilir ve dogrulanir; diske henuz bir sey yazilmaz
  const got = [];
  for (const f of files) {
    const r = await fetchImpl(new URL(f.name, base), { cache: 'no-store' });
    if (!r.ok) throw new Error(`${f.name} indirilemedi (${r.status}).`);
    const buf = Buffer.from(await r.arrayBuffer());
    const h = sha256(buf);
    if (h !== f.sha256) throw new Error(`${f.name} doğrulanamadı (SHA-256 tutmuyor); hiçbir dosya değiştirilmedi.`);
    got.push({ name: f.name, buf });
  }
  // 2) Degisenler yedeklenip yazilir
  const backup = path.join(dir, 'onceki');
  fs.mkdirSync(backup, { recursive: true });
  const changed = [];
  for (const { name, buf } of got) {
    const target = path.join(dir, name);
    if (path.dirname(path.resolve(target)) !== path.resolve(dir)) throw new Error(`${name} kurulum klasörünün dışına çıkıyor.`);
    let old = null;
    try { old = fs.readFileSync(target); } catch { /* yeni dosya */ }
    if (old && sha256(old) === sha256(buf)) continue;
    if (old) fs.writeFileSync(path.join(backup, name), old);
    fs.writeFileSync(`${target}.yeni`, buf);
    fs.renameSync(`${target}.yeni`, target);
    changed.push(name);
  }
  log({ olay: 'guncellendi', surum: manifest.version, degisen: changed });
  return { version: manifest.version, changed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.env.NERV_PC_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), 'NervPC');
  let server = process.argv[2];
  if (!server) {
    try { server = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).server; } catch { /* eslesmemis */ }
  }
  if (!server) { console.error('Nerv adresi bulunamadı: önce kur.bat ile eşleştir.'); process.exit(1); }
  fs.mkdirSync(dir, { recursive: true });
  applyUpdate({ server, dir })
    .then((r) => console.log(r.changed.length ? `Güncellendi: sürüm ${r.version} (${r.changed.join(', ')}).` : `Zaten güncel: sürüm ${r.version}.`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
