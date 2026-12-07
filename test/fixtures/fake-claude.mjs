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

// Gercek Claude Code gibi: --tools listesi ile bu makinede var olan araclarin kesisimi "init" olayinda bildirilir.
// FAKE_NO_GIT_BASH=1: Git for Windows olmayan Windows sunucu (Bash araci yok, PowerShell araci var).
const noGitBash = process.env.FAKE_NO_GIT_BASH === '1';
const ALL = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'PowerShell', 'Monitor', 'WebSearch', 'WebFetch', 'TodoWrite', 'Task', 'NotebookEdit'];
const available = ALL.filter((t) => (t === 'Bash' || t === 'Monitor' ? !noGitBash : t === 'PowerShell' ? noGitBash || process.env.CLAUDE_CODE_USE_POWERSHELL_TOOL === '1' : true));
const asked = args.includes('--tools') ? args[args.indexOf('--tools') + 1].split(',').filter(Boolean) : available;
const denied = args.includes('--disallowedTools') ? args[args.indexOf('--disallowedTools') + 1].split(',') : [];
const tools = available.filter((t) => asked.includes(t) && !denied.includes(t));
if (args.includes('--permission-prompt-tool')) tools.push(args[args.indexOf('--permission-prompt-tool') + 1]);
emit({ type: 'system', subtype: 'init', session_id: sid, cwd: process.cwd(), tools });

// Is modu: soru "IZIN:" ile baslayan bir JSON dizisi iceriyorsa her arac cagrisi icin izin aracina sorulur
// (gercek Claude Code'un --permission-prompt-tool davranisinin taklidi). Kararlar FAKE_CLAUDE_OUT'a yazilir.
const izin = q.match(/IZIN:(\[.*\])/s);
if (izin && args.includes('--permission-prompt-tool')) {
  const { spawn } = await import('node:child_process');
  const conf = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
  const toolName = args[args.indexOf('--permission-prompt-tool') + 1];
  const [, server, tool] = toolName.split('__');
  const srv = conf.mcpServers[server];
  const child = spawn(srv.command, srv.args, { env: { ...process.env, ...srv.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  const waiters = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      waiters.get(m.id)?.(m);
    }
  });
  let n = 0;
  const rpc = (method, params) => new Promise((r) => { const id = ++n; waiters.set(id, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '0' } });
  const list = await rpc('tools/list', {});
  const decisions = [];
  for (const [k, call] of JSON.parse(izin[1]).entries()) {
    const useId = `tu_${k}`;
    emit({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: useId, name: call.tool, input: call.input }] } });
    const r = await rpc('tools/call', { name: tool, arguments: { tool_name: call.tool, input: call.input, tool_use_id: useId } });
    const d = JSON.parse(r.result.content[0].text);
    decisions.push({ tool: call.tool, behavior: d.behavior, message: d.message || null });
    emit({ type: 'user', session_id: sid, parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: useId, is_error: d.behavior !== 'allow', content: d.behavior === 'allow' ? 'tamam' : d.message }] } });
  }
  child.kill();
  if (out) fs.writeFileSync(out, JSON.stringify({ args, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY ?? null, listed: list.result.tools.map((t) => t.name), decisions }));
}
if (q.includes('YAVAS')) await wait(10_000);
const parts = ['Merhaba Adil. ', 'Bu bir ', 'deneme cevabı.'];
for (const p of parts) {
  emit({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } } });
  await wait(30);
}
emit({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { content: [{ type: 'text', text: parts.join('') }] } });
emit({ type: 'result', subtype: 'success', is_error: false, result: parts.join(''), session_id: sid, total_cost_usd: 0.0123, permission_denials: [] });
