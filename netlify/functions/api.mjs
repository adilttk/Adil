// Netlify'da beynin kapisi. Ayarlar ve hafiza Netlify Blobs'ta durur.
import { getStore } from '@netlify/blobs';
import { handle } from '../../brain/core.mjs';

export default async (req) => {
  const blobs = getStore({ name: 'nerv', consistency: 'strong' });
  const store = {
    get: (key) => blobs.get(key, { type: 'json' }),
    set: async (key, value) => {
      await blobs.setJSON(key, value);
    },
    setIfNew: async (key, value) => (await blobs.setJSON(key, value, { onlyIfNew: true })).modified,
  };
  return handle(req, store);
};

export const config = {
  path: '/api/*',
  // Sifre denemelerini ve kotu niyetli kullanimi sinirlar
  rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ['ip', 'domain'] },
};
