// Kullanicinin gordugu kisa yazilar ve saf yardimcilar: hatalar, surum, yenilikler, ayar arama.
// Tarayicidan bagimsiz (Node testlerinde de calisir).

export const VERSION = '1.3.1';
/** Ana ekranda bir kez, Ayarlar'da her zaman gorunen tek satir. */
export const NEWS = 'Telefona uygulama gibi kur (adres/kur) ve onayları bildirim olarak al; "Nerv, kendini geliştir" ile konuşarak geliştirme.';

export const THEMES = [
  { id: 'enerji', name: 'Enerji', hint: 'Canlı mavi, turuncu vurgu' },
  { id: 'gunduz', name: 'Gündüz', hint: 'Açık zemin, lacivert' },
  { id: 'sade', name: 'Sade', hint: 'Büyük yazı, tek renk' },
];

/** Hata icin tek cumle: ne oldu, ne yapmali. */
export function friendlyError(err) {
  const m = String(err?.message || '');
  const st = err?.status;
  if (st === 0 && /zaman/i.test(m)) return 'Cevap gecikti; internetini kontrol edip tekrar söyle.';
  if (st === 0 || (err?.name === 'TypeError' && /fetch|network/i.test(m))) return 'İnternete ulaşamadım; bağlantını kontrol edip tekrar söyle.';
  if (st === 429 || /\b429\b|rate.?limit/i.test(m)) return 'Çok sık istek gitti; birkaç saniye bekleyip tekrar söyle.';
  if (/groq/i.test(m) && /\b401\b|invalid.?api.?key/i.test(m)) return 'Groq anahtarı geçersiz; Ayarlar › Hesap ve cihaz bölümünden çıkıp yeni anahtarla kur.';
  if (/anthropic|claude/i.test(m) && /\b401\b|invalid.?x?-?api.?key/i.test(m)) return 'Claude anahtarı geçersiz; Ayarlar › Hesap ve cihaz bölümünden çıkıp yeni anahtarla kur.';
  // Sunucunun kendi Turkce, kisa hata cumlesi zaten ne yapilacagini soyluyor
  if (m && m.length <= 160 && /[çğıöşüÇĞİÖŞÜ]/.test(m) && !/Ayrıntı:/.test(m)) return m;
  if (st >= 500) return 'Nerv sunucusu şu an cevap veremedi; birkaç saniye sonra tekrar söyle.';
  return 'Bir şey ters gitti; tekrar söyle, sürerse sayfayı yenile.';
}

const fold = (s) => String(s || '').toLocaleLowerCase('tr')
  .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u');

/** Ayar arama: her kelime (Turkce harfler katlanarak) metinde geciyor mu? */
export function matchesQuery(text, query) {
  const q = fold(query).split(/\s+/).filter(Boolean);
  if (!q.length) return true;
  const t = fold(text);
  return q.every((w) => t.includes(w));
}

/** Ust satir: bagli makine · mod · guven. b: /api/bridge cevabi (ya da null). */
export function stateLine(b) {
  if (!b || !b.paired) return { on: false, text: 'Bilgisayar bağlı değil · Nerv cevaplıyor' };
  const dev = b.device || 'Bilgisayar';
  const where = b.online ? `${dev} bağlı` : `${dev} çevrimdışı`;
  const mode = b.settings?.mode && b.online ? 'Köprü modu' : 'Nerv modu';
  const trust = b.work ? (b.trust === 'rahat' ? 'Rahat' : 'Dikkatli') : 'Salt okunur';
  return { on: !!b.online, text: `${where} · ${mode} · ${trust}` };
}

/** Surum karsilastirma: "1.0.2" > "1.0.1" (desktop/guncelle.mjs ile ayni kural). */
export function newer(a, b) {
  const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

/** Acilista beyne ulasilamazsa ekranda yazan neden. */
export function bootError(e) {
  if (!e?.status) return globalThis.navigator?.onLine === false ? 'İnternet bağlantısı yok. Bağlanınca "Tekrar dene"ye bas.' : `Beyne ulaşılamadı (bağlantı kurulamadı). ${e?.message || ''} "Tekrar dene"ye bas.`.trim();
  if (e.code === 'kota') return e.message;
  if (e.code === 'json-degil') return 'Sunucudan beklenmeyen bir cevap geldi; eski sürüm önbellekte olabilir. Sayfayı yenile.';
  return `Sunucu hata verdi (${e.status}): ${e.message}`;
}
