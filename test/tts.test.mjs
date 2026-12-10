import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { setTtsFetch, TTS } from '../brain/tts.mjs';
import { splitSentences, rankVoices } from '../web/src/voice.js';

const PASS = 'dogru-sifre-1';
function makeStore() {
  const data = new Map();
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const call = (store, path, body, auth = true) => handle(new Request(`https://nerv.test${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { ...(auth ? { authorization: `Bearer ${PASS}` } : {}), 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store);

test('cumlelere bolme ve cihaz sesi secimi', () => {
  assert.deepEqual(splitSentences('Evet. Bugün hava güneşli ve 18 derece. Yarın yağmur var!'), ['Evet. Bugün hava güneşli ve 18 derece.', 'Yarın yağmur var!']);
  const v = (name, lang = 'tr-TR', localService = true) => ({ name, lang, localService });
  const ranked = rankVoices([v('Samantha', 'en-US'), v('Yelda'), v('Yelda (Gelişmiş)'), v('Microsoft Emel Online (Natural) - Turkish (Turkey)', 'tr-TR', false)]);
  assert.equal(ranked.length, 3);
  assert.match(ranked[0].name, /Natural/);
  assert.match(ranked[1].name, /Gelişmiş/);
});

test('azure: ses, onbellek, kota sayaci, anahtar geri donmez', async () => {
  const calls = [];
  setTtsFetch(async (url, init) => {
    calls.push({ url, init });
    if (init.headers['Ocp-Apim-Subscription-Key'] !== 'az-anahtar') return new Response('', { status: 401 });
    return new Response(new Uint8Array([0xff, 0xfb, 1, 2, 3]), { status: 200 });
  });
  const store = makeStore();
  assert.equal((await call(store, '/api/tts', { text: 'Merhaba' }, false)).status, 401, 'sifresiz olmaz');
  let r = await call(store, '/api/tts', { text: 'Merhaba' });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).fallback, true, 'ayar yoksa cihaz sesine dus');

  r = await call(store, '/api/tts/settings', { provider: 'azure', key: 'az-anahtar', region: 'West Europe', voice: 'tr-TR-EmelNeural' });
  const s = await r.json();
  assert.equal(s.provider, 'azure');
  assert.equal(s.region, 'westeurope');
  assert.equal(s.hasKey, true);
  assert.ok(!JSON.stringify(s).includes('az-anahtar'));
  assert.ok(s.providers.azure.voices.filter((v) => v.gender === 'erkek').length >= 2);
  assert.ok(s.providers.azure.voices.filter((v) => v.gender === 'kadın').length >= 2);

  r = await call(store, '/api/tts', { text: '  Bugün   hava <güzel> & güneşli. ' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  assert.equal(r.headers.get('x-nerv-cached'), '0');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [0xff, 0xfb, 1, 2, 3]);
  assert.equal(calls[0].url, 'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.match(calls[0].init.body, /<voice name="tr-TR-EmelNeural">Bugün hava &lt;güzel&gt; &amp; güneşli\.<\/voice>/);

  // ayni cumle: saglayiciya gitmez, kotadan dusmez
  r = await call(store, '/api/tts', { text: 'Bugün hava <güzel> & güneşli.' });
  assert.equal(r.headers.get('x-nerv-cached'), '1');
  assert.equal(calls.length, 1);
  const usage = (await (await call(store, '/api/tts')).json()).usage;
  assert.equal(usage.chars, 'Bugün hava <güzel> & güneşli.'.length);
  assert.equal(usage.cached, 1);

  // cok dilli ses Turkce konusturulur
  await call(store, '/api/tts/settings', { provider: 'azure', voice: 'en-US-AndrewMultilingualNeural' });
  await call(store, '/api/tts', { text: 'Selam.' });
  assert.match(calls.at(-1).init.body, /<lang xml:lang="tr-TR">Selam\.<\/lang>/);

  // kota dolunca 429 + fallback
  const m = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
  store.data.set(`tts:${m}`, { chars: 500_000 * TTS.capRatio, requests: 1, cached: 0 });
  r = await call(store, '/api/tts', { text: 'Yeni bir cümle.' });
  assert.equal(r.status, 429);
  assert.equal((await r.json()).fallback, true);

  // yanlis anahtar: hata kaydedilir, sayfa cihaz sesine duser
  await call(store, '/api/tts/settings', { provider: 'azure', key: 'yanlis' });
  store.data.set(`tts:${m}`, { chars: 0, requests: 0, cached: 0 });
  r = await call(store, '/api/tts', { text: 'Başka cümle.' });
  assert.equal(r.status, 502);
  assert.match((await (await call(store, '/api/tts')).json()).lastError, /Azure anahtarı/);
});

test('google: api anahtari basligi ve base64 ses', async () => {
  const calls = [];
  setTtsFetch(async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ audioContent: Buffer.from([9, 8, 7]).toString('base64') }), { status: 200 });
  });
  const store = makeStore();
  await call(store, '/api/tts/settings', { provider: 'google', key: 'g-anahtar', voice: 'tr-TR-Chirp3-HD-Charon' });
  const r = await call(store, '/api/tts', { text: 'Merhaba.' });
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [9, 8, 7]);
  assert.equal(calls[0].url, 'https://texttospeech.googleapis.com/v1/text:synthesize');
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'g-anahtar');
  assert.deepEqual(JSON.parse(calls[0].init.body).voice, { languageCode: 'tr-TR', name: 'tr-TR-Chirp3-HD-Charon' });
});

test('elevenlabs ve openai: dogru istek, hata mesajlari, anahtar geri donmez', async () => {
  const calls = [];
  setTtsFetch(async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('elevenlabs')) {
      if (init.headers['xi-api-key'] !== 'el-anahtar') return Response.json({ detail: { status: 'invalid_api_key' } }, { status: 401 });
      if (JSON.parse(init.body).text.includes('kota')) return Response.json({ detail: { status: 'quota_exceeded' } }, { status: 401 });
      return new Response(new Uint8Array([0xff, 0xfb, 9]), { status: 200 });
    }
    if (init.headers.authorization !== 'Bearer sk-test') return Response.json({ error: { code: 'invalid_api_key' } }, { status: 401 });
    return new Response(new Uint8Array([0xff, 0xfb, 7]), { status: 200 });
  });
  const store = makeStore();
  let r = await call(store, '/api/tts/settings', { provider: 'elevenlabs', key: 'el-anahtar', voice: 'JBFqnCBsd6RMkjVDRZzb' });
  let st = await r.json();
  assert.equal(st.provider, 'elevenlabs');
  assert.equal(st.voice, 'JBFqnCBsd6RMkjVDRZzb');
  assert.ok(!JSON.stringify(st).includes('el-anahtar'), 'anahtar sayfaya donmez');
  r = await call(store, '/api/tts', { text: 'Merhaba Adil' });
  assert.equal(r.status, 200);
  const el = calls.at(-1);
  assert.match(el.url, /api\.elevenlabs\.io\/v1\/text-to-speech\/JBFqnCBsd6RMkjVDRZzb/);
  const body = JSON.parse(el.init.body);
  assert.equal(body.language_code, 'tr');
  assert.equal(body.model_id, 'eleven_flash_v2_5');
  r = await call(store, '/api/tts', { text: 'Bu kota denemesi' });
  assert.ok(r.status >= 400);
  st = await (await call(store, '/api/tts')).json();
  assert.match(st.lastError, /ElevenLabs bu ayın ücretsiz kredisi bitti/);

  r = await call(store, '/api/tts/settings', { provider: 'openai', key: 'sk-test', voice: 'marin' });
  st = await r.json();
  assert.equal(st.provider, 'openai');
  assert.equal(st.hasKey, true);
  assert.equal(st.providers.openai.paid, true);
  r = await call(store, '/api/tts', { text: 'Selam' });
  assert.equal(r.status, 200);
  const oa = calls.at(-1);
  assert.equal(oa.url, 'https://api.openai.com/v1/audio/speech');
  const ob = JSON.parse(oa.init.body);
  assert.equal(ob.voice, 'marin');
  assert.equal(ob.input, 'Selam');
  assert.match(ob.instructions, /Türkçe/);
  setTtsFetch((...a) => fetch(...a));
});
