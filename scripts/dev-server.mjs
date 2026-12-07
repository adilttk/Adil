// Yerel gelistirme sunucusu: dist/ dosyalarini ve beyni ayni adresten sunar.
// Hafiza .dev-store/ klasorunde dosya olarak tutulur.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { handle } from '../brain/core.mjs';

const PORT = Number(process.env.PORT || 8788);
const DIR = process.env.NERV_STORE_DIR || '.dev-store';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

await mkdir(DIR, { recursive: true });
const store = {
  get: async (k) => { try { return JSON.parse(await readFile(join(DIR, `${encodeURIComponent(k)}.json`), 'utf8')); } catch { return null; } },
  set: async (k, v) => { await writeFile(join(DIR, `${encodeURIComponent(k)}.json`), JSON.stringify(v)); },
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    const response = await handle(request, store);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    // Akisli cevaplar (NDJSON) parca parca iletilir
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    return res.end();
  }
  let path = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
  // Cloudflare gibi: uzantisiz adres (/kur) ayni adli .html dosyasina gider
  if (!extname(path)) path = `${path}.html`;
  try {
    const data = await readFile(join('dist', path));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('yok');
  }
}).listen(PORT, () => console.log(`Nerv yerel: http://localhost:${PORT}`));
