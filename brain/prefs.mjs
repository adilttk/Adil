// Cihazlar arasinda esitlenen tercihler (tema, dinleme ayarlari...).
// Cihaza ozel olanlar (ses profili, esik, kulaklik, ekranlar, mikrofon) burada YOK; onlar cihazda kalir.

/** Izinli anahtarlar ve gecerli degerleri. Bilinmeyen anahtar ya da deger sessizce atilir. */
export const PREF_SCHEMA = {
  theme: ['enerji', 'gunduz', 'sade'],
  journal: 'bool',
  bargeIn: 'bool',
  bargeLevel: ['dusuk', 'orta', 'yuksek'],
  noWake: 'bool',
  endPace: ['fast', 'normal', 'patient'],
  tone: 'bool',
  hideEmpty: 'bool',
  rate: 'rate',
  answerLength: ['tam', 'kisa'],
};

export function cleanPrefs(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, rule] of Object.entries(PREF_SCHEMA)) {
    if (!(k in input)) continue;
    const v = input[k];
    if (rule === 'bool' && typeof v === 'boolean') out[k] = v;
    else if (rule === 'rate' && typeof v === 'number' && v >= 0.8 && v <= 1.4) out[k] = Math.round(v * 100) / 100;
    else if (Array.isArray(rule) && rule.includes(v)) out[k] = v;
  }
  return out;
}

export async function getPrefs(store) {
  const p = (await store.get('prefs')) || {};
  return { prefs: cleanPrefs(p), at: p.at || 0 };
}

/** Gelen tercihleri mevcutlarla birlestirir. */
export async function savePrefs(store, input) {
  const cur = (await store.get('prefs')) || {};
  const next = { ...cleanPrefs(cur), ...cleanPrefs(input), at: Date.now() };
  await store.set('prefs', next);
  return { prefs: cleanPrefs(next), at: next.at };
}
