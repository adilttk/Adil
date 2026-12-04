import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, extractActions } from '../brain/core.mjs';

test('cevaptaki pencere komutlari ayiklanir, sesli kisimda kalmaz', () => {
  const { text, actions } = extractActions('Tamam, açıyorum. [[AC adres=youtube.com ekran=2 yer=sağ]] [[KAPAT ekran=hepsi]] [[AC adres=javascript:alert(1)]]');
  assert.equal(text, 'Tamam, açıyorum.');
  assert.deepEqual(actions, [
    { type: 'open', url: 'https://youtube.com/', screen: 2, place: 'sag' },
    { type: 'close', screen: 'all' },
  ]);
});

test('art arda yanlis sifre kapiyi kilitler, dogru sifre de bekler', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  // Kurulumu dogrudan yaz (Groq kontrolune gitmesin)
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'x' });
  const status = async (pass) => (await handle(new Request('http://x/api/status', { headers: { authorization: `Bearer ${pass}` } }), store)).json();
  assert.equal((await status('dogru-sifre-1')).authorized, true);
  for (let i = 0; i < 8; i++) await status('yanlis');
  const s = await status('dogru-sifre-1');
  assert.equal(s.authorized, false);
  assert.ok(s.locked > 0);
  const mem = await handle(new Request('http://x/api/memory', { headers: { authorization: 'Bearer dogru-sifre-1' } }), store);
  assert.equal(mem.status, 429);
});

import { isOwnVoice, ECHO_TAIL_MS } from '../web/src/turns.js';
import { echoesReply } from '../brain/core.mjs';

test('Nerv konusurken ya da hemen sonra baslayan ses gonderilmez, sonrasi dinlenir', () => {
  const end = 10_000;
  assert.equal(isOwnVoice({ segStart: 9_000, speaking: true, speakingEndedAt: 0, barged: false }), true);
  assert.equal(isOwnVoice({ segStart: 9_500, speaking: false, speakingEndedAt: end, barged: false }), true); // okuma sirasinda basladi
  assert.equal(isOwnVoice({ segStart: end + ECHO_TAIL_MS - 1, speaking: false, speakingEndedAt: end, barged: false }), true); // yanki payi
  assert.equal(isOwnVoice({ segStart: end + ECHO_TAIL_MS + 200, speaking: false, speakingEndedAt: end, barged: false }), false); // okuma sonrasi Adil
  assert.equal(isOwnVoice({ segStart: 9_000, speaking: false, speakingEndedAt: end, barged: true }), false); // soz kesme
});

test('son cevabin yankisi taninir, yeni soru taninmaz', () => {
  const reply = 'Saat sabah altı on yedi, Adil.';
  assert.equal(echoesReply('Saat sabah altı on yedi.', reply), true);
  assert.equal(echoesReply('Yarın hava nasıl olacak?', reply), false);
});

test('yanki sunucuda cevaplanmaz', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = 'ef'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  data.set('history', [{ role: 'user', content: 'saat kaç' }, { role: 'assistant', content: 'Saat sabah altı on yedi.' }]);
  const realFetch = globalThis.fetch;
  let chatCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v3-turbo' }, { id: 'llama-3.3-70b-versatile' }] });
    if (String(url).endsWith('/audio/transcriptions')) return Response.json({ text: 'Saat sabah altı on yedi.' });
    chatCalls++;
    return Response.json({ choices: [{ message: { content: 'x' } }] });
  };
  try {
    const res = await handle(new Request('http://x/api/hear?active=1', { method: 'POST', headers: { authorization: 'Bearer dogru-sifre-1' }, body: new Uint8Array(5000) }), store);
    const r = await res.json();
    assert.equal(r.echo, true);
    assert.equal(r.addressed, false);
    assert.equal(chatCalls, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

import { containsWake } from '../brain/core.mjs';

test('"Nerv" cumlenin basinda, ortasinda ve sonunda yakalanir', () => {
  for (const t of ['Nerv, saat kaç?', 'Bugün hava nasıl Nerv?', 'saat kaç nerv', "Nerv'e sorayım bakalım", 'Nerve bir bak', 'Nerf hava nasıl', 'Hey Nervcim gündem ne']) {
    assert.equal(containsWake(t), true, t);
  }
  for (const t of ['Konservatuvara gittim', 'Bugün hava çok güzel', 'Sinirlerim bozuldu', 'Nerede kaldın']) {
    assert.equal(containsWake(t), false, t);
  }
});

import { isSmallTalk } from '../brain/core.mjs';

test('Nerv demeden soylenen kisa nezaket sozune cevap verilmez', () => {
  for (const t of ['Sağ ol, saba.', 'Teşekkürler.', 'Tamam', 'Çok sağ ol', 'Eyvallah', 'Teşekkür ederim.']) assert.equal(isSmallTalk(t), true, t);
  for (const t of ['Yarın hava nasıl?', 'Peki dolar kaç oldu?', 'Tamam, şimdi YouTube aç', 'Saat kaç?']) assert.equal(isSmallTalk(t), false, t);
});

import { bargeTracker, isLowRumble } from '../web/src/turns.js';

test('soz kesme: kisa ya da zayif ses kesmez, uzun net konusma keser', () => {
  const t = bargeTracker('dusuk');
  for (let i = 0; i < 25; i++) assert.equal(t.push(0.85, 32), false); // orta olasilik (gurultu) yetmez
  for (let i = 0; i < 20; i++) assert.equal(t.push(0.95, 32), false); // 640 ms yetmez
  t.reset();
  let fired = false;
  for (let i = 0; i < 40 && !fired; i++) fired = t.push(0.95, 32);
  assert.equal(fired, true);
  const r = bargeTracker('dusuk');
  for (let i = 0; i < 60; i++) assert.equal(r.push(0.97, 32, true), false); // ugultu kesmez
  const y = bargeTracker('yuksek');
  let f2 = false;
  for (let i = 0; i < 17 && !f2; i++) f2 = y.push(0.7, 32);
  assert.equal(f2, true);
});

test('alcak frekansli ugultu konusmadan ayrilir', () => {
  const sine = (hz) => Float32Array.from({ length: 512 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 16000));
  assert.equal(isLowRumble(sine(80)), true);
  assert.equal(isLowRumble(sine(120)), true);
  assert.equal(isLowRumble(sine(1000)), false);
  const mix = Float32Array.from(sine(150), (v, i) => v + 0.6 * Math.sin((2 * Math.PI * 900 * i) / 16000));
  assert.equal(isLowRumble(mix), false);
});

test('bozuk yazilmis yanki da yakalanir, yeni soru yakalanmaz', () => {
  const reply = 'Bugün İstanbul’da hava parçalı bulutlu, en yüksek sıcaklık on iki derece.';
  assert.equal(echoesReply('bugun istanbulda hava parcali bulutlu en yuksek sicaklik', reply), true);
  assert.equal(echoesReply('İstanbul da hava parçalı bulut lu', reply), true);
  assert.equal(echoesReply('Yarın Ankara’da kar yağacak mı', reply), false);
  assert.equal(echoesReply('Peki yarın hava nasıl olacak', reply), false);
  assert.equal(echoesReply('Saat kaç', 'Saat sabah altı on yedi.'), false);
});

import { dropVocative } from '../brain/core.mjs';

test('cevaptaki "Adil" hitabi cikarilir', () => {
  assert.equal(dropVocative('Saat sabah altı on yedi, Adil.'), 'Saat sabah altı on yedi.');
  assert.equal(dropVocative('Adil, dolar 34 lira.'), 'Dolar 34 lira.');
  assert.equal(dropVocative('Bunu tam anlayamadım Adil, BIST 100 mü?'), 'Bunu tam anlayamadım Adil, BIST 100 mü?'.replace(' Adil,', ' Adil,'));
  assert.equal(dropVocative('Tamam Adil.'), 'Tamam.');
  assert.equal(dropVocative('Ahmet Adil Tetik senin adın.'), 'Ahmet Adil Tetik senin adın.');
});

test('"Nerv" denmeyen devam cumlesi anlamsizsa cevap verilmez', async () => {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const { pbkdf2Sync } = await import('node:crypto');
  const salt = 'cd'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const realFetch = globalThis.fetch;
  let heard = 'Mili indisi?';
  let prompt = '';
  globalThis.fetch = async (url, opts) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v3-turbo' }, { id: 'llama-3.3-70b-versatile' }] });
    if (String(url).endsWith('/audio/transcriptions')) return Response.json({ text: heard });
    prompt = JSON.parse(opts.body).messages[0].content;
    return Response.json({ choices: [{ message: { content: heard.includes('Nerv') ? 'Dolar 34 lira, Adil.' : '[[SESSIZ]]' } }] });
  };
  try {
    const hear = async () => (await handle(new Request('http://x/api/hear?active=1', { method: 'POST', headers: { authorization: 'Bearer dogru-sifre-1' }, body: new Uint8Array(5000) }), store)).json();
    const r = await hear();
    assert.equal(r.addressed, false);
    assert.equal(r.reply, null);
    assert.match(prompt, /SESSIZ/);
    assert.equal((data.get('history') || []).length, 0);
    assert.equal(data.get('journal').at(-1).text, 'Mili indisi?');
    heard = 'Nerv dolar kaç';
    const r2 = await hear();
    assert.equal(r2.addressed, true);
    assert.equal(r2.reply, 'Dolar 34 lira.');
    assert.doesNotMatch(prompt, /SESSIZ/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

import { framePolicyAllows } from '../brain/core.mjs';

test('panel komutu ayiklanir', () => {
  const { text, actions } = extractActions("Açtım. [[PANEL yer=sağ icerik=web adres=youtube.com]] [[PANEL yer=alt2 icerik=hava]] [[PANEL yer=sol]]");
  assert.equal(text, 'Açtım.');
  assert.deepEqual(actions, [
    { type: 'panel', slot: 'sag', content: 'web', url: 'https://youtube.com/' },
    { type: 'panel', slot: 'alt2', content: 'hava' },
  ]);
});

test('site panelde acilabilir mi', () => {
  const h = (o) => new Headers(o);
  assert.equal(framePolicyAllows(h({})), true);
  assert.equal(framePolicyAllows(h({ 'x-frame-options': 'SAMEORIGIN' })), false);
  assert.equal(framePolicyAllows(h({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self'" })), false);
  assert.equal(framePolicyAllows(h({ 'content-security-policy': 'frame-ancestors *' })), true);
});
