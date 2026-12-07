// Konusma sirasi kurallari: hangi ses parcasi Adil'indir, hangisi Nerv'in kendi sesi?
// Tarayicidan ve Node testlerinden bagimsiz, saf fonksiyonlar.

/** Nerv sustuktan sonra bu kadar sure icinde baslayan ses, hoparlorden gelen yanki sayilir. */
export const ECHO_TAIL_MS = 1000;

/** Soz kesmek icin Nerv konusurken gereken kesintisiz konusma suresi. */
export const BARGE_MS = 700;

/**
 * Bu ses parcasi Nerv'in kendi sesi mi (sunucuya gonderilmemeli mi)?
 * @param {{segStart:number, speaking:boolean, speakingEndedAt:number, barged:boolean}} s
 */
export function isOwnVoice({ segStart, speaking, speakingEndedAt, barged }) {
  if (barged) return false; // Adil gercekten araya girdi; bu parca onun
  if (speaking) return true; // Nerv hala konusuyor
  return segStart <= speakingEndedAt + ECHO_TAIL_MS; // konusurken ya da hemen sonra basladi
}

/**
 * Konusma bitisi icin beklenen sessizlik (ms), uyarlanir:
 * - kisa komutlar ("Nerv saat kac") hizli biter: taban (~500 ms)
 * - uzun anlatimda dusunme duraklamalari bolmesin: +250 ms
 * - son dakikalarda soz bolundugu goruldukce (splits) her biri +100 ms, en cok 900 ms
 * @param {{speechMs:number, splits?:number, base?:number}} o
 */
export const END_SILENCE = { fast: 450, normal: 550, patient: 800 };
export function endSilenceMs({ speechMs, splits = 0, base = END_SILENCE.normal }) {
  let ms = base;
  if (speechMs > 2500) ms += 250;
  ms += Math.min(3, splits) * 100;
  return Math.min(900, ms);
}

/**
 * Bolunme takibi: bir parca bittikten hemen sonra (< 900 ms) yeni konusma baslarsa
 * Adil cumlesini bitirmemis demektir. Zamanla unutulur (10 dk).
 */
export function splitTracker(now = () => Date.now()) {
  let hits = [];
  let lastEnd = null;
  return {
    end() { lastEnd = now(); },
    start() {
      const t = now();
      if (lastEnd !== null && t - lastEnd < 900) hits.push(t);
      lastEnd = null;
    },
    get count() {
      const t = now();
      hits = hits.filter((h) => t - h < 600_000);
      return hits.length;
    },
  };
}

/**
 * Parcanin sonundaki sessizligi kirpar (VAD bekleme suresi kadar sessizlik gonderilmesin).
 * Sonda ~150 ms pay birakir. 16 kHz, 10 ms'lik pencerelerle enerji olcer.
 */
export function trimTail(audio, rate = 16000, keepMs = 150) {
  const win = Math.round(rate / 100);
  let peak = 0;
  for (let i = 0; i < audio.length; i++) { const a = Math.abs(audio[i]); if (a > peak) peak = a; }
  if (peak < 1e-4) return audio;
  const floor = peak * 0.06;
  let end = audio.length;
  while (end - win > 0) {
    let s = 0;
    for (let i = end - win; i < end; i++) s += audio[i] * audio[i];
    if (Math.sqrt(s / win) > floor) break;
    end -= win;
  }
  const cut = Math.min(audio.length, end + Math.round((rate * keepMs) / 1000));
  return cut < audio.length ? audio.subarray(0, cut) : audio;
}

/** Kesme hassasiyeti: Nerv okurken onu susturmak icin gereken konusma olasiligi ve kesintisiz sure. */
export const BARGE_LEVELS = {
  dusuk: { prob: 0.9, ms: 1000 }, // zor kesilir (varsayilan): tir, motor, televizyon kesmez
  orta: { prob: 0.8, ms: 800 },
  yuksek: { prob: 0.65, ms: 500 },
  kulaklik: { prob: 0.6, ms: 400 }, // kulaklik modu: yanki yok, ses kontrolu yapilmadan hemen keser
};

/**
 * Bir ses karesinin enerjisi cogunlukla alcak frekansta mi (motor, tir ugultusu)?
 * Birinci fark (basit yuksek geciren) enerjisinin toplam enerjiye orani; 100 Hz ugultuda ~0.002, konusmada ~0.05+.
 */
export function isLowRumble(frame) {
  let e = 0;
  let d = 0;
  for (let i = 1; i < frame.length; i++) {
    e += frame[i] * frame[i];
    const x = frame[i] - frame[i - 1];
    d += x * x;
  }
  if (e < 1e-7) return true; // sessizlik
  return d / e < 0.02;
}

/**
 * Nerv okurken gelen kareleri izler; yeterince uzun ve net konusma olunca bir kez true doner.
 * Kisa bir dusus sayaci sifirlamaz, belirgin dusus ya da ugultu sifirlar.
 */
export function bargeTracker(level = 'dusuk') {
  const cfg = BARGE_LEVELS[level] || BARGE_LEVELS.dusuk;
  let run = 0;
  let fired = false;
  return {
    push(prob, frameMs, rumble = false) {
      if (fired) return false;
      if (rumble || prob < cfg.prob - 0.2) { run = 0; return false; }
      if (prob >= cfg.prob) run += frameMs;
      if (run >= cfg.ms) { fired = true; return true; }
      return false;
    },
    reset() { run = 0; fired = false; },
  };
}
