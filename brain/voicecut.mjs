// Sesli cevap siniri. Iki kip var (Ayarlar > Cevap uzunlugu):
//  tam  (varsayilan): cevabin tamami okunur; yalniz cok uzun metinde (~1,5 dk) durur, gerisi "devam et" ile.
//  kisa: en cok 2 kisa cumle (~30 kelime), fazlasi yazili kalir.
// Hem sunucu (beyin, kopru) hem sayfa ayni kurali kullanir; Adil konusunca Nerv yine susar (kesme).

export const VOICE_MAX_SENTENCES = 2;
export const VOICE_MAX_WORDS = 30;
export const ANSWER_LENGTHS = ['tam', 'kisa'];
export const DEFAULT_ANSWER_LENGTH = 'tam';
const LIMITS = {
  kisa: { maxSentences: VOICE_MAX_SENTENCES, maxWords: VOICE_MAX_WORDS },
  tam: { maxSentences: 16, maxWords: 220 },
};
/** Kipe gore sesli okuma siniri. Bilinmeyen kip "tam" sayilir. */
export function voiceLimits(mode) {
  return LIMITS[mode] || LIMITS[DEFAULT_ANSWER_LENGTH];
}

/** Sesli okunmayacak kisimlar: kod bloklari, liste satirlari, yollar, adresler, tablo satirlari. */
export function speakable(text) {
  return String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .split(/\n+/)
    .filter((l) => !/^\s*([-*•]\s|\d+[.)]\s|\||#|>)/.test(l))
    .join(' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\b[a-z]:\\[^\s,;)]*/gi, ' ')
    .replace(/(^|\s)(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sentencesOf(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  // Cumle sonu: nokta/soru/unlem ardindan bosluk ya da metin sonu ("README.md" bolunmez)
  return t.split(/(?<=[.!?…])\s+/).map((s) => s.trim()).filter(Boolean);
}

const words = (s) => s.split(/\s+/).filter(Boolean).length;

/**
 * Metni sesli kisim ve kalan olarak ayirir.
 * @returns {{say:string, more:string}}
 */
export function voiceCut(text, { maxSentences = VOICE_MAX_SENTENCES, maxWords = VOICE_MAX_WORDS } = {}) {
  const long = maxWords > VOICE_MAX_WORDS;
  const parts = sentencesOf(text);
  const say = [];
  let n = 0;
  let i = 0;
  for (; i < parts.length && say.length < maxSentences; i++) {
    const w = words(parts[i]);
    if (say.length && n + w > maxWords) break;
    if (!say.length && w > maxWords + (long ? 40 : 8)) {
      // tek cumle bile cok uzun: kelime sinirinda kes
      say.push(`${parts[i].split(/\s+/).slice(0, maxWords).join(' ').replace(/[,;:]$/, '')}…`);
      i += 1;
      break;
    }
    say.push(parts[i]);
    n += w;
  }
  return { say: say.join(' '), more: parts.slice(i).join(' ') };
}

/**
 * Akista gelen cumleleri sinirla okuyan sayac (sayfa tarafi). add(metin) okunacak kismi dondurur, gerisini saklar.
 */
export function voiceLimiter(opts = {}) {
  let spoken = '';
  let held = '';
  let full = false;
  return {
    add(text) {
      if (full) { held += ` ${text}`; return ''; }
      const all = `${spoken} ${text}`.trim();
      const { say, more } = voiceCut(all, opts);
      const add = say.slice(spoken.length).trim();
      spoken = say;
      if (more) { full = true; held += ` ${more}`; }
      return add;
    },
    get held() { return held.trim(); },
    get full() { return full; },
  };
}

export const DETAIL_RE = /(?:^|[^\p{L}])(devam\s+et|devam\s+(?:oku|anlat)|detay(?:lar[ıi])?\s*(?:ver|anlat|oku|s[öo]yle)|devam[ıi]n[ıi]\s+(?:oku|anlat|s[öo]yle)|ayr[ıi]nt[ıi](?:lar[ıi]|y[ıi])?\s*(?:ver|anlat|oku|s[öo]yle)|hepsini\s+oku|tamam[ıi]n[ıi]\s+oku|uzun\s+anlat)(?=$|[^\p{L}])/iu;
