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
