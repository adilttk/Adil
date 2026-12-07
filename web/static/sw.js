// Nerv service worker: buyuk modelleri (ses algilama, ses tanima, onnx motoru) telefonda kalici tutar.
// Sayfa dosyalari once agdan alinir (guncel kalsin), ag yoksa onbellekten. /api/ asla onbellege alinmaz.
const MODELS = 'nerv-modeller-v1'; // modeller degisirse surumu artir
const PAGE = 'nerv-sayfa-v1';
const MODEL_RE = /^\/(ort\/|vad\/|speaker\.onnx$)/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![MODELS, PAGE].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/surum.json') return;
  if (MODEL_RE.test(url.pathname)) {
    // Modeller: once onbellek
    e.respondWith((async () => {
      const cache = await caches.open(MODELS);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok && res.status === 200) cache.put(e.request, res.clone());
      return res;
    })());
    return;
  }
  // Sayfa: once ag, olmazsa onbellek
  e.respondWith((async () => {
    const cache = await caches.open(PAGE);
    try {
      const res = await fetch(e.request);
      if (res.ok && res.status === 200) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(e.request);
      if (hit) return hit;
      throw err;
    }
  })());
});

// ---- Bildirimler (Web Push) ----------------------------------------------------------------
// Icerik sunucuda sifrelenir, tarayici cozer. Her push gorunur bir bildirim olarak gosterilir (iPhone bunu ister).
// iPhone'da bildirim dugmeleri yok: dokununca Nerv ilgili ekranda (ör. onay ekrani) acilir.
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : '' }; }
  const url = typeof m.url === 'string' && m.url.startsWith('/') && !m.url.startsWith('//') ? m.url : '/';
  e.waitUntil(self.registration.showNotification(m.title || 'Nerv', {
    body: m.body || '',
    tag: m.tag || 'nerv',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    lang: 'tr',
    data: { url },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      await w.focus();
      // Acik sayfa yeniden yuklenmeden ilgili ekrani acar
      w.postMessage({ type: 'nerv-open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
