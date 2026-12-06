// Bilgi tabani testleri. Butun veriler uydurmadir (gercek kisi bilgisi yok).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory, usageCost, TIERS } from '../brain/core.mjs';
import { bm25, chunkText, terms, KB_LIMITS } from '../brain/knowledge.mjs';

const PASS = 'dogru-sifre-1';
function makeStore({ claude = true } = {}) {
  const data = new Map();
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', ...(claude ? { anthropicKey: 'a' } : {}) });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const call = (store, method, path, body) => handle(new Request(`http://x${path}`, { method, headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), store);
const api = async (...a) => (await call(...a)).json();
const sysText = (s) => [].concat(s).map((b) => b.text ?? b).join('\n');

function fakeClaude(calls, reply = 'Tamam.') {
  setClaudeFactory(() => ({ messages: { create: async (p) => { calls.push(p); return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, content: [{ type: 'text', text: typeof reply === 'function' ? reply(p) : reply }] }; } } }));
}

test('kayitlar onbellekli sabit oneke girer, saat ve gunluk arkada kalir', async () => {
  const calls = [];
  fakeClaude(calls);
  const store = makeStore();
  const a = await api(store, 'POST', '/api/kb', { kind: 'kisiler', title: 'Kuzen Deniz', text: 'Deniz, Ankara\'da yaşayan kuzen; mimar.' });
  assert.equal(a.item.id, 'k1');
  await api(store, 'POST', '/api/kb', { kind: 'tercihler', title: 'Kahve', text: 'Şekersiz filtre kahve sever.' });
  await api(store, 'POST', '/api/kb', { kind: 'kimlik', title: 'Meslek', text: 'Örnek meslek: yazılım danışmanı.' });

  await api(store, 'POST', '/api/chat', { text: 'Nerv kuzenim ne iş yapıyordu' });
  await api(store, 'POST', '/api/chat', { text: 'Nerv saat kaç' });
  const [p1, p2] = calls;
  assert.ok(Array.isArray(p1.system));
  assert.deepEqual(p1.system[0].cache_control, { type: 'ephemeral' });
  assert.match(p1.system[0].text, /Kuzen Deniz: Deniz, Ankara'da yaşayan kuzen; mimar\./);
  // Siralama: Kimlik, Kisiler, Tercihler
  assert.ok(p1.system[0].text.indexOf('Kimlik:') < p1.system[0].text.indexOf('Kişiler:'));
  assert.ok(p1.system[0].text.indexOf('Kişiler:') < p1.system[0].text.indexOf('Tercihler:'));
  assert.doesNotMatch(p1.system[0].text, /Şu an:/, 'degisken bilgi onbellekli kisimda olmamali');
  assert.match(p1.system[1].text, /Şu an:/);
  assert.equal(p1.system[0].text, p2.system[0].text, 'iki istekte onek birebir ayni (onbellek tutar)');

  // Duzenle, sil, disa aktar
  await api(store, 'PUT', '/api/kb/k2', { text: 'Sütlü kahve sever.' });
  let st = await api(store, 'GET', '/api/kb');
  assert.equal(st.items.find((i) => i.id === 'k2').text, 'Sütlü kahve sever.');
  st = await api(store, 'DELETE', '/api/kb/k1');
  assert.deepEqual(st.items.map((i) => i.id), ['k2', 'k3']);
  const exp = await call(store, 'GET', '/api/kb/export');
  assert.match(exp.headers.get('content-disposition'), /nerv-hafiza-/);
  assert.equal((await exp.json()).items.length, 2);
  assert.equal((await call(store, 'DELETE', '/api/kb')).status, 400, 'onaysiz hepsini silme yok');
  st = await api(store, 'DELETE', '/api/kb?onay=hepsi');
  assert.equal(st.items.length, 0);
});

test('uzun belge bir kez ozetlenir; soruya gore ilgili parcasi eklenir', async () => {
  const calls = [];
  fakeClaude(calls, (p) => (/Belge:/.test(p.messages[0].content) ? 'Kurgusal bir şirketin 2030 planı: üç şehirde şube, bütçe ve takvim.' : 'Tamam.'));
  const store = makeStore();
  const filler = Array.from({ length: 200 }, (_, i) => `Bölüm ${i}: Genel işleyiş, toplantı düzeni ve ofis kuralları hakkında sıradan bir paragraf ${i}.`).join('\n\n');
  const special = 'İzmir şubesi için kira bütçesi aylık 40 bin lira olarak belirlendi ve açılış Mart ayında.';
  const text = `${filler}\n\n${special}\n\n${filler}`;
  assert.ok(text.length > KB_LIMITS.coreChars, 'cekirdege tam sigmayacak kadar uzun');
  const r = await api(store, 'POST', '/api/kb/doc', { title: 'Örnek şirket planı', text });
  assert.equal(r.doc.id, 'k1'.replace('k', 'b'));
  assert.match(r.doc.summary, /Kurgusal bir şirketin 2030 planı/);
  assert.equal(calls.length, 1, 'ozet bir kez');
  assert.equal(calls[0].model, TIERS.hizli.model);
  assert.ok(store.data.get(`spend:${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7)}`).total > 0, 'ozet harcamaya yazildi');

  await api(store, 'POST', '/api/chat', { text: 'Nerv İzmir şubesinin kira bütçesi neydi' });
  const p = calls[1];
  assert.match(p.system[0].text, /Örnek şirket planı \(özet\): Kurgusal/);
  assert.doesNotMatch(p.system[0].text, /aylık 40 bin/, 'tam metin onbellekli onekte degil');
  assert.match(p.system[1].text, /İzmir şubesi için kira bütçesi aylık 40 bin lira/);
  assert.equal(calls.length, 2, 'sohbette yeniden ozet yok');

  const full = await api(store, 'GET', '/api/kb/doc/b1');
  assert.equal(full.text.length, text.length);
});

test('kisa belgeler cekirdekte tam metin olarak gider', async () => {
  const calls = [];
  fakeClaude(calls);
  const store = makeStore();
  await api(store, 'POST', '/api/kb/doc', { title: 'Kısa not', text: 'Bu kısa bir örnek belge; mavi bisiklet garajda duruyor.' });
  assert.equal(calls.length, 0, 'kisa belge ozetlenmez');
  await api(store, 'POST', '/api/chat', { text: 'Nerv merhaba' });
  assert.match(calls[0].system[0].text, /Kısa not \(tam metin\):\nBu kısa bir örnek belge; mavi bisiklet garajda duruyor\./);
});

test('ucretsiz modele kisisel bilgi gitmez', async () => {
  const store = makeStore({ claude: false });
  await api(store, 'POST', '/api/kb', { kind: 'kisiler', title: 'Komşu', text: 'Komşu Ece kedi besliyor.' });
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    if (String(url).endsWith('/chat/completions')) { sent.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: 'Bilmiyorum.' } }] }); }
    throw new Error(`beklenmeyen ${url}`);
  };
  try {
    await api(store, 'POST', '/api/chat', { text: 'Nerv komşum ne besliyor' });
    const sys = sent[0].messages[0].content;
    assert.match(sys, /Adil/);
    assert.doesNotMatch(sys, /Ece|kedi/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('onbellek fiyatlandirmasi', () => {
  const u = { input_tokens: 1000, cache_creation_input_tokens: 10000, cache_read_input_tokens: 0, output_tokens: 0 };
  assert.ok(Math.abs(usageCost(u, TIERS.dusun.price).total - (1000 * 2e-6 + 10000 * 2e-6 * 1.25)) < 1e-12);
  const r = { input_tokens: 1000, cache_read_input_tokens: 10000, output_tokens: 0 };
  assert.ok(Math.abs(usageCost(r, TIERS.dusun.price).total - (1000 * 2e-6 + 10000 * 2e-6 * 0.05)) < 1e-12, 'sonnet okuma 0,05 kat');
  assert.ok(Math.abs(usageCost(r, TIERS.hizli.price).total - (1000 * 0.1e-6 + 10000 * 0.1e-6 * 0.1)) < 1e-12, 'haiku okuma 0,1 kat');
});

test('bm25 ve parcalama', () => {
  assert.deepEqual(terms('Kiraları ödedim'), ['kiral', 'odedi']);
  const chunks = chunkText('a. '.repeat(10) + 'Uzun cümle '.repeat(200), 300);
  assert.ok(chunks.every((c) => c.length <= 300));
  const pool = [
    { source: 'x', text: 'Bahçede domates ve biber yetişiyor.' },
    { source: 'y', text: 'Araba bakımı her yıl Nisan ayında yapılır.' },
    { source: 'z', text: 'Domates fiyatları pazarda arttı.' },
  ];
  const hit = bm25(pool, 'araba bakımı ne zaman');
  assert.equal(hit[0].source, 'y');
  assert.equal(bm25(pool, 'uçak bileti').length, 0);
});
