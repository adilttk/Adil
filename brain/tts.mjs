// Dogal ses (metinden sese). Saglayicidan bagimsiz arayuz: Azure AI Speech, Google Cloud TTS, ElevenLabs ya da OpenAI.
// Yeni saglayici eklemek: PROVIDERS'a bir kayit + SYNTH'e bir fonksiyon (metin -> mp3 baytlari).
// Anahtar yalnizca Ayarlar ekranindan gelir, sunucuda (Durable Object) durur, sayfaya geri gonderilmez.
// Kota dolarsa ya da saglayici hata verirse sayfa sessizce cihazin kendi sesine duser.
import { createHash } from 'node:crypto';

export const PROVIDERS = {
  azure: {
    name: 'Microsoft Azure AI Speech',
    freeChars: 500_000, // F0: ayda 0,5 milyon noral karakter
    voices: [
      { id: 'tr-TR-AhmetNeural', label: 'Ahmet (erkek)', gender: 'erkek' },
      { id: 'tr-TR-EmelNeural', label: 'Emel (kadın)', gender: 'kadın' },
      { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew (erkek, çok dilli)', gender: 'erkek', multi: true },
      { id: 'en-US-BrianMultilingualNeural', label: 'Brian (erkek, çok dilli)', gender: 'erkek', multi: true },
      { id: 'en-US-AvaMultilingualNeural', label: 'Ava (kadın, çok dilli)', gender: 'kadın', multi: true },
      { id: 'en-US-EmmaMultilingualNeural', label: 'Emma (kadın, çok dilli)', gender: 'kadın', multi: true },
      { id: 'tr-TR-Aydın:MAI-Voice-2', label: 'Aydın HD (erkek, önizleme)', gender: 'erkek' },
      { id: 'tr-TR-Elif:MAI-Voice-2', label: 'Elif HD (kadın, önizleme)', gender: 'kadın' },
    ],
  },
  google: {
    name: 'Google Cloud Text-to-Speech',
    freeChars: 1_000_000, // Chirp 3 HD: ayda 1 milyon karakter
    voices: [
      { id: 'tr-TR-Chirp3-HD-Charon', label: 'Charon (erkek, HD)', gender: 'erkek' },
      { id: 'tr-TR-Chirp3-HD-Fenrir', label: 'Fenrir (erkek, HD)', gender: 'erkek' },
      { id: 'tr-TR-Chirp3-HD-Orus', label: 'Orus (erkek, HD)', gender: 'erkek' },
      { id: 'tr-TR-Chirp3-HD-Kore', label: 'Kore (kadın, HD)', gender: 'kadın' },
      { id: 'tr-TR-Chirp3-HD-Aoede', label: 'Aoede (kadın, HD)', gender: 'kadın' },
      { id: 'tr-TR-Chirp3-HD-Leda', label: 'Leda (kadın, HD)', gender: 'kadın' },
    ],
  },
  elevenlabs: {
    name: 'ElevenLabs',
    // Ucretsiz plan: ayda 10.000 kredi; Flash modeli karakter basina 0,5 kredi = ~20.000 karakter (yaklasik 20 dakika)
    freeChars: 20_000,
    model: 'eleven_flash_v2_5',
    voices: [
      { id: 'nPczCjzI2devNBz1zQrb', label: 'Brian (erkek, derin)', gender: 'erkek' },
      { id: 'JBFqnCBsd6RMkjVDRZzb', label: 'George (erkek, sıcak)', gender: 'erkek' },
      { id: 'onwK4e9ZLuTAKqWW03F9', label: 'Daniel (erkek, haber sunucusu)', gender: 'erkek' },
      { id: 'iP95p4xoKVk53GoZ742B', label: 'Chris (erkek, rahat)', gender: 'erkek' },
      { id: 'EXAVITQu4vr4xnAyFq5E', label: 'Sarah (kadın, yumuşak)', gender: 'kadın' },
      { id: 'XrExE9yKIg1WjnnlVkGX', label: 'Matilda (kadın, sıcak)', gender: 'kadın' },
      { id: 'cgSgspJ2msm6clMCkdW9', label: 'Jessica (kadın, canlı)', gender: 'kadın' },
    ],
  },
  openai: {
    name: 'OpenAI (ChatGPT sesi)',
    // Ucretsiz kota yok; bu bir harcama siniri: ~300.000 karakter ≈ 300 dakika ≈ 5 dolar/ay
    freeChars: 300_000,
    paid: true,
    model: 'gpt-4o-mini-tts',
    voices: [
      { id: 'cedar', label: 'Cedar (erkek, doğal)', gender: 'erkek' },
      { id: 'ash', label: 'Ash (erkek)', gender: 'erkek' },
      { id: 'onyx', label: 'Onyx (erkek, kalın)', gender: 'erkek' },
      { id: 'marin', label: 'Marin (kadın, doğal)', gender: 'kadın' },
      { id: 'coral', label: 'Coral (kadın, sıcak)', gender: 'kadın' },
      { id: 'nova', label: 'Nova (kadın, genç)', gender: 'kadın' },
    ],
  },
};

export const TTS = {
  capRatio: 0.95, // ucretsiz kotanin %95'inde durulur
  maxChars: 400, // tek istekte en fazla (cumle cumle gelir)
  cacheEntries: 120, // ayni cumleler icin sunucu onbellegi
  cacheMaxBytes: 300_000,
};

let doFetch = (...a) => fetch(...a);
/** Testlerde sahte saglayici icin. */
export function setTtsFetch(fn) { doFetch = fn; }

export class TtsError extends Error {
  constructor(message, { fallback = true, status = 502 } = {}) { super(message); this.fallback = fallback; this.status = status; }
}

const month = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export async function ttsUsage(store) {
  const u = (await store.get(`tts:${month()}`)) || { chars: 0, requests: 0, cached: 0 };
  return { month: month(), ...u };
}

/** Sayfaya gidecek durum: anahtar asla donmez. */
export async function ttsStatus(store) {
  const t = (await store.get('tts')) || {};
  const p = PROVIDERS[t.provider];
  const usage = await ttsUsage(store);
  const cap = t.capChars || (p ? Math.floor(p.freeChars * TTS.capRatio) : 0);
  return {
    provider: p ? t.provider : 'cihaz',
    hasKey: !!t.key,
    region: t.region || '',
    voice: t.voice || p?.voices[0].id || '',
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { name: v.name, freeChars: v.freeChars, paid: !!v.paid, voices: v.voices.map(({ id, label, gender }) => ({ id, label, gender })) }])),
    usage,
    cap,
    lastError: t.lastError || null,
  };
}

export async function saveTts(store, body) {
  const t = (await store.get('tts')) || {};
  const provider = [...Object.keys(PROVIDERS), 'cihaz'].includes(body.provider) ? body.provider : t.provider || 'cihaz';
  const key = String(body.key ?? '').trim();
  const next = { ...t, provider, lastError: null };
  if (key) next.key = key.slice(0, 300);
  if (provider !== t.provider && !key && provider !== 'cihaz') next.key = ''; // baska saglayicinin anahtari gecmez
  if (body.region !== undefined) next.region = String(body.region).trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
  const p = PROVIDERS[provider];
  if (p) next.voice = p.voices.some((v) => v.id === body.voice) ? body.voice : p.voices.some((v) => v.id === t.voice) ? t.voice : p.voices[0].id;
  if (provider === 'azure' && next.key && !next.region) throw new TtsError('Azure için bölge adı gerekli (ör. westeurope).', { fallback: false, status: 400 });
  await store.set('tts', next);
  return next;
}

function cacheKey(provider, voice, text) {
  return createHash('sha256').update(`${provider}|${voice}|${text}`).digest('hex').slice(0, 32);
}

async function synthAzure(t, voice, text) {
  const v = PROVIDERS.azure.voices.find((x) => x.id === voice) || PROVIDERS.azure.voices[0];
  const inner = v.multi ? `<lang xml:lang="tr-TR">${esc(text)}</lang>` : esc(text);
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="tr-TR"><voice name="${esc(v.id)}">${inner}</voice></speak>`;
  const res = await doFetch(`https://${t.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': t.key,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'nerv',
    },
    body: ssml,
  });
  if (res.status === 401 || res.status === 403) throw new TtsError('Azure anahtarı ya da bölgesi yanlış.');
  if (res.status === 429) throw new TtsError('Azure ücretsiz kota ya da hız sınırı doldu.');
  if (res.status === 400) throw new TtsError('Azure bu sesi kabul etmedi; başka bir ses seç.');
  if (!res.ok) throw new TtsError(`Azure ses servisi hata verdi (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

async function synthGoogle(t, voice, text) {
  const res = await doFetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
    method: 'POST',
    headers: { 'x-goog-api-key': t.key, 'content-type': 'application/json' },
    body: JSON.stringify({ input: { text }, voice: { languageCode: 'tr-TR', name: voice }, audioConfig: { audioEncoding: 'MP3' } }),
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    const msg = j.error?.message || '';
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) throw new TtsError('Google Cloud projesinde "Cloud Text-to-Speech API" etkin değil.');
    if (/billing/i.test(msg)) throw new TtsError('Google Cloud projesinde faturalandırma açık değil (ücretsiz kota için de gerekli).');
    throw new TtsError('Google anahtarı kabul edilmedi.');
  }
  if (res.status === 429) throw new TtsError('Google kota ya da hız sınırı doldu.');
  if (!res.ok || !j.audioContent) throw new TtsError(`Google ses servisi hata verdi (${res.status}).`);
  return Uint8Array.from(atob(j.audioContent), (c) => c.charCodeAt(0));
}

async function synthElevenLabs(t, voice, text) {
  const res = await doFetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': t.key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: PROVIDERS.elevenlabs.model,
      language_code: 'tr',
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
    }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const st = String(j.detail?.status || j.detail?.code || '');
    if (/quota_exceeded|insufficient/i.test(st)) throw new TtsError('ElevenLabs bu ayın ücretsiz kredisi bitti.');
    if (/unusual_activity/i.test(st)) throw new TtsError('ElevenLabs ücretsiz hesabı sunucudan gelen isteği engelledi; Azure kullan ya da ElevenLabs Starter planına geç.');
    if (/voice_not_found|not_found/i.test(st) || res.status === 404) throw new TtsError('ElevenLabs bu sesi bulamadı; başka bir ses seç.');
    if (res.status === 401 || res.status === 403) throw new TtsError('ElevenLabs anahtarı kabul edilmedi (anahtarda "Text to Speech" izni açık olmalı).');
    if (res.status === 429) throw new TtsError('ElevenLabs hız sınırı doldu.');
    throw new TtsError(`ElevenLabs ses servisi hata verdi (${res.status}).`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function synthOpenAI(t, voice, text) {
  const res = await doFetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { authorization: `Bearer ${t.key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: PROVIDERS.openai.model,
      voice,
      input: text,
      instructions: 'Türkçe konuş. Doğal, sıcak ve akıcı; yakın bir arkadaşla sohbet eder gibi, robot gibi değil. Türkçe telaffuz doğru olsun.',
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    const code = String(j.error?.code || j.error?.type || '');
    if (res.status === 401) throw new TtsError('OpenAI anahtarı kabul edilmedi.');
    if (/insufficient_quota|billing/i.test(code)) throw new TtsError('OpenAI hesabında bakiye yok (platform.openai.com › Billing).');
    if (res.status === 429) throw new TtsError('OpenAI hız sınırı doldu.');
    throw new TtsError(`OpenAI ses servisi hata verdi (${res.status}).`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

const SYNTH = { azure: synthAzure, google: synthGoogle, elevenlabs: synthElevenLabs, openai: synthOpenAI };

/**
 * Bir cumleyi sese cevirir. Onbellekte varsa kotadan dusmez.
 * @returns {Promise<{audio:Uint8Array, cached:boolean}>}
 */
export async function synthesize(store, text, voiceOverride) {
  const t = (await store.get('tts')) || {};
  const p = PROVIDERS[t.provider];
  if (!p || !t.key) throw new TtsError('Doğal ses ayarlanmadı.', { status: 409 });
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, TTS.maxChars);
  if (!clean) throw new TtsError('Metin boş.', { fallback: false, status: 400 });
  const voice = p.voices.some((v) => v.id === voiceOverride) ? voiceOverride : t.voice || p.voices[0].id;
  const key = cacheKey(t.provider, voice, clean);
  const m = month();
  const usage = (await store.get(`tts:${m}`)) || { chars: 0, requests: 0, cached: 0 };
  const hit = await store.get(`ttsc:${key}`);
  if (hit) {
    await store.set(`tts:${m}`, { ...usage, cached: usage.cached + 1 });
    return { audio: Uint8Array.from(atob(hit), (c) => c.charCodeAt(0)), cached: true };
  }
  const cap = t.capChars || Math.floor(p.freeChars * TTS.capRatio);
  if (usage.chars + clean.length > cap) throw new TtsError(p.paid ? 'Bu ayın ses harcama sınırı doldu; ay sonuna kadar cihaz sesi kullanılıyor.' : 'Bu ayın ücretsiz ses kotası doldu; ay sonuna kadar cihaz sesi kullanılıyor.', { status: 429 });
  let audio;
  try {
    audio = await SYNTH[t.provider](t, voice, clean);
  } catch (e) {
    if (e instanceof TtsError) await store.set('tts', { ...t, lastError: `${new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}: ${e.message}` });
    throw e;
  }
  await store.set(`tts:${m}`, { ...usage, chars: usage.chars + clean.length, requests: usage.requests + 1 });
  if (t.lastError) await store.set('tts', { ...t, lastError: null });
  if (audio.length <= TTS.cacheMaxBytes) {
    let b64 = '';
    for (let i = 0; i < audio.length; i += 0x8000) b64 += String.fromCharCode(...audio.subarray(i, i + 0x8000));
    await store.set(`ttsc:${key}`, btoa(b64));
    const index = (await store.get('ttsc:index')) || [];
    const next = [key, ...index.filter((k) => k !== key)];
    for (const old of next.slice(TTS.cacheEntries)) await store.set(`ttsc:${old}`, null);
    await store.set('ttsc:index', next.slice(0, TTS.cacheEntries));
  }
  return { audio, cached: false };
}
