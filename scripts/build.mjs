// Sayfayi dist/ klasorune derler: kod paketlenir, modeller ve yardimci dosyalar kopyalanir.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

const out = 'dist';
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
});

await cp('web/index.html', `${out}/index.html`);
await cp('web/app.css', `${out}/app.css`);
await cp('web/static', out, { recursive: true });

const vad = 'node_modules/@ricky0123/vad-web/dist';
await cp(`${vad}/vad.worklet.bundle.min.js`, `${out}/vad/vad.worklet.bundle.min.js`);
await cp(`${vad}/silero_vad_v5.onnx`, `${out}/vad/silero_vad_v5.onnx`);

const ortDist = 'node_modules/onnxruntime-web/dist';
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) await cp(`${ortDist}/${f}`, `${out}/ort/${f}`);
console.log('dist hazir');
