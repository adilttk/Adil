// Sahte Groq: test sirasinda gercek servise gitmeden beyni calistirir.
import { createServer } from 'node:http';

export function startMockGroq(port, transcripts) {
  const calls = { stt: [], chat: [] };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.endsWith('/models')) return send({ data: [{ id: 'whisper-large-v3-turbo' }, { id: 'llama-3.3-70b-versatile' }] });
    if (req.url.endsWith('/audio/transcriptions')) {
      const text = transcripts[calls.stt.length] ?? '';
      calls.stt.push({ bytes: body.length, text });
      return send({ text });
    }
    if (req.url.endsWith('/chat/completions')) {
      const payload = JSON.parse(body.toString());
      calls.chat.push(payload);
      const last = payload.messages[payload.messages.length - 1].content;
      return send({ choices: [{ message: { content: `Tamam Adil. Şunu duydum: ${last}` } }] });
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ calls, close: () => server.close() })));
}
