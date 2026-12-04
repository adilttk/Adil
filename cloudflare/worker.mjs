// Cloudflare'da beynin kapisi. Sayfa dosyalari "assets" olarak sunulur,
// ayarlar ve hafiza tek bir Durable Object icinde (SQLite) durur.
import { DurableObject } from 'cloudflare:workers';
import { handle } from '../brain/core.mjs';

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
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const stub = env.STORE.get(env.STORE.idFromName('nerv'));
    const store = {
      get: (k) => stub.get(k),
      set: (k, v) => stub.set(k, v),
      setIfNew: (k, v) => stub.setIfNew(k, v),
    };
    return handle(req, store);
  },
};
