// Claude koprusu (sunucu tarafi): Nerv sorusunu bilgisayardaki yardimciya iletir,
// yardimcinin claude -p ciktisini parca parca toplar, sayfa da bunu kisa araliklarla okur.
// Kopru cagrilari Adil'in Claude aboneligiyle calisir; Nerv'in aylik API butcesinden dusmez.
import { randomBytes } from 'node:crypto';
import { activeDevice, isOnline } from './devices.mjs';

const QUEUE_WAIT_MS = 45_000; // yardimci soruyu bu surede almadiysa is duser
const SILENT_MS = 60_000; // calisirken bu kadar parca gelmezse is duser
const MAX_TEXT = 60_000;
const HISTORY = 15;

const DEFAULTS = { mode: false, memory: true };

export async function bridgeSettings(store) {
  return { ...DEFAULTS, ...((await store.get('bridge:set')) || {}) };
}

export async function saveBridgeSettings(store, body = {}) {
  const cur = await bridgeSettings(store);
  const next = { mode: typeof body.mode === 'boolean' ? body.mode : cur.mode, memory: typeof body.memory === 'boolean' ? body.memory : cur.memory };
  await store.set('bridge:set', next);
  return next;
}

const online = (dev) => !!dev && isOnline(dev);

/** Calisan isin bayatlayip bayatlamadigina bakar; bayatsa hatayla kapatir. */
async function currentJob(store, now = Date.now()) {
  const job = await store.get('bridge:job');
  if (!job || job.status !== 'running' && job.status !== 'queued') return job || null;
  let error = null;
  if (job.status === 'queued' && now - job.at > QUEUE_WAIT_MS) error = 'Bilgisayardaki yardımcı soruyu almadı. Yardımcı açık mı?';
  if (job.status === 'running' && now - (job.lastAt || job.at) > SILENT_MS) error = 'Bilgisayardaki yardımcıdan bir dakikadır ses çıkmadı; iş durduruldu.';
  if (!error) return job;
  return finish(store, job, { ok: false, error });
}

async function finish(store, job, { ok, error = null, cost = null, denials = 0 }) {
  const done = { ...job, status: ok ? 'done' : (error === 'durduruldu' ? 'cancelled' : 'error'), error: ok ? null : error, cost, denials, endAt: Date.now() };
  await store.set('bridge:job', done);
  const hist = (await store.get('bridge:hist')) || [];
  await store.set('bridge:hist', [...hist.filter((h) => h.id !== job.id), { id: job.id, q: job.q, a: done.text.slice(0, 8000), at: job.at, status: done.status, error: done.error }].slice(-HISTORY));
  if (ok && done.text) await store.set('bridge:last', { q: job.q.slice(0, 500), a: done.text.slice(0, 1500), at: Date.now() });
  return done;
}

export async function bridgeStatus(store) {
  const [pc, set, session, hist] = await Promise.all([activeDevice(store), bridgeSettings(store), store.get('bridge:session'), store.get('bridge:hist')]);
  const job = await currentJob(store);
  return {
    paired: !!pc,
    device: pc?.name || null,
    online: online(pc),
    ready: !!pc?.bridge?.ready,
    dir: pc?.bridge?.dir || null,
    settings: set,
    session: !!session,
    job: job ? { id: job.id, q: job.q, text: job.text, status: job.status, error: job.error, at: job.at } : null,
    history: [...(hist || [])].reverse(),
  };
}

export class BridgeError extends Error {}

/**
 * Yeni soru baslatir. queue: yardimcinin kuyruguna eylem koyan fonksiyon.
 * memory: yeni oturumun basina eklenecek hafiza ozeti (yalnizca yeni konu ise kullanilir).
 */
export async function startBridge(store, queue, { prompt, fresh = false, memory = '' }) {
  const q = String(prompt || '').trim().slice(0, 8000);
  if (!q) throw new BridgeError('Claude\'a ne sorayım?');
  const pc = await activeDevice(store);
  if (!pc) throw new BridgeError('Bilgisayar yardımcısı eşleşmemiş; Claude köprüsü onunla çalışır.');
  if (!online(pc)) throw new BridgeError('Bilgisayardaki yardımcı şu an bağlı değil.');
  const prev = await currentJob(store);
  if (prev && (prev.status === 'running' || prev.status === 'queued')) {
    // Tek seferde tek soru: yenisi gelince eskisi durdurulur
    await queue([{ do: 'claude_dur', job: prev.id }]);
    await finish(store, prev, { ok: false, error: 'durduruldu' });
  }
  if (fresh) await store.set('bridge:session', null);
  const resume = fresh ? null : await store.get('bridge:session');
  const id = randomBytes(6).toString('hex');
  const job = { id, dev: pc.id, q, text: '', status: 'queued', at: Date.now(), lastAt: 0, seq: -1, error: null, cancel: false };
  await store.set('bridge:job', job);
  const action = { do: 'claude_sor', job: id, prompt: q, ...(resume ? { resume } : {}), ...(!resume && memory ? { memory: String(memory).slice(0, 8000) } : {}) };
  if (!(await queue([action]))) throw new BridgeError('Bilgisayar yardımcısı eşleşmemiş.');
  return job;
}

/** Yardimcidan gelen parca. Doner: {cancel} */
export async function bridgePart(store, body = {}, devId = null) {
  const job = await store.get('bridge:job');
  const id = String(body.id || '');
  if (!job || job.id !== id || (job.dev && devId && job.dev !== devId)) return { cancel: true }; // bilinmeyen ya da eski is: durdur
  if (job.status !== 'running' && job.status !== 'queued') return { cancel: true };
  const seq = Number(body.seq);
  if (Number.isFinite(seq) && seq <= job.seq) return { cancel: job.cancel }; // tekrar gelen parca
  const next = { ...job, status: 'running', lastAt: Date.now(), seq: Number.isFinite(seq) ? seq : job.seq + 1 };
  next.text = (job.text + String(body.text || '')).slice(0, MAX_TEXT);
  if (typeof body.session === 'string' && /^[A-Za-z0-9][\w-]{7,79}$/.test(body.session)) await store.set('bridge:session', body.session);
  if (body.done) {
    await finish(store, next, { ok: !!body.ok, error: body.ok ? null : String(body.error || 'Claude cevap veremedi.').slice(0, 300), cost: typeof body.cost === 'number' ? body.cost : null, denials: Number(body.denials) || 0 });
    return { cancel: false };
  }
  await store.set('bridge:job', next);
  return { cancel: next.cancel };
}

/** Sayfanin kisa araliklarla okudugu parca: from'dan sonrasi. */
export async function bridgeRead(store, id, from = 0) {
  const job = await currentJob(store);
  if (!job || job.id !== id) {
    const h = ((await store.get('bridge:hist')) || []).find((x) => x.id === id);
    if (!h) return { status: 'missing', text: '', len: 0 };
    return { status: h.status, text: h.a.slice(from), len: h.a.length, error: h.error };
  }
  const f = Math.max(0, Math.min(Number(from) || 0, job.text.length));
  return { status: job.status, text: job.text.slice(f), len: job.text.length, error: job.error };
}

export async function cancelBridge(store, queue) {
  const job = await currentJob(store);
  if (!job || (job.status !== 'running' && job.status !== 'queued')) return false;
  await store.set('bridge:job', { ...job, cancel: true });
  await queue([{ do: 'claude_dur', job: job.id }]);
  // Yardimci durdugunu bildirene kadar beklemeden sayfada da biter
  await finish(store, job, { ok: false, error: 'durduruldu' });
  return true;
}

export async function newTopic(store) {
  await store.set('bridge:session', null);
  await store.set('bridge:last', null);
}

/** Yardimcinin acilista bildirdigi kopru bilgisi (klasor adi, hazir mi). */
export function helloInfo(body = {}) {
  const b = body.bridge || {};
  return { ready: !!b.ready, dir: b.dir ? String(b.dir).slice(0, 80) : null };
}

// ---- Sesli komutlar ----------------------------------------------------------
// Konusmayi yaziya ceviren model "Claude"u farkli yazabilir.
const CL = String.raw`(?:claude|clode|klod|kloud|clod|klavd|cloud)`;
const SUF = String.raw`(?:['’]?\s?(?:a|e|ya|ye|ı|i|u|ü|ın|in|un|ün|la|le|yla|yle|da|de))?`;
const ASK_RE = new RegExp(String.raw`(?:^|[^\p{L}])${CL}${SUF}\s+(?:şunu\s+|bunu\s+)?(?:sor|danış|sorar\s+m[ıi]s[ıi]n|soralım)(?=$|[^\p{L}])`, 'iu');
const FWD_RE = new RegExp(String.raw`(?:^|[^\p{L}])(?:bunu|şunu|onu|bu\s+soruyu)\s+${CL}${SUF}\s+(?:ilet|gönder|aktar|sor)(?=$|[^\p{L}])`, 'iu');
const CONT_RE = new RegExp(String.raw`(?:^|[^\p{L}])${CL}\s+ile\s+devam(?:\s+et)?(?=$|[^\p{L}])`, 'iu');
const NEW_RE = /(?:^|[^\p{L}])yeni\s+konu(?=$|[^\p{L}])/iu;
const MODE_RE = /k[öo]pr[üu]\s+mod(?:u|unu)?\s+(a[çc]|kapat)/iu;
const STOP_RE = /^\s*(?:n[eö]r[vf]\W*)?(?:dur|durdur|sus|iptal|yeter|tamam\s+yeter)\W*$/iu;
const MENTION_RE = new RegExp(String.raw`(?:^|[^\p{L}])${CL}`, 'iu');
const WAKE_RE = /^\s*(?:hey\s+)?n[eö]r[vf]\w*\W*/iu;

const clean = (s) => String(s || '').replace(/^[\s:,.;-]+|[\s:,;-]+$/g, '').trim();

/**
 * Cumlenin kopru komutu olup olmadigini soyler (saf; testlerde kullanilir).
 * @returns {null | {op:'ask'|'forward'|'continue'|'new'|'stop'|'mode', prompt?:string, fresh?:boolean, on?:boolean}}
 */
export function bridgeIntent(text, { mode = false, running = false } = {}) {
  const t = String(text || '').replace(WAKE_RE, '').trim();
  if (!t) return null;
  const m = t.match(MODE_RE);
  if (m) return { op: 'mode', on: /a[çc]/i.test(m[1]) };
  if (running && STOP_RE.test(t)) return { op: 'stop' };
  const fresh = NEW_RE.test(t) && (MENTION_RE.test(t) || mode);
  let r = t.match(FWD_RE);
  if (r) return { op: 'forward', prompt: clean(t.slice(r.index + r[0].length)), fresh };
  r = t.match(ASK_RE);
  if (r) {
    const after = clean(t.slice(r.index + r[0].length));
    const before = clean(t.slice(0, r.index).replace(NEW_RE, ''));
    return { op: 'ask', prompt: after || before, fresh };
  }
  r = t.match(CONT_RE);
  if (r) return { op: 'continue', prompt: clean(t.slice(r.index + r[0].length)) || 'Devam et.' };
  if (fresh) {
    const rest = clean(t.replace(NEW_RE, '').replace(new RegExp(String.raw`${CL}${SUF}`, 'iu'), '').replace(/^(?:aç|başlat|başla|ile|için)\b/iu, ''));
    return { op: 'new', prompt: rest };
  }
  if (mode) return { op: 'ask', prompt: t };
  return null;
}
