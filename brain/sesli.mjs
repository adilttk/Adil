// Sesli okuma: insan gibi konus. Yol, dosya adi, uzanti, komut metni, bayrak, kimlik, adres, karma (hash) ve kod sesli okunmaz;
// tarihler dogal okunur. Izin isteklerinde teknik ayrinti kartta kalir, seste tek kisa dogal soru sorulur (sablonla, model yok).
// Hem sayfa (her sesli cikti) hem testler kullanir.

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const EXT = 'mjs|cjs|js|ts|tsx|jsx|json|jsonc|md|txt|log|bat|cmd|ps1|sh|py|html?|css|scss|ya?ml|toml|ini|cfg|conf|env|vars|xml|csv|tsv|xlsx?|docx?|pptx?|pdf|png|jpe?g|gif|webp|svg|mp3|wav|mp4|zip|rar|7z|exe|msi|dll|lock|sql|db|java|kt|go|rs|rb|php|cs|cpp|c|h';
const FILE_RE = new RegExp(String.raw`(^|[\s(,"'“])[\w.-]*[\p{L}\d_-]\.(?:${EXT})(?=$|[\s),.;:!?"'”])`, 'giu');

/** Sesli okunacak metni temizler: teknik parcalar atilir, tarihler dogal okunur. */
export function forVoice(text) {
  let t = String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\b(?:https?|ftp):\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g, (m, d, mo, y) => (AYLAR[Number(mo) - 1] && Number(d) >= 1 && Number(d) <= 31 ? `${Number(d)} ${AYLAR[Number(mo) - 1]} ${y}` : m))
    .replace(/%[A-Z_]+%\S*/g, ' ')
    .replace(/\b[a-z]:[\\/][^\s,;)"'”]*/gi, ' ')
    .replace(/\\\\[^\s,;)]+/g, ' ')
    .replace(/(^|[\s(])(?:~|\.{1,2})?\/[\w.@/-]+/g, '$1 ')
    .replace(/[\w.@-]+(?:[\\/][\w.@-]+){2,}[\\/]?/g, ' ')
    .replace(/[\w@-]+[\\/][\w@-]*\.\w+/g, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi, ' ')
    .replace(/(^|\s)--?[a-z][\w-]*(?:=\S+)?/gi, '$1 ')
    .replace(FILE_RE, '$1 ')
    .replace(/\b\d{10,}\b/g, ' ')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?Z?)?\b/g, (m, y, mo, d, h, mi) => {
      const ay = AYLAR[Number(mo) - 1];
      if (!ay || Number(d) < 1 || Number(d) > 31) return ' ';
      return `${Number(d)} ${ay} ${y}${h ? ` saat ${h}.${mi}` : ''}`;
    })
    .replace(/[*_#>|{}<>[\]\\]/g, ' ');
  // Atilan parcalardan kalan bos ayiraclar ve parantezler
  t = t.replace(/\(\s*[,;:]?\s*\)/g, ' ')
    .replace(/\s+([,.;:!?…])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/(^|[.!?]\s*)[,;:]\s*/g, '$1')
    .replace(/[:,;]\s*([.!?]|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t;
}

// Bilinen klasor adlari (son klasor): seste dogal okunus
const KLASOR = {
  isler: 'İşler', işler: 'İşler', masaustu: 'Masaüstü', masaüstü: 'Masaüstü', desktop: 'Masaüstü', belgeler: 'Belgeler',
  documents: 'Belgeler', indirilenler: 'İndirilenler', downloads: 'İndirilenler', resimler: 'Resimler', pictures: 'Resimler',
  projeler: 'Projeler', nerv: 'Nerv', 'nerv-beyin': 'Nerv-Beyin', gorevler: 'Görevler', görevler: 'Görevler', raporlar: 'Raporlar',
};

/** Dosya yolundan "İşler klasöründe" gibi dogal yer; tanınmıyorsa "çalışma klasöründe". */
export function placeOf(p, { isFolder = false } = {}) {
  const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
  const dir = (isFolder ? parts.at(-1) : parts.at(-2)) || '';
  const name = KLASOR[dir.toLowerCase()] || KLASOR[dir.toLocaleLowerCase('tr')];
  return name ? `${name} klasöründe` : 'çalışma klasöründe';
}

const INSTALL_RE = /\b(npm|pnpm|yarn)\s+(i|install|add|ci)\b|\bpip3?\s+install\b|\bwinget\s+install\b|\bchoco\s+install\b|\bscoop\s+install\b|\bmsiexec\b|\binstall-(module|package)\b|\bapt(-get)?\s+install\b/i;
const DELETE_RE = /(^|[\s;&|])(rm|del|erase|rmdir|rd|remove-item|ri|unlink)\b/i;
const PUBLISH_RE = /\b(deploy|publish|release)\b|\bgit\s+push\b/i;
const SEND_RE = /\b(curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|scp|sftp|ftp|send-mailmessage|ssh)\b/i;

/** Tek bir izin istegi icin kisa, dogal Turkce soru (en cok ~10 kelime). */
export function approvalQuestion(a = {}) {
  const tool = String(a.tool || '');
  const detail = String(a.detail || '');
  const reason = String(a.reason || '');
  switch (tool) {
    case 'Write':
      if (/üzerine/i.test(reason)) return 'Bir dosyanın üstüne yazmam gerekiyor, yazayım mı?';
      return `${capital(placeOf(detail))} yeni bir dosya oluşturayım mı?`;
    case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return 'Bir dosyayı değiştireyim mi?';
    case 'Read': case 'Grep': case 'Glob': case 'LS': case 'NotebookRead':
      return 'Çalışma klasörü dışından bir dosyaya bakayım mı?';
    case 'WebFetch':
      return 'Bir web sayfasını açıp okuyayım mı?';
    case 'Bash': case 'PowerShell':
      if (DELETE_RE.test(detail)) return 'Bir dosyayı silmem isteniyor. Ekrandan bakıp onaylar mısın?';
      if (PUBLISH_RE.test(detail)) return 'Yeni sürümü yayınlayayım mı?';
      if (SEND_RE.test(detail)) return 'Dışarıya bir şey göndermem isteniyor, ekrandan onaylar mısın?';
      if (INSTALL_RE.test(detail)) return 'Bir program kurmam gerekiyor, kurayım mı?';
      return 'Bir komut çalıştırmam gerekiyor, çalıştırayım mı?';
    default:
      return 'Bir işlem için iznin gerekiyor, ekrana bakar mısın?';
  }
}

const capital = (s) => s.charAt(0).toLocaleUpperCase('tr') + s.slice(1);

/**
 * Yeni gelen izin istekleri icin tek sesli cumle. Birden cok izin bekliyorsa tek tek okunmaz.
 * @param {object[]} fresh  ilk kez duyurulacak istekler
 * @param {number} pending  bekleyen toplam istek
 */
export function approvalsSpeech(fresh = [], pending = fresh.length) {
  if (!fresh.length) return '';
  if (pending > 1 || fresh.length > 1) return `${Math.max(pending, fresh.length)} izin bekliyor, ekrana bakar mısın?`;
  return approvalQuestion(fresh[0]);
}
