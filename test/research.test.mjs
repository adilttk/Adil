import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory, extractActions, runPendingResearch, parseReport, RESEARCH, BUDGET } from '../brain/core.mjs';

const PASS = 'dogru-sifre-1';
const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);

function makeStore(extra = {}) {
  const data = new Map(Object.entries(extra));
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  // schedule varsa is hemen calismaz; testte runPendingResearch elle cagrilir
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); }, schedule: async () => {} };
}

const api = (store, path, body) => handle(new Request(`http://x${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store).then((r) => r.json());

/** Sohbet icin Haiku, arastirma icin Opus cagrilarini taklit eder. */
function fakeClaude({ chatReply, research }) {
  const calls = { chat: [], research: [] };
  setClaudeFactory(() => ({
    messages: { create: async (p) => { calls.chat.push(p); return { stop_reason: 'end_turn', usage: { input_tokens: 500, output_tokens: 50 }, content: [{ type: 'text', text: chatReply }] }; } },
    beta: { messages: { create: async (p) => { calls.research.push(p); return research(p, calls.research.length); } } },
  }));
  return calls;
}

test('arastir ve not komutlari ayiklanir', () => {
  const { text, actions } = extractActions('Araştırıyorum, bitince haber veririm. [[ARASTIR konu="Türkiye e-ticaret pazar büyüklüğü 2026" proje="Mağaza"]] [[NOT proje="Mağaza" metin="Kargo firmasını değiştir"]] [[ARAŞTIR proje=x]]');
  assert.equal(text, 'Araştırıyorum, bitince haber veririm.');
  assert.deepEqual(actions, [
    { type: 'research', topic: 'Türkiye e-ticaret pazar büyüklüğü 2026', project: 'Mağaza' },
    { type: 'note', project: 'Mağaza', text: 'Kargo firmasını değiştir' },
  ]);
});

test('rapor ozet ve govde olarak ayrilir', () => {
  const r = parseReport('ÖZET: Pazar yüzde 20 büyüdü.\nRAPOR:\n## Bulgular\n- X\nKAYNAKLAR:\nTÜİK - https://tuik.gov.tr');
  assert.equal(r.summary, 'Pazar yüzde 20 büyüdü.');
  assert.match(r.report, /^## Bulgular/);
});

test('proje notu, arastirma isi, rapor, sesli duyuru ve harcama', async () => {
  const store = makeStore();
  // 1) not
  let calls = fakeClaude({ chatReply: 'Not ettim. [[NOT proje="Mağaza" metin="Hedef: aylık 500 sipariş"]]', research: () => { throw new Error('olmamali'); } });
  let r = await api(store, '/api/chat', { text: 'Nerv mağaza projesine not et hedef aylık 500 sipariş' });
  assert.equal(r.reply, 'Not ettim.');
  const projects = (await api(store, '/api/projects')).projects;
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, 'Mağaza');
  assert.equal(projects[0].notes, 1);

  // 2) arastirma istegi: sohbet hemen doner, is sirada
  calls = fakeClaude({
    chatReply: 'Araştırıyorum, bitince haber veririm. [[ARASTIR konu="Rakip mağazaların kargo süreleri" proje="Mağaza"]]',
    research: (p, n) => (n === 1
      ? { stop_reason: 'pause_turn', usage: { input_tokens: 20000, output_tokens: 500, server_tool_use: { web_search_requests: 3 } }, content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://ornek.com/kargo', title: 'Kargo karşılaştırma' }] }] }
      : { stop_reason: 'end_turn', usage: { input_tokens: 25000, output_tokens: 1500, server_tool_use: { web_search_requests: 2 } }, content: [{ type: 'text', text: 'ÖZET: Rakipler ortalama iki günde teslim ediyor.\nRAPOR:\n- Ortalama 2 gün (Kargo karşılaştırma)' }] }),
  });
  r = await api(store, '/api/chat', { text: 'Nerv mağaza projesi için rakiplerin kargo sürelerini araştır' });
  assert.equal(r.reply, 'Araştırıyorum, bitince haber veririm.');
  let jobs = (await api(store, '/api/research')).jobs;
  assert.equal(jobs[0].status, 'sırada');
  assert.equal(jobs[0].project, 'Mağaza');

  await runPendingResearch(store);
  assert.equal(calls.research.length, 2, 'pause_turn sonrasi devam edildi');
  const p0 = calls.research[0];
  assert.equal(p0.model, RESEARCH.model);
  assert.equal(p0.tools[0].type, 'web_search_20260209');
  assert.equal(p0.tools[0].max_uses, RESEARCH.maxUses);
  assert.equal(p0.fallbacks, 'default');
  assert.match([].concat(p0.system).map((b) => b.text ?? b).join('\n'), /Hedef: aylık 500 sipariş/, 'proje notlari baglam olarak verildi');

  jobs = (await api(store, '/api/research')).jobs;
  assert.equal(jobs[0].status, 'bitti');
  const job = await api(store, `/api/research/${jobs[0].id}`);
  assert.equal(job.summary, 'Rakipler ortalama iki günde teslim ediyor.');
  assert.match(job.report, /https:\/\/ornek\.com\/kargo/, 'kaynak eklendi');
  // 45k girdi * $4 + 2k cikti * $20 + 5 arama * $0.01
  const expected = 45000 * 4e-6 + 2000 * 20e-6 + 5 * 0.01;
  assert.ok(Math.abs(job.cost - expected) < 1e-9);
  const spend = store.data.get(`spend:${month}`);
  assert.ok(Math.abs(spend.research - expected) < 1e-9);
  assert.ok(spend.total >= expected);

  const ann = await api(store, '/api/research/announce');
  assert.equal(ann.done.length, 1);
  assert.equal((await api(store, '/api/research/announce')).done.length, 0, 'bir kez duyurulur');
});

test('butce yetmezse arastirma calismaz', async () => {
  const store = makeStore({ [`spend:${month}`]: { total: BUDGET.totalUsd - 0.2, search: 0, searches: 0 } });
  const calls = fakeClaude({ chatReply: 'Araştırıyorum, bitince haber veririm. [[ARASTIR konu="x"]]', research: () => { throw new Error('cagrilmamali'); } });
  await api(store, '/api/chat', { text: 'Nerv x araştır' });
  await runPendingResearch(store);
  assert.equal(calls.research.length, 0);
  const jobs = (await api(store, '/api/research')).jobs;
  assert.equal(jobs[0].status, 'hata');
  const job = await api(store, `/api/research/${jobs[0].id}`);
  assert.match(job.error, /bütçe/);
});
