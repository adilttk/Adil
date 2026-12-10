// Sayfayi dist/ klasorune derler: kod paketlenir, modeller ve yardimci dosyalar kopyalanir.
import { build } from 'esbuild';
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CORE_FILES, EXTRA_FILES } from '../desktop/guncelle.mjs';

const out = 'dist';
const BUILD = `${Date.now().toString(36)}-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 6)}`;
await rm(out, { recursive: true, force: true });
await mkdir(`${out}/vad`, { recursive: true });
await mkdir(`${out}/ort`, { recursive: true });

await build({
  entryPoints: ['web/src/app.js'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: ['safari16', 'chrome110'],
  outfile: `${out}/app.js`,
  logLevel: 'info',
  define: { __NERV_BUILD__: JSON.stringify(BUILD) },
});
// Kurulum sayfasi (/kur): girissiz, ayri kucuk paket
await build({ entryPoints: ['web/src/kur-page.js'], bundle: true, format: 'esm', minify: true, target: ['safari16', 'chrome110'], outfile: `${out}/kur.js`, logLevel: 'warning' });
await cp('web/kur.html', `${out}/kur.html`);
// Acik kalan sayfa yeni surumu buradan anlar ("Yeni surum hazir, yenile")
await writeFile(`${out}/surum.json`, JSON.stringify({ build: BUILD }));

await cp('web/index.html', `${out}/index.html`);
await cp('web/app.css', `${out}/app.css`);
await cp('web/static', out, { recursive: true });

const vad = 'node_modules/@ricky0123/vad-web/dist';
await cp(`${vad}/vad.worklet.bundle.min.js`, `${out}/vad/vad.worklet.bundle.min.js`);
await cp(`${vad}/silero_vad_v5.onnx`, `${out}/vad/silero_vad_v5.onnx`);

const ortDist = 'node_modules/onnxruntime-web/dist';
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) await cp(`${ortDist}/${f}`, `${out}/ort/${f}`);
// Yardimci guncellemesi: dosyalar Nerv'in kendi sitesinden SHA-256 listesiyle sunulur
await mkdir(`${out}/yardimci`, { recursive: true });
const helperVersion = (await readFile('desktop/nerv-pc.mjs', 'utf8')).match(/HELPER_VERSION = '([^']+)'/)[1];
// manifest.json yalnizca CORE_FILES (eski guncelleyicilerin tanidigi adlar); gerisi manifest-2.json'da
const entry = async (name) => {
  const buf = await readFile(`desktop/${name}`);
  await writeFile(`${out}/yardimci/${name}`, buf);
  return { name, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length };
};
const files = [];
for (const name of CORE_FILES) files.push(await entry(name));
const extra = [];
for (const name of EXTRA_FILES) extra.push(await entry(name));
await writeFile(`${out}/yardimci/manifest.json`, JSON.stringify({ version: helperVersion, files }, null, 2));
await writeFile(`${out}/yardimci/manifest-2.json`, JSON.stringify({ version: helperVersion, files: extra }, null, 2));
// Elle guncelleme betigi (sunucuda tek satirla): listede degil, yalnizca indirilir
await cp('desktop/elle-guncelle.ps1', `${out}/yardimci/elle-guncelle.ps1`);
console.log(`yardimci ${helperVersion}: ${files.length} + ${extra.length} dosya`);
console.log('dist hazir');
