// Nerv'in agzi: dogal ses (sunucudan cumle cumle mp3) ya da cihazin kendi Turkce sesi.
// iPhone, sesi yalnizca dokunusla "acilmis" bir audio ogesinden calar; bu yuzden tek oge yeniden kullanilir.

// 0,1 sn sessiz WAV: dokunusta calinarak audio ogesinin kilidi acilir
function silentWav() {
  const n = 800; // 8 kHz'de 0,1 sn
  const b = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true);
  b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
  let bin = '';
  new Uint8Array(b.buffer).forEach((x) => { bin += String.fromCharCode(x); });
  return `data:audio/wav;base64,${btoa(bin)}`;
}

const BACKOFF_MS = 10 * 60 * 1000; // dogal ses hata verirse bu sure cihaz sesi kullanilir

/** Cihazdaki Turkce seslerden en dogalini secer (Edge "Natural", iOS "Gelismis/Premium"). */
export function rankVoices(voices) {
  const score = (v) => (/natural/i.test(v.name) ? 50 : 0) + (/premium/i.test(v.name) ? 40 : 0) + (/enhanced|geli[sş]mi[sş]|geli[sş]tirilmi[sş]/i.test(v.name) ? 30 : 0) + (/online/i.test(v.name) ? 10 : 0) + (/^google/i.test(v.name) ? 20 : 0) + (v.localService === false ? 3 : 0);
  return voices
    .filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('tr'))
    .sort((a, b) => score(b) - score(a));
}

/** Metni sesli okunacak cumlelere boler (cok kisa parcalar birlestirilir). */
export function splitSentences(text) {
  const raw = String(text || '').match(/[^.!?…]+[.!?…]*\s*/g) || [String(text || '')];
  const out = [];
  for (const s of raw.map((x) => x.trim()).filter(Boolean)) {
    if (out.length && (out[out.length - 1].length < 25 || s.length < 12) && out[out.length - 1].length + s.length < 220) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out.length ? out : [String(text || '').trim()];
}

/**
 * @param {{fetchTts:(text:string, voice?:string)=>Promise<Response>, log:(kind:string, text:string)=>void}} deps
 */
/** Cihaz sesi bu surede baslamazsa (iOS sessizce reddetti) "Sesli oku" dugmesi gosterilir. */
export const BLOCK_CHECK_MS = 3500;

export function createMouth(deps) {
  const audio = typeof Audio === 'function' ? new Audio() : null;
  if (audio) { audio.preload = 'auto'; audio.setAttribute('playsinline', ''); }
  const cache = new Map(); // "ses|metin" -> blob adresi
  const pending = new Map(); // ayni anda ayni cumle iki kez istenmesin
  let cfg = { cloud: false, voice: '', rate: 1, deviceVoice: '' };
  let backoffUntil = 0;
  let token = 0; // cancel() her cagrildiginda artar
  let device = null;
  let startCb = null; // bir sonraki gercek ses baslangicinda bir kez cagrilir
  const fireStart = () => { deps.onStarted?.(); const f = startCb; startCb = null; f?.(); };

  const hasSynth = typeof speechSynthesis !== 'undefined';
  function pickDevice() {
    if (!hasSynth) return null;
    const list = rankVoices(speechSynthesis.getVoices());
    device = list.find((v) => v.name === cfg.deviceVoice) || list[0] || null;
    return device;
  }
  if (hasSynth) {
    pickDevice();
    speechSynthesis.addEventListener?.('voiceschanged', pickDevice);
  }

  const cloudOn = () => cfg.cloud && audio && Date.now() > backoffUntil;
  const keyOf = (text) => `${cfg.voice}|${text}`;

  async function load(text) {
    const k = keyOf(text);
    if (cache.has(k)) return cache.get(k);
    if (pending.has(k)) return pending.get(k);
    const p = (async () => {
      const res = await deps.fetchTts(text, cfg.voice);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        const err = new Error(j.error || `ses ${res.status}`);
        err.fallback = j.fallback !== false;
        throw err;
      }
      const url = URL.createObjectURL(await res.blob());
      cache.set(k, url);
      if (cache.size > 80) { const [old, u] = cache.entries().next().value; cache.delete(old); URL.revokeObjectURL(u); }
      return url;
    })().finally(() => pending.delete(k));
    pending.set(k, p);
    return p;
  }

  function playUrl(url, my) {
    return new Promise((resolve) => {
      if (my !== token) return resolve('cancelled');
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearInterval(watch); audio.onended = audio.onerror = audio.onpause = null; resolve(r); };
      // Bitis olayi gelmezse takilma: sure + 2 sn
      const started = Date.now();
      const watch = setInterval(() => {
        if (my !== token) return finish('cancelled');
        const dur = Number.isFinite(audio.duration) ? audio.duration * 1000 / (audio.playbackRate || 1) : 15000;
        if (Date.now() - started > dur + 2500) finish('done');
      }, 250);
      audio.onplaying = fireStart;
      audio.onended = () => finish('done');
      audio.onerror = () => finish('error');
      audio.onpause = () => { if (my !== token || audio.ended) finish(my !== token ? 'cancelled' : 'done'); };
      audio.src = url;
      audio.playbackRate = cfg.rate;
      audio.preservesPitch = true;
      audio.play().catch((e) => {
        // iOS: dokunus olmadan (ornegin dakikalar sonra gelen kopru cevabi) calma reddedilir
        if (e?.name === 'NotAllowedError') deps.onBlocked?.('audio');
        finish('error');
      });
    });
  }

  function speakDevice(text, my) {
    return new Promise((resolve) => {
      if (!hasSynth) return resolve('error');
      if (my !== token) return resolve('cancelled');
      if (!device) pickDevice();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'tr-TR';
      if (device) u.voice = device;
      u.rate = Math.min(2, 1.05 * cfg.rate);
      let finished = false;
      // iOS bitis olayini gondermezse dinleme takili kalmasin
      const guard = setTimeout(() => end('done'), Math.min(15000, 3000 + text.length * 100));
      const end = (r) => { if (finished) return; finished = true; clearTimeout(guard); clearTimeout(silentCheck); resolve(my !== token ? 'cancelled' : r); };
      // iOS reddederse speak() hata vermez, sessizce hic baslamaz: 3 sn'de baslamadiysa engellendi say
      let began = false;
      const silentCheck = setTimeout(() => {
        if (began || finished) return;
        deps.onBlocked?.('device');
        // Bekleme (15 sn'ye kadar) Nerv'i sagir birakir: hemen birak, dinleme geri acilsin
        try { speechSynthesis.cancel(); } catch { /* yok */ }
        end('blocked');
      }, BLOCK_CHECK_MS);
      u.onstart = () => { began = true; clearTimeout(silentCheck); fireStart(); };
      u.onend = () => end('done');
      u.onerror = (ev) => {
        if (ev?.error && ev.error !== 'interrupted' && ev.error !== 'canceled') deps.log('err', `Sesli okuma çalışmadı (${ev.error}). Telefonun sessiz tuşunu ve ses düzeyini kontrol et.`);
        end(ev?.error === 'interrupted' || ev?.error === 'canceled' ? 'cancelled' : 'error');
      };
      try { speechSynthesis.resume(); } catch { /* yok */ }
      speechSynthesis.speak(u);
    });
  }

  return {
    configure(next) {
      const voiceChanged = next.voice !== undefined && next.voice !== cfg.voice;
      cfg = { ...cfg, ...next };
      if (voiceChanged || next.cloud) backoffUntil = 0;
      if (next.deviceVoice !== undefined) pickDevice();
    },
    get config() { return { ...cfg }; },
    get deviceVoice() { return device || pickDevice(); },
    deviceVoices: () => (hasSynth ? rankVoices(speechSynthesis.getVoices()) : []),
    /** Su an hangi yol kullaniliyor: 'dogal' ya da 'cihaz'. */
    get mode() { return cloudOn() ? 'dogal' : 'cihaz'; },
    /** Dokunusla cagrilir: iPhone'da audio ogesi ve konusma motorunun kilidini acar. */
    unlock() {
      if (audio && !audio.dataset?.unlocked) {
        audio.src = silentWav();
        audio.volume = 1;
        audio.play().then(() => { audio.dataset.unlocked = '1'; }).catch(() => {});
      }
      if (hasSynth) {
        try { speechSynthesis.cancel(); speechSynthesis.resume(); } catch { /* yok */ }
      }
    },
    /** Sonraki cumleyi onceden indir; okuma arasinda bekleme olmasin. */
    prefetch(text) {
      if (cloudOn() && text) load(text).catch(() => {});
    },
    /**
     * Bir cumleyi okur.
     * @returns {Promise<'done'|'cancelled'|'error'|'blocked'>}
     */
    async say(text) {
      const my = token;
      if (cloudOn()) {
        try {
          const url = await load(text);
          if (my !== token) return 'cancelled';
          const r = await playUrl(url, my);
          if (r !== 'error') return r;
        } catch (e) {
          if (my !== token) return 'cancelled';
          if (e.fallback !== false) backoffUntil = Date.now() + BACKOFF_MS;
          deps.onFallback?.(e.message);
        }
      }
      return speakDevice(text, my);
    },
    /** Bir sonraki cumlenin sesi gercekten basladiginda (gecikme olcumu icin). */
    onStart(fn) { startCb = fn; },
    cancel() {
      token += 1;
      if (audio) { try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* yok */ } }
      if (hasSynth) { try { speechSynthesis.cancel(); } catch { /* yok */ } }
    },
    /** Dogal ses hata verdiyse yeniden denemeye izin ver (Ayarlar'da "Dinle"). */
    resetBackoff() { backoffUntil = 0; },
  };
}
