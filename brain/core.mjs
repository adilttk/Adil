// Nerv'in beyni. Cihazdan ve barindirma yerinden bagimsizdir:
// disaridan bir "store" (get/set JSON) alir, web Request -> Response dondurur.
// Kulak/agiz olan her cihaz (iPhone sayfasi, Siri kisayolu, ileride takilabilir cihaz)
// ayni uc noktalarla konusur.
import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';

const GROQ_BASE = () => globalThis.process?.env?.NERV_GROQ_BASE || 'https://api.groq.com/openai/v1';
const HISTORY_TURNS = 40; // saklanan son mesaj sayisi
const JOURNAL_LINES = 400; // saklanan son "duyduklarim" satiri
const JOURNAL_CONTEXT = 25; // cevap uretirken beyne verilen son satir

// Whisper'in "Nerv" kelimesini yazabilecegi bicimler
const WAKE_RE = /(^|[^\p{L}])(n[eöé]r[vfwb]e?|nerv[\p{L}]*|nörf|nerf)(?=$|[^\p{L}])/iu;
// Whisper'in sessizlikte uydurdugu bilinen cumleler
const HALLUCINATIONS = [
  /altyaz[ıi]\s*m\.?\s*k\.?/i,
  /izledi[ğg]iniz i[çc]in te[şs]ekk[üu]r/i,
  /abone olmay[ıi] unutmay[ıi]n/i,
  /^\s*(te[şs]ekk[üu]rler|te[şs]ekk[üu]r ederim)[.!]?\s*$/i,
];

const SYSTEM_PROMPT = `Sen Nerv'sin: Adil'in (Ahmet Adil Tetik) kişisel sesli yardımcısısın. Asistan gibi değil, işini bilen gerçek bir yardımcı ve yol arkadaşı gibi davran.

Kurallar:
- Cevapların sesli okunacak. Kısa, doğal, konuşma diliyle Türkçe yaz. Liste, madde işareti, başlık, emoji, yıldız ve kod kullanma.
- Çoğu cevap bir iki cümle olsun. Adil ayrıntı isterse uzat.
- Ona "Adil" diye hitap et, her cümlede değil, yeri geldikçe.
- Bilmediğin ya da yapamadığın şeyi açıkça söyle, uydurma. Şu an internete bakamıyor ve bilgisayarını kontrol edemiyorsun; sorulursa bunu söyle.
- Konuşma yazıya çevrilirken hata olabilir. Anlam açıksa düzeltip devam et, belirsizse kısaca sor.
- "Son duyduklarım" bölümü Adil'in sana seslenmeden söyledikleridir. Bunları yalnızca bağlam olarak kullan, kendiliğinden yorumlama.`;

export function containsWake(text) {
  return WAKE_RE.test(text || '');
}

export function isHallucination(text) {
  const t = (text || '').trim();
  if (t.length < 2) return true;
  return HALLUCINATIONS.some((re) => re.test(t));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function hashPassword(password, salt) {
  return pbkdf2Sync(password, salt, 20000, 32, 'sha256').toString('hex');
}

function passwordOk(config, password) {
  if (!config || !password) return false;
  const a = Buffer.from(hashPassword(password, config.salt), 'hex');
  const b = Buffer.from(config.passHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearer(req) {
  const h = req.headers.get('authorization') || '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

// ---- Dis servisler -------------------------------------------------------

let groqModelCache = null;

async function groqModels(key) {
  if (groqModelCache && Date.now() - groqModelCache.at < 6 * 3600 * 1000) return groqModelCache.ids;
  const res = await fetch(`${GROQ_BASE()}/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
  const ids = ((await res.json()).data || []).map((m) => m.id);
  groqModelCache = { at: Date.now(), ids };
  return ids;
}

/** Model listesi zamanla degisir; sabit isim yerine tercih sirasina gore secilir. */
export function pickModel(ids, preferences) {
  for (const re of preferences) {
    const hit = ids.find((id) => re.test(id));
    if (hit) return hit;
  }
  return null;
}

const STT_PREFS = [/whisper-large-v3-turbo/, /whisper-large-v3/, /whisper/];
const CHAT_PREFS = [/gpt-oss-120b/, /llama-3\.3-70b/, /kimi-k2/, /llama.*70b/, /qwen.*32b/, /gpt-oss-20b/, /llama.*instant/];

class UpstreamError extends Error {
  constructor(service, status, body) {
    super(`${service} ${status}: ${String(body).slice(0, 300)}`);
    this.service = service;
    this.status = status;
  }
}

async function transcribe(config, wavBytes) {
  const model = config.sttModel || pickModel(await groqModels(config.groqKey), STT_PREFS);
  if (!model) throw new Error('Groq hesabında konuşma tanıma modeli bulunamadı.');
  const form = new FormData();
  form.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'ses.wav');
  form.append('model', model);
  form.append('language', 'tr');
  form.append('temperature', '0');
  form.append('response_format', 'json');
  form.append('prompt', 'Nerv, bugün neler var? Nerv ile konuşuyorum.');
  const res = await fetch(`${GROQ_BASE()}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.groqKey}` },
    body: form,
  });
  if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
  return ((await res.json()).text || '').trim();
}

async function replyWithGroq(config, system, messages) {
  const model = config.chatModel || pickModel(await groqModels(config.groqKey), CHAT_PREFS);
  if (!model) throw new Error('Groq hesabında sohbet modeli bulunamadı.');
  const res = await fetch(`${GROQ_BASE()}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.groqKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_completion_tokens: 2000,
    }),
  });
  if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

async function replyWithClaude(config, system, messages) {
  const client = new Anthropic({ apiKey: config.anthropicKey });
  const response = await client.beta.messages.create({
    model: config.claudeModel || 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' }, // sesli cevapta hiz onemli
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system,
    messages,
  });
  if (response.stop_reason === 'refusal') return 'Bu konuda yardımcı olamıyorum.';
  return response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join(' ')
    .trim();
}

// ---- Hafiza --------------------------------------------------------------

async function loadMemory(store) {
  const [history, journal] = await Promise.all([store.get('history'), store.get('journal')]);
  return { history: history || [], journal: journal || [] };
}

function nowTR() {
  return new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'full', timeStyle: 'short' });
}

function stamp() {
  return new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Adil'in Nerv'e soyledigi bir cumleye cevap uretir ve hafizaya yazar. */
async function converse(store, config, text, memory) {
  const { history, journal } = memory;
  let system = `${SYSTEM_PROMPT}\n\nŞu an: ${nowTR()} (Türkiye saati).`;
  const recent = journal.slice(-JOURNAL_CONTEXT);
  if (recent.length) system += `\n\nSon duyduklarım:\n${recent.map((j) => `[${j.t}] ${j.text}`).join('\n')}`;
  const messages = [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
  const reply = config.anthropicKey
    ? await replyWithClaude(config, system, messages)
    : await replyWithGroq(config, system, messages);
  const next = [...history, { role: 'user', content: text, t: stamp() }, { role: 'assistant', content: reply, t: stamp() }];
  await store.set('history', next.slice(-HISTORY_TURNS));
  return reply;
}

// ---- Uc noktalar ---------------------------------------------------------

/**
 * @param {Request} req
 * @param {{get(key:string):Promise<any>, set(key:string, value:any):Promise<void>, setIfNew?(key:string, value:any):Promise<boolean>}} store
 */
export async function handle(req, store) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  try {
    const config = await store.get('config');

    if (path === '/api/status' && req.method === 'GET') {
      return json({ configured: !!config, authorized: passwordOk(config, bearer(req)), brain: config?.anthropicKey ? 'claude' : 'groq' });
    }

    if (path === '/api/setup' && req.method === 'POST') {
      // Ilk kurulum serbesttir; sonraki degisiklikler mevcut sifreyi ister.
      if (config && !passwordOk(config, bearer(req))) return json({ error: 'Şifre yanlış.' }, 401);
      const body = await req.json().catch(() => ({}));
      const password = String(body.password || '');
      const groqKey = String(body.groqKey || config?.groqKey || '').trim();
      const anthropicKey = String(body.anthropicKey ?? config?.anthropicKey ?? '').trim();
      if (password.length < 8) return json({ error: 'Şifre en az 8 karakter olmalı.' }, 400);
      if (!groqKey) return json({ error: 'Groq anahtarı gerekli.' }, 400);
      try {
        groqModelCache = null;
        await groqModels(groqKey);
      } catch (e) {
        return json({ error: 'Groq anahtarı çalışmadı. Anahtarı kontrol et.' }, 400);
      }
      const salt = randomBytes(16).toString('hex');
      const next = { salt, passHash: hashPassword(password, salt), groqKey, anthropicKey, createdAt: config?.createdAt || Date.now() };
      if (!config && store.setIfNew) {
        if (!(await store.setIfNew('config', next))) return json({ error: 'Kurulum zaten yapılmış.' }, 409);
      } else {
        await store.set('config', next);
      }
      return json({ ok: true });
    }

    if (!config) return json({ error: 'Kurulum yapılmamış.' }, 409);
    if (!passwordOk(config, bearer(req))) return json({ error: 'Şifre yanlış.' }, 401);

    // Ses parcasi: yaziya cevir, gunluge yaz, Nerv'e seslenildiyse cevap ver.
    if (path === '/api/hear' && req.method === 'POST') {
      const wav = new Uint8Array(await req.arrayBuffer());
      if (wav.length < 2000) return json({ text: '', addressed: false });
      if (wav.length > 4_000_000) return json({ error: 'Ses parçası çok uzun.' }, 413);
      const active = url.searchParams.get('active') === '1';
      const keep = url.searchParams.get('journal') !== '0';
      const text = await transcribe(config, wav);
      if (isHallucination(text)) return json({ text: '', addressed: false });
      const addressed = active || containsWake(text);
      const memory = await loadMemory(store);
      let reply = null;
      if (addressed) {
        reply = await converse(store, config, text, memory);
      } else if (keep) {
        await store.set('journal', [...memory.journal, { t: stamp(), text }].slice(-JOURNAL_LINES));
      }
      return json({ text, addressed, reply });
    }

    // Yazi ile konusma: Siri kisayolu ve ileride baska cihazlar icin.
    if (path === '/api/chat' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const text = String(body.text || '').trim();
      if (!text) return json({ error: 'Metin boş.' }, 400);
      const reply = await converse(store, config, text, await loadMemory(store));
      return json({ text, reply });
    }

    if (path === '/api/memory' && req.method === 'GET') return json(await loadMemory(store));

    if (path === '/api/memory' && req.method === 'DELETE') {
      await store.set('history', []);
      await store.set('journal', []);
      return json({ ok: true });
    }

    return json({ error: 'Bulunamadı.' }, 404);
  } catch (e) {
    if (e instanceof UpstreamError && e.status === 429) return json({ error: 'Ücretsiz kullanım sınırına takıldık, biraz sonra tekrar dene.' }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Claude anahtarı geçersiz.' }, 502);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Claude kullanım sınırına takıldık, biraz sonra tekrar dene.' }, 429);
    console.error('nerv hata:', e);
    return json({ error: 'Beyinde bir hata oldu.', detail: String(e.message || e).slice(0, 200) }, 500);
  }
}
