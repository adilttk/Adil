// Hizli yol: modele gitmeden, kuralla anlik cevaplanan kisa sozler.
// Saat, tarih, gun, selam ve ayarlari acma. Kopru modunda da once buraya bakilir.

const norm = (s) => String(s || '')
  .toLocaleLowerCase('tr')
  .replace(/(^|[^\p{L}])(n[eöéä]r[vfwb][\p{L}]*|merv|nörf|nerf)(?=$|[^\p{L}])/gu, ' ')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const TIME_RE = /^(şu an |şimdi )?saat (kaç|kaçta|ne|nedir)( oldu| acaba)?$|^kaç oldu saat$/u;
const DATE_RE = /^(bugün )?(ayın kaçı|tarih ne|tarih kaç|bugünün tarihi( ne)?|hangi tarih(teyiz)?|bugün ne(?:yin)? tarihi)( bugün)?$/u;
const DAY_RE = /^(bugün )?(günlerden ne|hangi gün(deyiz)?|ne günü|bugün ne gün)( bugün)?$/u;
const GREET_RE = /^(merhaba|selam|selamlar|günaydın|iyi akşamlar|iyi geceler|iyi günler|tünaydın|hey|alo)( nerv)?$/u;
const SETTINGS_RE = /^(ayarlar[ıi]? (aç|göster)|ayarlara (git|gir|geç))$/u;

function trNow(now) {
  // Turkiye saati (UTC+3, yaz saati yok)
  const d = new Date(now.getTime() + 3 * 3600_000);
  return {
    hh: String(d.getUTCHours()).padStart(2, '0'),
    mm: String(d.getUTCMinutes()).padStart(2, '0'),
    h: d.getUTCHours(),
    day: d.getUTCDate(),
    month: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'][d.getUTCMonth()],
    year: d.getUTCFullYear(),
    weekday: ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'][d.getUTCDay()],
  };
}

/**
 * Soz hizli yoldan cevaplanabiliyorsa { reply, actions } doner, yoksa null.
 * @param {string} text
 * @param {Date} [now]
 */
export function fastReply(text, now = new Date()) {
  const t = norm(text);
  // Yalnizca "Nerv": seslenme. Kisa cevap, ardindan Nerv demeden devam edilebilir.
  if (!t) return String(text || '').trim() ? { reply: 'Dinliyorum.', actions: [], greet: true } : null;
  if (t.split(' ').length > 6) return null;
  const n = trNow(now);
  if (TIME_RE.test(t)) return { reply: `Saat ${n.hh}.${n.mm}.`, actions: [] };
  if (DATE_RE.test(t)) return { reply: `Bugün ${n.day} ${n.month} ${n.year}, ${n.weekday}.`, actions: [] };
  if (DAY_RE.test(t)) return { reply: `Bugün ${n.weekday}, ${n.day} ${n.month}.`, actions: [] };
  if (GREET_RE.test(t)) {
    const g = /günaydın/.test(t) ? 'Günaydın' : /iyi akşamlar/.test(t) ? 'İyi akşamlar' : /iyi geceler/.test(t) ? 'İyi geceler' : n.h < 11 && n.h >= 5 ? 'Günaydın' : 'Merhaba';
    return { reply: `${g}, dinliyorum.`, actions: [], greet: true };
  }
  if (SETTINGS_RE.test(t)) return { reply: 'Ayarları açtım.', actions: [{ type: 'settings' }] };
  return null;
}
