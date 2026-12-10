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

/** Sunucudaki listeyi dogrular: bilinen isimler, 64 haneli ozet. */
export function checkManifest(m) {
  if (!m || typeof m !== 'object' || typeof m.version !== 'string' || !Array.isArray(m.files)) throw new Error('Güncelleme listesi bozuk.');
  for (const f of m.files) {
    if (!HELPER_FILES.includes(f.name)) throw new Error(`Listede bilinmeyen dosya var: ${String(f.name).slice(0, 40)}`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256)) throw new Error(`${f.name} için özet bozuk.`);
  }
  if (!m.files.some((f) => f.name === 'nerv-pc.mjs')) throw new Error('Güncelleme listesinde yardımcı yok.');
  return m;
}

/**
 * Guncellemeyi indirir, dogrular, yazar.
 * @param {{server:string, dir:string, fetchImpl?:typeof fetch, log?:(e:object)=>void}} o
 * @returns {Promise<{version:string, changed:string[]}>}
 */
export async function applyUpdate({ server, dir, fetchImpl = fetch, log = () => {} }) {
  const base = new URL('/yardimci/', server);
  const res = await fetchImpl(new URL('manifest.json', base), { cache: 'no-store' });
  if (!res.ok) throw new Error(`Güncelleme listesi alınamadı (${res.status}).`);
  const manifest = checkManifest(await res.json());
  // 1) Hepsi indirilir ve dogrulanir; diske henuz bir sey yazilmaz
  const got = [];
  for (const f of manifest.files) {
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
