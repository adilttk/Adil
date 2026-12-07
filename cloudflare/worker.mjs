// Cloudflare'da beynin kapisi. Sayfa dosyalari "assets" olarak sunulur (ucretsiz, sinirsiz),
// ayarlar ve hafiza tek bir Durable Object icinde (SQLite) durur.
//
// ONEMLI (ucretsiz plan): Durable Object'e yapilan HER cagri (stub.get, stub.set ...) ayri bir istek sayilir
// ve gunluk sinir 100.000'dir. Bu yuzden /api istegi butunuyle Durable Object'in ICINDE islenir:
// bir sayfa/yardimci istegi = tek Durable Object istegi. Depo islemleri nesnenin kendi deposuna yereldir.
// Belge: https://developers.cloudflare.com/durable-objects/platform/pricing/ (2026-12-07'de okundu)
import { DurableObject } from 'cloudflare:workers';
import { handle, getAgenda, runPendingResearch, summarizer } from '../brain/core.mjs';
import { syncDrive } from '../brain/drive.mjs';
import { tyCheck } from '../brain/trendyol.mjs';
import { setPollHold } from '../brain/devices.mjs';
import { quotaResponse } from '../brain/kota.mjs';

// Eski yardimcilar (2 sn'de bir soran) da en az 10 sn bekletilir; yeniler ?wait=25 ile 25 sn bekler
setPollHold(10_000);

/** Durable Object'in kendi deposu (yerel; ek istek sayilmaz). */
export function localStore(ctx) {
  return {
    get: async (k) => (await ctx.storage.get(k)) ?? null,
    set: async (k, v) => { await ctx.storage.put(k, v); },
    setIfNew: async (k, v) => {
      if ((await ctx.storage.get(k)) !== undefined) return false;
      await ctx.storage.put(k, v);
      return true;
    },
    // Arastirma gibi uzun isler istegin disinda, alarmla calisir (alarm basina 15 dk'ya kadar)
    schedule: async (ms) => { await ctx.storage.setAlarm(Date.now() + ms); },
  };
}

export class NervStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = localStore(ctx);
  }
  /** Tum /api istekleri burada islenir. */
  async fetch(req) {
    return handle(req, this.store);
  }
  async alarm() {
    await runPendingResearch(this.store);
  }
  /** Zamanlanmis isler de nesnenin icinde: cron basina tek istek. */
  async cron(name) {
    const store = this.store;
    const config = await store.get('config');
    if (!config) return;
    // 10 dakikada bir: Trendyol'da yeni siparis / soru ve gonderilen urunlerin sonucu
    if (name === '*/10 * * * *') { await tyCheck(store).catch((e) => console.error('trendyol:', e.message)); return; }
    if (config.anthropicKey) await getAgenda(store, config).catch((e) => console.error('gundem:', e));
    if ((await store.get('drive'))?.refreshToken) await syncDrive(store, summarizer(store, config), { force: true }).catch((e) => console.error('drive:', e.message));
  }
}

const stubFor = (env) => env.STORE.get(env.STORE.idFromName('nerv'));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await stubFor(env).fetch(req);
    } catch (e) {
      return quotaResponse(e);
    }
  },
  // Her sabah 07:00 (Istanbul) gunun gundemi ve Drive; 10 dakikada bir Trendyol
  async scheduled(event, env, ctx) {
    ctx.waitUntil(stubFor(env).cron(event.cron).catch((e) => console.error('cron:', e.message)));
  },
};
