// Is modu izin araci (MCP, stdio). claude -p --permission-prompt-tool mcp__nervizin__onay ile calisir.
// Kendisi karar vermez: her istegi yardimciya (127.0.0.1, bu calismaya ozel belirtecle) iletir.
// Yardimci kuralla siniflandirir; gerekiyorsa Nerv uzerinden Adil'in onayini bekler.
// Cevap bicimi: {"behavior":"allow","updatedInput":{...}} ya da {"behavior":"deny","message":"..."} (metin olarak).
import readline from 'node:readline';

const PORT = Number(process.env.NERV_IZIN_PORT);
const TOKEN = process.env.NERV_IZIN_TOKEN || '';

const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const TOOL = {
  name: 'onay',
  description: 'Nerv izin kapısı: araç çağrısını Adil\'in kurallarına ve onayına göre izinli/izinsiz yapar.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name'],
  },
};

async function decide(args = {}) {
  const tool = String(args.tool_name || args.toolName || '');
  const input = args.input || args.tool_input || {};
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/izin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-izin': TOKEN },
      body: JSON.stringify({ tool, input, id: args.tool_use_id || null }),
    });
    const d = await res.json();
    return d.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: d.message || 'Adil izin vermedi.' };
  } catch {
    return { behavior: 'deny', message: 'İzin kapısına ulaşılamadı; işlem yapılmadı.' };
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined || m.id === null) return; // bildirim
  if (m.method === 'initialize') {
    return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'nervizin', version: '1.0.0' } } });
  }
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [TOOL] } });
  if (m.method === 'tools/call') {
    if (m.params?.name !== 'onay') return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Bilinmeyen araç' } });
    const d = await decide(m.params.arguments);
    return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(d) }] } });
  }
  if (m.method === 'ping') return send({ jsonrpc: '2.0', id: m.id, result: {} });
  return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Desteklenmiyor' } });
});
