import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { voiceCut, voiceLimiter, voiceLimits, speakable, DETAIL_RE } from '../brain/voicecut.mjs';
import { systemPrompt } from '../brain/core.mjs';
import { bargeTracker } from '../web/src/turns.js';

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '56'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (p, { method = 'GET', body, device } = {}) => handle(new Request(`http://x${p}`, {
    method,
    headers: { ...(device ? { 'x-nerv-device': device } : { authorization: 'Bearer dogru-sifre-1' }), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }), store);
  const j = async (p, o) => (await call(p, o)).json();
  return { data, call, j, store };
}

function fakeGroq(reply) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: reply } }] });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('sesli cevap en cok 2 kisa cumle; kod, liste, yol okunmaz', () => {
  const long = 'Bugün hava güneşli. Akşama doğru rüzgâr artacak. Yarın yağmur bekleniyor. Hafta sonu ısınacak.';
  assert.deepEqual(voiceCut(long), { say: 'Bugün hava güneşli. Akşama doğru rüzgâr artacak.', more: 'Yarın yağmur bekleniyor. Hafta sonu ısınacak.' });
  const one = `${'kelime '.repeat(50).trim()}.`;
  assert.ok(voiceCut(one).say.split(' ').length <= 31);
  assert.equal(speakable('Dosyayı oluşturdum.\n```js\nx\n```\n- madde\n1. bir\nYol C:\\Isler\\a.txt oldu.'), 'Dosyayı oluşturdum. Yol oldu.');
  assert.equal(speakable('README.md dosyası hazır.'), 'README.md dosyası hazır.');
  // akista: model uzatsa bile ses kisa kalir
  const lim = voiceLimiter();
  assert.equal(lim.add('Birinci cümle kısa.'), 'Birinci cümle kısa.');
  assert.equal(lim.add('İkinci cümle de kısa.'), 'İkinci cümle de kısa.');
  assert.equal(lim.add('Üçüncü okunmaz.'), '');
  assert.equal(lim.held, 'Üçüncü okunmaz.');
  for (const t of ['detay ver', 'Nerv devamını oku', 'ayrıntı ver', 'hepsini oku']) assert.ok(DETAIL_RE.test(t), t);
  assert.ok(!DETAIL_RE.test('hava nasıl'));
});

test('kulaklik modu yaklasik 0,4 sn konusmada keser', () => {
  const t = bargeTracker('kulaklik');
  let fired = false;
  for (let i = 0; i < 14 && !fired; i++) fired = t.push(0.7, 32);
  assert.ok(fired, '~400 ms');
  const d = bargeTracker('dusuk');
  let f2 = false;
  for (let i = 0; i < 12 && !f2; i++) f2 = d.push(0.95, 32);
  assert.ok(!f2, 'dusuk hassasiyet 400 ms de kesmez');
});

test('"detay ver" son cevabin okunmayan kismini modelsiz okur (kisa kip)', async () => {
  const s = setup();
  const g = fakeGroq('Bugün hava güneşli. Akşama doğru rüzgâr artacak. Yarın yağmur bekleniyor ve sıcaklık düşecek.');
  try {
    await s.j('/api/prefs', { method: 'POST', body: { answerLength: 'kisa' } });
    await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv hava nasıl' } });
    const n = g.calls.length;
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv detay ver' } });
    assert.equal(r.reply, 'Yarın yağmur bekleniyor ve sıcaklık düşecek.');
    assert.ok(r.actions.some((a) => a.type === 'speak' && a.all));
    assert.equal(g.calls.length, n, 'model cagrilmadi');
  } finally {
    g.restore();
  }
});

test('kopru modu: is modundaki bagli makinede kendiliginden acik; yerel komutlar Nerv\'de; bagli degilse Nerv cevaplar', async () => {
  const s = setup();
  const g = fakeGroq('Normal beyinden cevap.');
  try {
    const { key, device } = await s.j('/api/pc/pair', { method: 'POST', body: { name: 'Bulut' } });
    await s.j('/api/pc/poll', { device: key });
    // is modu kapali: otomatik kapali
    assert.equal((await s.j('/api/bridge')).settings.mode, false);
    await s.call('/api/pc/mode', { method: 'POST', body: { id: device.id, work: true, password: 'dogru-sifre-1' } });
    const st = await s.j('/api/bridge');
    assert.equal(st.settings.mode, true);
    assert.equal(st.settings.auto, true);
    // "Claude'a sor" demeden dogrudan kopruye
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv node sürümünü söyle' } });
    assert.equal(r.reply, 'Bakıyorum.');
    const a = (await s.j('/api/pc/poll', { device: key })).commands[0].action;
    assert.equal(a.prompt, 'node sürümünü söyle');
    await s.call('/api/bridge/cancel', { method: 'POST' });
    // yerel kalanlar: hafiza, panel, detay, sus
    const before = g.calls.length;
    for (const t of ['Nerv bunu hatırla: kahveyi şekersiz içerim', 'Nerv hava panelini aç']) {
      const x = await s.j('/api/chat', { method: 'POST', body: { text: t } });
      assert.notEqual(x.reply, 'Bakıyorum.', t);
    }
    assert.ok(g.calls.length > before, 'yerel komutlar Nerv beyninde islendi');
    // secim sunucuda saklanir
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: false } });
    assert.equal((await s.j('/api/bridge')).settings.mode, false);
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: 'auto' } });
    // yardimci bagli degil: Nerv tek cumleyle soyler ve kendisi cevaplar
    s.data.set('pcs', s.data.get('pcs').map((d) => ({ ...d, seenAt: Date.now() - 600_000 })));
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: true } });
    const off = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv bugün ne yapsam' } });
    assert.equal(off.reply, 'Normal beyinden cevap.');
    assert.match(off.notice, /bağlı değil/);
  } finally {
    g.restore();
  }
});

test('tam kip (varsayilan): cevabin tamami okunur, kisa kip iki cumlede keser', () => {
  const answer = 'Bitcoin bir dijital para birimidir. Merkezi bir bankaya bağlı değildir. İşlemler blok zinciri denen ortak bir defterde tutulur. Madenciler bu defteri bilgisayar gücüyle doğrular. Toplam arz yirmi bir milyonla sınırlıdır. Bu yüzden bazıları onu dijital altın olarak görür.';
  assert.deepEqual(voiceCut(answer, voiceLimits('tam')), { say: answer, more: '' });
  assert.deepEqual(voiceCut(answer, voiceLimits()), { say: answer, more: '' }, 'bilinmeyen kip tam sayilir');
  assert.equal(voiceCut(answer, voiceLimits('kisa')).say, 'Bitcoin bir dijital para birimidir. Merkezi bir bankaya bağlı değildir.');
  // Akis: cumleler tek tek gelse de tamami okunur
  const lim = voiceLimiter(voiceLimits('tam'));
  const said = answer.split(/(?<=\.)\s+/).map((x) => lim.add(x)).join(' ');
  assert.equal(said, answer);
  assert.equal(lim.full, false);
  // Cok uzun metin (~1,5 dakikadan fazla) yine durur; gerisi "devam et" ile
  const huge = Array.from({ length: 40 }, (_, i) => `Bu ${i + 1}. cümle biraz uzunca bir açıklama içeriyor.`).join(' ');
  const cut = voiceCut(huge, voiceLimits('tam'));
  assert.ok(cut.more.length > 0);
  assert.ok(cut.say.split(/\s+/).length <= 220);
  assert.ok(DETAIL_RE.test('Nerv devam et'));
});

test('kurallar cevap uzunluguna gore degisir', () => {
  assert.match(systemPrompt('tam'), /Tam cevap ver/);
  assert.doesNotMatch(systemPrompt('tam'), /en çok iki kısa cümle/);
  assert.match(systemPrompt('kisa'), /en çok iki kısa cümle/);
  assert.doesNotMatch(systemPrompt(), /\{\{UZUNLUK\}\}/);
});

test('tam kipte uzun cevap kesilmeden doner ve tercih kaydedilir', async () => {
  const s = setup();
  const long = 'Birinci cümle burada. İkinci cümle de var. Üçüncü cümle geliyor. Dördüncü cümle son.';
  const g = fakeGroq(long);
  try {
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv bana anlat' } });
    assert.equal(r.reply, long);
    const p = await s.j('/api/prefs', { method: 'POST', body: { answerLength: 'kisa' } });
    assert.equal(p.prefs.answerLength, 'kisa');
    const bad = await s.j('/api/prefs', { method: 'POST', body: { answerLength: 'upuzun' } });
    assert.equal(bad.prefs.answerLength, 'kisa', 'gecersiz deger yok sayilir');
  } finally {
    g.restore();
  }
});

test('uzun konusma atilmaz: 5 dakikalik ses kabul edilir, yalnizca 12,5 dakikadan uzunu reddedilir', async () => {
  const s = setup();
  const g = fakeGroq('Tamam.');
  try {
    const five = new Uint8Array(5 * 60 * 32000 + 44);
    const r = await handleRaw(s, five);
    assert.notEqual(r.status, 413, '5 dk ses reddedilmemeli');
    const big = await handleRaw(s, new Uint8Array(24_000_001));
    assert.equal(big.status, 413);
    assert.match((await big.json()).error, /12 dakika/);
  } finally {
    g.restore();
  }
});

async function handleRaw(s, bytes) {
  return handle(new Request('http://x/api/hear', { method: 'POST', headers: { authorization: 'Bearer dogru-sifre-1', 'content-type': 'audio/wav' }, body: bytes }), s.store);
}
