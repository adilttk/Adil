import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory, pickTier, TIERS, BUDGET } from '../brain/core.mjs';

const PASS = 'dogru-sifre-1';
const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
function makeStore(extra = {}) {
  const data = new Map(Object.entries(extra));
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const chat = (store, text) => handle(new Request('http://x/api/chat', { method: 'POST', headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) }), store).then((r) => r.json());

test('dusunme kademesi secimi', () => {
  assert.equal(pickTier('Nerv saat kaç'), 'hizli');
  assert.equal(pickTier('Nerv bugün hava nasıl'), 'hizli');
  assert.equal(pickTier('Nerv YouTube aç'), 'hizli');
  assert.equal(pickTier('Nerv kira mı ödeyeyim ev mi alayım, hangisi mantıklı'), 'dusun');
  assert.equal(pickTier('Nerv neden dolar yükseliyor'), 'dusun');
  assert.equal(pickTier('Nerv 1250 çarpı 12 kaç eder'), 'dusun');
  assert.equal(pickTier('Nerv bunu iyice düşün'), 'derin');
});

test('kademe dogru modele, dogru fiyatla gider; butce azalinca hizliya iner', async () => {
  const calls = [];
  setClaudeFactory(() => ({ messages: { create: async (p) => { calls.push(p); return { stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 2000 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Ev almak daha mantıklı, çünkü kira getirisi yüzde üçün altında.' }] }; } } }));
  const store = makeStore();
  let r = await chat(store, 'Nerv kira mı ev mi, hangisi mantıklı');
  assert.equal(r.reply, 'Ev almak daha mantıklı, çünkü kira getirisi yüzde üçün altında.');
  assert.equal(r.timing.tier, 'dusun');
  assert.equal(calls[0].model, TIERS.dusun.model);
  assert.equal(calls[0].output_config.effort, 'medium');
  const spend = store.data.get(`spend:${month}`);
  assert.ok(Math.abs(spend.total - (1000 * 2e-6 + 2000 * 10e-6)) < 1e-9, 'sonnet fiyatiyla');

  await chat(store, 'Nerv bunu derin düşün: şirket kurayım mı');
  assert.equal(calls[1].model, 'claude-opus-5-5');
  await chat(store, 'Nerv yarın hava güzel mi');
  assert.equal(calls[2].model, 'claude-haiku-5-5');
  assert.equal(calls[2].output_config.effort, 'low');

  const poor = makeStore({ [`spend:${month}`]: { total: BUDGET.totalUsd * 0.85, search: 0, searches: 0 } });
  r = await chat(poor, 'Nerv bunu derin düşün');
  assert.equal(calls[3].model, 'claude-haiku-5-5');
  assert.equal(r.timing.tier, 'hizli');
});

test('akisli cevap: once duyulan metin, sonra cumle cumle, komutlar sonda', async () => {
  const { sentenceStream } = await import('../brain/core.mjs');
  const got = [];
  const s = sentenceStream((x) => got.push(x));
  for (const d of ['Adil, dolar ', 'bugün 34,5 lira. Euro', ' 37 lira! Yükseliş', ' sürüyor. [[PANEL yer=sag ', 'icerik=doviz]]']) s.push(d);
  assert.deepEqual(got, ['Dolar bugün 34,5 lira.', 'Euro 37 lira!', 'Yükseliş sürüyor.']);
  assert.match(s.rest(), /^\[\[PANEL/);

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v3-turbo' }] });
    if (String(url).endsWith('/audio/transcriptions')) return Response.json({ text: 'Nerv hangisi daha mantıklı, kira mı ev mi?' });
    throw new Error(`beklenmeyen ${url}`);
  };
  setClaudeFactory(() => ({
    messages: {
      create: async () => { throw new Error('akis kullanilmali'); },
      stream: () => {
        const handlers = [];
        return {
          on: (ev, fn) => { if (ev === 'text') handlers.push(fn); },
          finalMessage: async () => {
            const parts = ['Ev almak daha mantıklı. ', 'Çünkü kira artışı ', 'yüzde 60. Sağ panele ', 'koydum. [[PANEL yer=sag icerik=doviz]]'];
            for (const p of parts) handlers.forEach((h) => h(p));
            return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 50 }, content: [{ type: 'text', text: parts.join('') }] };
          },
        };
      },
    },
  }));
  try {
    const store = makeStore();
    const res = await handle(new Request('http://x/api/hear', { method: 'POST', headers: { authorization: `Bearer ${PASS}`, accept: 'application/x-ndjson' }, body: new Uint8Array(5000) }), store);
    assert.match(res.headers.get('content-type'), /ndjson/);
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.type), ['heard', 'tier', 'say', 'say', 'say', 'done']);
    assert.equal(lines[0].text, 'Nerv hangisi daha mantıklı, kira mı ev mi?');
    assert.equal(lines[1].tier, 'dusun');
    assert.equal(lines[2].text, 'Ev almak daha mantıklı.');
    assert.equal(lines[3].text, 'Çünkü kira artışı yüzde 60.');
    assert.equal(lines[4].text, 'Sağ panele koydum.');
    const done = lines[5];
    assert.equal(done.reply, 'Ev almak daha mantıklı. Çünkü kira artışı yüzde 60. Sağ panele koydum.');
    assert.equal(done.rest, '', 'hepsi akisla okundu');
    assert.deepEqual(done.actions, [{ type: 'panel', slot: 'sag', content: 'doviz' }]);
    assert.ok(done.timing.stt >= 0 && done.timing.model >= 0 && done.timing.first >= 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});
