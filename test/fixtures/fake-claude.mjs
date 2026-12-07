// Testler icin sahte "claude -p": gercek Claude'a baglanmaz.
// Aldigi argumanlari, calisma klasorunu ve API anahtari ortam degiskenini FAKE_CLAUDE_OUT dosyasina yazar,
// sonra stream-json bicimindeki ornek olaylari parca parca basar.
import fs from 'node:fs';

const args = process.argv.slice(2);
const out = process.env.FAKE_CLAUDE_OUT;
if (out) fs.writeFileSync(out, JSON.stringify({ args, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY ?? null }));
const q = args[args.indexOf('-p') + 1] || '';
const sid = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : '11111111-2222-3333-4444-555555555555';
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

emit({ type: 'system', subtype: 'init', session_id: sid, cwd: process.cwd(), tools: ['Read', 'Grep', 'Glob'] });
if (q.includes('YAVAS')) await wait(10_000);
const parts = ['Merhaba Adil. ', 'Bu bir ', 'deneme cevabı.'];
for (const p of parts) {
  emit({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } } });
  await wait(30);
}
emit({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { content: [{ type: 'text', text: parts.join('') }] } });
emit({ type: 'result', subtype: 'success', is_error: false, result: parts.join(''), session_id: sid, total_cost_usd: 0.0123, permission_denials: [] });
