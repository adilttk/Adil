// Cloudflare'da beynin kapisi. Sayfa dosyalari "assets" olarak sunulur,
// ayarlar ve hafiza tek bir Durable Object icinde (SQLite) durur.
import { DurableObject } from 'cloudflare:workers';
import { handle, getAgenda, runPendingResearch, summarizer } from '../brain/core.mjs';
import { syncDrive } from '../brain/drive.mjs';
import { tyCheck } from '../brain/trendyol.mjs';

export class NervStore extends DurableObject {
  async get(key) {
    return (await this.ctx.storage.get(key)) ?? null;
  }
  async set(key, value) {
    await this.ctx.storage.put(key, value);
  }
  async setIfNew(key, value) {
    if ((await this.ctx.storage.get(key)) !== undefined) return false;
    await this.ctx.storage.put(key, value);
    return true;
  }
  // Arastirma gibi uzun isler istegin disinda, alarmla calisir (alarm basina 15 dk'ya kadar)
  async schedule(ms) {
    await this.ctx.storage.setAlarm(Date.now() + ms);
  }
  async alarm() {
    await runPendingResearch({ get: (k) => this.get(k), set: (k, v) => this.set(k, v) });
  }
}

function storeFor(env) {
  const stub = env.STORE.get(env.STORE.idFromName('nerv'));
  return {
    get: (k) => stub.get(k),
    set: (k, v) => stub.set(k, v),
    setIfNew: (k, v) => stub.setIfNew(k, v),
    schedule: (ms) => stub.schedule(ms),
  };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    return handle(req, storeFor(env));
  },
  // Her sabah 07:00 (Istanbul) gunun gundemini hazirla ve Drive raporlarina bak
  async scheduled(event, env, ctx) {
    const store = storeFor(env);
    ctx.waitUntil((async () => {
      const config = await store.get('config');
      if (!config) return;
      // 10 dakikada bir: Trendyol'da yeni siparis / soru ve gonderilen urunlerin sonucu
      if (event.cron === '*/10 * * * *') { await tyCheck(store).catch((e) => console.error('trendyol:', e.message)); return; }
      if (config.anthropicKey) await getAgenda(store, config).catch((e) => console.error('gundem:', e));
      if ((await store.get('drive'))?.refreshToken) await syncDrive(store, summarizer(store, config), { force: true }).catch((e) => console.error('drive:', e.message));
    })());
  },
};
