// Beyin: web aramasi, butce ve gunluk gundem. Gercek Claude/Groq'a gidilmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory, parseAgenda, usageCost, BUDGET } from '../brain/core.mjs';

const PASS = 'dogru-sifre-1';
const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);

function makeStore(extra = {}) {
  const data = new Map(Object.entries(extra));
  const salt = 'cd'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}

function mockClaude(answer, usage = { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } }) {
  const calls = [];
  setClaudeFactory(() => ({ messages: { create: async (p) => { calls.push(p); return { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: answer }] }; } } }));
  return calls;
}

const chat = (store, text) => handle(new Request('http://x/api/chat', {
  method: 'POST', headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }),
}), store).then((r) => r.json());

test('Claude web aramasiyla cagrilir ve harcama sayilir', async () => {
  const calls = mockClaude('Dolar 42 lira.');
  const store = makeStore();
  const r = await chat(store, 'dolar kaç lira');
  assert.equal(r.reply, 'Dolar 42 lira.');
  assert.equal(calls[0].model, 'claude-haiku-5-5');
  assert.equal(calls[0].tools[0].type, 'web_search_20250305');
  assert.equal(calls[0].tools[0].max_uses, 2);
  const s = store.data.get(`spend:${month}`);
  assert.equal(s.searches, 1);
  assert.ok(Math.abs(s.total - (1000 * 0.1e-6 + 100 * 0.5e-6 + 0.01)) < 1e-9);
});

test('arama payi dolunca arama kapanir, Claude devam eder', async () => {
  const calls = mockClaude('Tamam.');
  const store = makeStore({ [`spend:${month}`]: { total: 20, search: BUDGET.searchUsd, searches: 1200 } });
  await chat(store, 'bugün ne yapsam');
  assert.equal(calls[0].tools, undefined);
});

test('toplam butce dolunca ucretsiz Groq modeline dusulur ve soylenir', async () => {
  const calls = mockClaude('kullanilmamali');
  const store = makeStore({ [`spend:${month}`]: { total: BUDGET.totalUsd, search: 5, searches: 500 } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: 'Groq cevabi.' } }] });
  };
  try {
    const r = await chat(store, 'bugün ne yapsam');
    assert.equal(r.reply, 'Groq cevabi.');
    assert.match(r.notice, /bütçesi doldu/);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('gundem maddeleri ayristirilir', () => {
  const items = parseAgenda('1. Merkez bankasi faizi sabit tuttu. (Reuters)\n2) **Deprem** oldu. (AA)\nGiris yazisi');
  assert.deepEqual(items, [
    { text: 'Merkez bankasi faizi sabit tuttu.', source: 'Reuters' },
    { text: 'Deprem oldu.', source: 'AA' },
  ]);
});

test('gundem gunde bir kez uretilir, ikinci istek bellekten gelir', async () => {
  const text = Array.from({ length: 20 }, (_, i) => `${i + 1}. Haber ${i + 1}. (Kaynak ${i + 1})`).join(' ');
  const calls = mockClaude(text, { input_tokens: 20000, output_tokens: 1500, server_tool_use: { web_search_requests: 5 } });
  const store = makeStore();
  const get = () => handle(new Request('http://x/api/agenda', { headers: { authorization: `Bearer ${PASS}` } }), store).then((r) => r.json());
  const a = await get();
  assert.equal(a.items.length, 20);
  assert.deepEqual(a.items[19], { text: 'Haber 20.', source: 'Kaynak 20' });
  assert.equal(calls[0].tools[0].max_uses, 6);
  await get();
  assert.equal(calls.length, 1);
});

test('maliyet hesabi uzun istemde ikinci tarifeyi kullanir', () => {
  const c = usageCost({ input_tokens: 200_000, output_tokens: 1000 });
  assert.ok(Math.abs(c.total - (200_000 * 0.5e-6 + 1000 * 2.5e-6)) < 1e-9);
});
