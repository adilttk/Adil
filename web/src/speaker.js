// Konusmaci tanima: sesin "parmak izini" (256 boyutlu vektor) cikarir.
// Model: GE2E (Resemblyzer, Apache-2.0) ONNX'e cevrildi. Tamamen cihazda calisir.
// Bu dosya tarayicidan ve Node'dan bagimsizdir; onnxruntime oturumu disaridan verilir.

export const SAMPLE_RATE = 16000;
const N_FFT = 400; // 25 ms
const HOP = 160; // 10 ms
const N_MELS = 40;
const PARTIAL_FRAMES = 160; // 1.6 sn
const N_BINS = N_FFT / 2 + 1;

let tables = null;

function hzToMel(f) {
  // Slaney olcegi (librosa varsayilani)
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logstep = Math.log(6.4) / 27;
  return f >= minLogHz ? minLogMel + Math.log(f / minLogHz) / logstep : f / fSp;
}

function melToHz(m) {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logstep = Math.log(6.4) / 27;
  return m >= minLogMel ? minLogHz * Math.exp(logstep * (m - minLogMel)) : fSp * m;
}

function buildTables() {
  const window = new Float32Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  const cos = new Float32Array(N_BINS * N_FFT);
  const sin = new Float32Array(N_BINS * N_FFT);
  for (let k = 0; k < N_BINS; k++) {
    for (let n = 0; n < N_FFT; n++) {
      const a = (2 * Math.PI * ((k * n) % N_FFT)) / N_FFT;
      cos[k * N_FFT + n] = Math.cos(a);
      sin[k * N_FFT + n] = Math.sin(a);
    }
  }
  // Slaney normlu mel suzgec bankasi
  const melMin = hzToMel(0);
  const melMax = hzToMel(SAMPLE_RATE / 2);
  const pts = new Float64Array(N_MELS + 2);
  for (let i = 0; i < N_MELS + 2; i++) pts[i] = melToHz(melMin + ((melMax - melMin) * i) / (N_MELS + 1));
  const fb = new Float32Array(N_MELS * N_BINS);
  for (let m = 0; m < N_MELS; m++) {
    const lo = pts[m], mid = pts[m + 1], hi = pts[m + 2];
    const norm = 2 / (hi - lo);
    for (let k = 0; k < N_BINS; k++) {
      const f = (k * SAMPLE_RATE) / N_FFT;
      const w = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid)));
      fb[m * N_BINS + k] = w * norm;
    }
  }
  tables = { window, cos, sin, fb };
}

/** Guc mel spektrogrami (log yok), librosa.feature.melspectrogram ile ayni. Cikti: [kare][40] duz dizi. */
export function melSpectrogram(wav) {
  if (!tables) buildTables();
  const { window, cos, sin, fb } = tables;
  const pad = N_FFT / 2;
  const nFrames = 1 + Math.floor(wav.length / HOP);
  const out = new Float32Array(nFrames * N_MELS);
  const frame = new Float32Array(N_FFT);
  const power = new Float32Array(N_BINS);
  for (let t = 0; t < nFrames; t++) {
    const start = t * HOP - pad;
    for (let n = 0; n < N_FFT; n++) {
      const idx = start + n;
      frame[n] = idx >= 0 && idx < wav.length ? wav[idx] * window[n] : 0;
    }
    for (let k = 0; k < N_BINS; k++) {
      let re = 0, im = 0;
      const base = k * N_FFT;
      for (let n = 0; n < N_FFT; n++) {
        const v = frame[n];
        re += v * cos[base + n];
        im -= v * sin[base + n];
      }
      power[k] = re * re + im * im;
    }
    for (let m = 0; m < N_MELS; m++) {
      let s = 0;
      const base = m * N_BINS;
      for (let k = 0; k < N_BINS; k++) s += fb[base + k] * power[k];
      out[t * N_MELS + m] = s;
    }
  }
  return { data: out, frames: nFrames };
}

/** Sesi -30 dBFS'e yukseltir (yalnizca yukseltme), Resemblyzer on isleme ile ayni. */
export function normalizeVolume(wav, targetDb = -30) {
  let sum = 0;
  for (let i = 0; i < wav.length; i++) sum += wav[i] * wav[i];
  const rms = Math.sqrt(sum / Math.max(1, wav.length));
  if (rms <= 1e-9) return wav;
  const change = targetDb - 20 * Math.log10(rms);
  if (change < 0) return wav;
  const gain = Math.pow(10, change / 20);
  const out = new Float32Array(wav.length);
  for (let i = 0; i < wav.length; i++) out[i] = wav[i] * gain;
  return out;
}

function partialSlices(nSamples, rate = 1.3, minCoverage = 0.75) {
  const nFrames = Math.ceil((nSamples + 1) / HOP);
  const frameStep = Math.round(SAMPLE_RATE / rate / HOP);
  const steps = Math.max(1, nFrames - PARTIAL_FRAMES + frameStep + 1);
  const starts = [];
  for (let i = 0; i < steps; i += frameStep) starts.push(i);
  const last = starts[starts.length - 1];
  const coverage = (nSamples - last * HOP) / (PARTIAL_FRAMES * HOP);
  if (coverage < minCoverage && starts.length > 1) starts.pop();
  return starts;
}

/**
 * Bir konusma parcasinin ses izini hesaplar.
 * @param ort onnxruntime modulu (Tensor icin)
 * @param session speaker.onnx oturumu
 * @param wav 16 kHz mono Float32Array
 * @returns Float32Array(256), L2 normlu
 */
export async function embed(ort, session, wav) {
  wav = normalizeVolume(wav);
  const starts = partialSlices(wav.length);
  const need = (starts[starts.length - 1] + PARTIAL_FRAMES) * HOP;
  if (need >= wav.length) {
    const padded = new Float32Array(need);
    padded.set(wav);
    wav = padded;
  }
  const mel = melSpectrogram(wav);
  const batch = new Float32Array(starts.length * PARTIAL_FRAMES * N_MELS);
  starts.forEach((s, i) => {
    batch.set(mel.data.subarray(s * N_MELS, (s + PARTIAL_FRAMES) * N_MELS), i * PARTIAL_FRAMES * N_MELS);
  });
  const input = new ort.Tensor('float32', batch, [starts.length, PARTIAL_FRAMES, N_MELS]);
  const result = await session.run({ mels: input });
  const e = result.embeds.data;
  const dim = e.length / starts.length;
  const mean = new Float32Array(dim);
  for (let i = 0; i < starts.length; i++) for (let d = 0; d < dim; d++) mean[d] += e[i * dim + d];
  return l2norm(mean);
}

export function l2norm(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Birden fazla ses izinden tek profil uretir. */
export function meanProfile(embeds) {
  const mean = new Float32Array(embeds[0].length);
  for (const e of embeds) for (let d = 0; d < mean.length; d++) mean[d] += e[d];
  return l2norm(mean);
}
