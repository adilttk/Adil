// Claude koprusu (sunucu tarafi): Nerv sorusunu bilgisayardaki yardimciya iletir,
// yardimcinin claude -p ciktisini parca parca toplar, sayfa da bunu kisa araliklarla okur.
// Kopru cagrilari Adil'in Claude aboneligiyle calisir; Nerv'in aylik API butcesinden dusmez.
import { randomBytes } from 'node:crypto';
import { activeDevice, isOnline, getRules, addRule } from './devices.mjs';
import { notify } from './push.mjs';
import { approvalQuestion } from './sesli.mjs';

const QUEUE_WAIT_MS = 45_000; // yardimci soruyu bu surede almadiysa is duser
const SILENT_MS = 60_000; // calisirken bu kadar parca gelmezse is duser
const MAX_TEXT = 60_000;
const HISTORY = 15;

// mode: null = otomatik (etkin makine is modunda ve bagliyken acik), true/false = Adil'in sectigi (sunucuda saklanir)
const DEFAULTS = { mode: null, memory: true };

export async function bridgeSettings(store) {
  const raw = { ...DEFAULTS, ...((await store.get('bridge:set')) || {}) };
  if (typeof raw.mode !== 'boolean') raw.mode = null;
  return raw;
}

/** Kopru modu su an acik mi: secildiyse secilen; secilmediyse etkin makine is modunda ve bagliysa acik. */
export async function effectiveMode(store, set = null) {
  const s = set || await bridgeSettings(store);
  if (typeof s.mode === 'boolean') return s.mode;
  const pc = await activeDevice(store);
  return !!(pc?.workMode && online(pc));
}

export async function saveBridgeSettings(store, body = {}) {
  const cur = await bridgeSettings(store);
  const mode = typeof body.mode === 'boolean' ? body.mode : body.mode === 'auto' ? null : cur.mode;
  const next = { mode, memory: typeof body.memory === 'boolean' ? body.memory : cur.memory };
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
  return finish(store, { ...job, silent: true }, { ok: false, error });
}

async function finish(store, job, { ok, error = null, cost = null, denials = 0 }) {
  const done = { ...job, status: ok ? 'done' : (error === 'durduruldu' ? 'cancelled' : 'error'), error: ok ? null : error, cost, denials, endAt: Date.now() };
  await store.set('bridge:job', done);
  const hist = (await store.get('bridge:hist')) || [];
  await store.set('bridge:hist', [...hist.filter((h) => h.id !== job.id), { id: job.id, q: job.q, a: done.text.slice(0, 8000), at: job.at, status: done.status, error: done.error }].slice(-HISTORY));
  if (ok && done.text) await store.set('bridge:last', { q: job.q.slice(0, 500), a: (done.result || done.text).slice(0, 1500), at: Date.now() });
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
    settings: { ...set, mode: await effectiveMode(store, set), auto: set.mode === null },
    session: !!session,
    job: job ? { id: job.id, q: job.q, text: job.text, status: job.status, error: job.error, at: job.at } : null,
    history: [...(hist || [])].reverse(),
    work: !!pc?.workMode,
    trust: pc?.workMode && pc?.trust === 'rahat' ? 'rahat' : 'dikkatli',
    version: pc?.bridge?.version || null,
    workLocal: !!pc?.bridge?.work,
    gitBash: typeof pc?.bridge?.gitBash === 'boolean' ? pc.bridge.gitBash : null,
    tools: (await store.get('bridge:tools')) || null,
    approvals: await pendingApprovals(store),
    audit: ((await store.get('bridge:audit')) || []).slice(-40).reverse(),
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
  const sess = fresh ? null : sessionOf(await store.get('bridge:session'));
  const resume = sess?.id || null;
  const id = randomBytes(6).toString('hex');
  const job = { id, dev: pc.id, work: !!pc.workMode, q, text: '', status: 'queued', at: Date.now(), lastAt: 0, seq: -1, error: null, cancel: false };
  await store.set('bridge:job', job);
  // Is modu: makine Ayarlar'da acikken; hatirlanan (yalnizca "sor" kademesi) kurallar da gider
  const work = pc.workMode ? { mode: 'is', rules: await getRules(store, pc.id), trust: pc.trust === 'rahat' ? 'rahat' : 'dikkatli' } : {};
  const action = { do: 'claude_sor', job: id, prompt: q, ...work, ...(resume ? { resume, ...(sess.where ? { resumeWhere: sess.where } : {}) } : {}), ...(memory ? { memory: String(memory).slice(0, 8000) } : {}) };
  if (!(await queue([action]))) throw new BridgeError('Bilgisayar yardımcısı eşleşmemiş.');
  return job;
}

/** Saklanan oturum: eski surumlerde duz metin (kimlik), simdi {id, where}. */
export function sessionOf(v) {
  if (typeof v === 'string' && v) return { id: v, where: null };
  if (v && typeof v === 'object' && typeof v.id === 'string' && v.id) return { id: v.id, where: typeof v.where === 'string' ? v.where : null };
  return null;
}

/** Yardimcidan gelen parca. Doner: {cancel} */
export async function bridgePart(store, body = {}, devId = null) {
  const job = await store.get('bridge:job');
  const id = String(body.id || '');
  if (!job || job.id !== id || (job.dev && devId && job.dev !== devId)) return { cancel: true }; // bilinmeyen ya da eski is: durdur
  // Sessizlikten dusurulmus is: yardimci baglantiyi geri bulup SONUCU getirirse kabul edilir (sonuc kaybolmasin)
  const late = job.silent && job.status === 'error' && body.done === true;
  if (job.status !== 'running' && job.status !== 'queued' && !late) return { cancel: true };
  const seq = Number(body.seq);
  if (Number.isFinite(seq) && seq <= job.seq) return { cancel: job.cancel }; // tekrar gelen parca
  const next = { ...job, status: 'running', error: null, silent: false, lastAt: Date.now(), seq: Number.isFinite(seq) ? seq : job.seq + 1 };
  next.text = (job.text + String(body.text || '')).slice(0, MAX_TEXT);
  if (Array.isArray(body.audit) && body.audit.length) await addAudit(store, body.audit.slice(0, 50).map((e) => cleanAudit(e, job.id)));
  // Claude'un o calismada gordugu araclar (bir kez, ilk parcayla gelir)
  if (Array.isArray(body.tools)) {
    const list = body.tools.slice(0, 60).map((t) => String(t).replace(/[^\w:.-]/g, '').slice(0, 60)).filter(Boolean);
    await store.set('bridge:tools', { at: Date.now(), job: job.id, work: !!job.work, list, warning: body.toolsWarning ? String(body.toolsWarning).slice(0, 300) : null });
  }
  // Oturum kimligi, olustugu makine+kullanici+klasor ozetiyle ("where") saklanir; yardimci sifirlarsa silinir
  if (body.sessionReset === true) await store.set('bridge:session', null);
  if (typeof body.session === 'string' && /^[A-Za-z0-9][\w-]{7,79}$/.test(body.session)) {
    const where = typeof body.where === 'string' && /^[0-9a-f]{16}$/.test(body.where) ? body.where : null;
    const cur = sessionOf(await store.get('bridge:session'));
    if (cur?.id !== body.session || cur?.where !== where) await store.set('bridge:session', { id: body.session, where });
  }
  if (body.done) {
    if (typeof body.result === "string" && body.result) next.result = body.result.slice(0, MAX_TEXT);
    await finish(store, next, { ok: !!body.ok, error: body.ok ? null : String(body.error || 'Claude cevap veremedi.').slice(0, 300), cost: typeof body.cost === 'number' ? body.cost : null, denials: Number(body.denials) || 0 });
    // Uzun is bitti: istege bagli bilgi bildirimi (varsayilan kapali)
    if (Date.now() - (job.at || 0) > 60_000) await notify(store, { kind: 'is', title: 'Nerv', body: body.ok ? 'Claude işini bitirdi. Bakar mısın?' : 'Claude işi bitiremedi. Bakar mısın?', url: '/', tag: `is-${job.id}` });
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
  return { status: job.status, text: job.text.slice(f), len: job.text.length, error: job.error, lastAt: job.lastAt || job.at, ...(job.result ? { result: job.result } : {}), approvals: (await pendingApprovals(store)).filter((a) => a.job === job.id) };
}

export async function cancelBridge(store, queue) {
  const job = await currentJob(store);
  // "dur": bekleyen onaylar da reddedilir
  for (const a of await pendingApprovals(store)) await closeApproval(store, a.id, 'deny', 'durduruldu');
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
  return { ready: !!b.ready, dir: b.dir ? String(b.dir).slice(0, 80) : null, work: b.work === true, beyin: b.beyin === true, dev: b.dev === true, workDirs: Array.isArray(b.workDirs) ? b.workDirs.slice(0, 5).map((d) => String(d).slice(0, 80)) : [], ...(typeof b.gitBash === 'boolean' ? { gitBash: b.gitBash } : {}), ...(b.platform ? { platform: String(b.platform).slice(0, 10) } : {}), ...(b.version ? { version: String(b.version).replace(/[^0-9a-z.\-]/gi, '').slice(0, 20) } : {}) };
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
const PANEL_RE = /(?:k[öo]pr[üu]|claude|klod|clode)\S*\s+(?:k[öo]pr[üu]s[üu]n?[üu]?\s+)?panel\S*\s+(?:a[çc]|g[öo]ster|getir)/iu;
const STOP_RE = /^\s*(?:n[eö]r[vf]\W*)?(?:dur|durdur|sus|iptal|yeter|tamam\s+yeter)\W*$/iu;
// Kopru modunda bile Nerv'de kalanlar: durdurma, hafiza, panel/ayar komutlari, "detay ver", Trendyol onaylari
const LOCAL_RE = /(?:^|[^\p{L}])(?:hat[ıi]rla|unut|not\s+al|akl[ıi]nda\s+tut|haf[ıi]za|panel|ayarlar[ıi]?\s+(?:a[çc]|g[öo]ster)|sesi\s+(?:a[çc]|k[ıi]s|y[üu]kselt|azalt)|detay|devam[ıi]n[ıi]\s+oku|ayr[ıi]nt[ıi]|hepsini\s+oku|[üu]r[üu]n[üu]?\s+g[öo]nder|uyand[ıi]rma)/iu;
// Kopru modunda da Nerv'in kendi araclarinin karsiladigi konular (Trendyol, saat/tarih, hava, doviz, gundem, notlar, harcama, pencere)
const NERV_TOPIC_RE = /(?:^|[^\p{L}])(?:trendyol|ma[ğg]aza|sipari[şs]|ciro|sat[ıi][şs]lar?[ıi]?\b|m[üu][şs]teri\s+soru|cevaps[ıi]z\s+soru|stok|iade|kargo|saat\s+ka[çc]|tarih|g[üu]nlerden|hava\s+(?:durumu|nas[ıi]l)|hava\b|ya[ğg]mur|s[ıi]cakl[ıi]k|derece|d[öo]viz|dolar|euro|avro|sterlin|alt[ıi]n|kur\b|kurlar|g[üu]ndem|takvim|toplant[ıi]|randevu|hat[ıi]rlat|notlar[ıi]?m?|harcama|b[üu]t[çc]e|masraf|pencere|ekran[ıi]?\s+(?:a[çc]|kapat))/iu;
// Bilgisayarda/sunucuda is anlatan sozler Claude'a gider (belirsizse de Claude)
const WORK_RE = /(?:^|[^\p{L}])(?:dosya|klas[öo]r|kod|script|betik|komut|terminal|powershell|bash|git\b|github|commit|deploy|yay[ıi]nla|sunucu|bilgisayar|masa[üu]st|excel|csv|pdf|rapor\s+(?:yaz|haz[ıi]rla|olu[şs]tur)|ara[şs]t[ıi]r|program|uygulama|site(?:yi|nin|de|ye)?\b|sayfa(?:y[ıi]|s[ıi]n[ıi])\s+(?:d[üu]zelt|g[üu]ncelle|yap)|api\b|veritaban|claude)/iu;

/** Kopru modunda bu soz Nerv'de mi cozulmeli? Ucuz kural; belirsizse false (Claude'a gider). */
export function nervHandles(text) {
  const t = String(text || '');
  return !WORK_RE.test(t) && (LOCAL_RE.test(t) || NERV_TOPIC_RE.test(t));
}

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
  if (PANEL_RE.test(t)) return { op: 'panel' };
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
  // Kopru modu: hitap edilen her soz Claude'a; yerel komutlar ve durdurma Nerv'de kalir
  if (mode && !STOP_RE.test(t) && !LOCAL_RE.test(t) && !nervHandles(t)) return { op: 'ask', prompt: t, viaMode: true };
  return null;
}

// ---- Is modu onaylari ----------------------------------------------------------
// Yardimci kuralla siniflandirir ve gerekiyorsa onay ister; KARAR yalnizca Nerv sayfasindan
// (ekran dugmesi, ya da sesle: "sor" icin evet; "hepsor" icin yalnizca kayitli ses profiliyle eslesen ses) gelir.
// Cihaz anahtari onay veremez, model ciktisi onay sayilmaz, onay tek istek icin tek seferliktir.

export const APPROVAL_MS = 5 * 60_000;

const cleanAudit = (e, job) => ({
  t: typeof e.t === 'string' ? e.t.slice(0, 30) : new Date().toISOString(),
  job,
  olay: String(e.olay || 'izin').slice(0, 20),
  tool: e.tool ? String(e.tool).slice(0, 60) : undefined,
  kademe: e.kademe ? String(e.kademe).slice(0, 10) : undefined,
  karar: e.karar ? String(e.karar).slice(0, 10) : undefined,
  via: e.via ? String(e.via).slice(0, 80) : undefined,
  ok: typeof e.ok === 'boolean' ? e.ok : undefined,
  detail: String(e.detail || '').slice(0, 300),
});

async function addAudit(store, entries) {
  await store.set('bridge:audit', [...((await store.get('bridge:audit')) || []), ...entries].slice(-300));
}

async function allApprovals(store) {
  const now = Date.now();
  const list = (await store.get('bridge:approvals')) || [];
  let changed = false;
  for (const a of list) {
    if (a.status === 'pending' && now - a.at > APPROVAL_MS) { a.status = 'expired'; a.via = 'zaman aşımı'; changed = true; }
  }
  if (changed) await store.set('bridge:approvals', list);
  return list;
}

export async function pendingApprovals(store) {
  return (await allApprovals(store)).filter((a) => a.status === 'pending').map(({ id, job, tier, tool, reason, summary, detail, key, at }) => ({ id, job, tier, tool, reason, summary, detail, rememberable: tier === 'sor' && !!key, at }));
}

/** Yardimcinin onay istegi (cihaz anahtariyla). */
export async function createApproval(store, dev, body = {}) {
  const job = await store.get('bridge:job');
  if (!job || job.id !== body.job || job.dev !== dev.id || (job.status !== 'running' && job.status !== 'queued')) return { ok: false, error: 'İş bulunamadı.' };
  if (!dev.workMode) return { ok: false, error: 'Bu makinede iş modu kapalı.' };
  const tier = body.tier === 'sor' ? 'sor' : 'hepsor'; // bilinmeyen kademe en sikisi sayilir
  const id = String(body.id || '').replace(/[^\w-]/g, '').slice(0, 20);
  if (!id) return { ok: false, error: 'İstek kimliği yok.' };
  const a = {
    id, job: job.id, dev: dev.id, tier,
    tool: String(body.tool || '').slice(0, 60),
    reason: String(body.reason || '').slice(0, 120),
    summary: String(body.summary || '').slice(0, 120),
    detail: String(body.detail || '').slice(0, 2000),
    key: tier === 'sor' && typeof body.key === 'string' ? body.key.slice(0, 220) : null,
    at: Date.now(), status: 'pending', via: null, remember: false,
  };
  const list = (await allApprovals(store)).filter((x) => x.id !== id && Date.now() - x.at < 24 * 3600_000).slice(-50);
  await store.set('bridge:approvals', [...list, a]);
  await addAudit(store, [{ t: new Date().toISOString(), job: job.id, olay: 'onay-istendi', tool: a.tool, kademe: tier, detail: a.detail.slice(0, 300) }]);
  // Telefona bildirim: "her seferinde onay" kademesi hep, "sor" kademesi ayarla. Metin kisa; yol/komut yok.
  await notify(store, { kind: tier === 'hepsor' ? 'onay-c' : 'onay-b', title: 'Nerv izin istiyor', body: approvalQuestion(a), url: `/?onay=${id}`, tag: `onay-${id}` });
  return { ok: true };
}

/** Yardimci kararin sonucunu okur (karar veremez). */
export async function approvalStatus(store, dev, id) {
  const a = (await allApprovals(store)).find((x) => x.id === id && x.dev === dev.id);
  if (!a) return { status: 'deny', via: 'bilinmeyen istek' };
  return { status: a.status, via: a.via, remember: a.remember };
}

async function closeApproval(store, id, decision, via, remember = false) {
  const list = await allApprovals(store);
  const a = list.find((x) => x.id === id);
  if (!a || a.status !== 'pending') return null;
  a.status = decision === 'allow' ? 'allow' : 'deny';
  a.via = via;
  a.remember = remember;
  a.decidedAt = Date.now();
  await store.set('bridge:approvals', list);
  await addAudit(store, [{ t: new Date().toISOString(), job: a.job, olay: 'onay', tool: a.tool, kademe: a.tier, karar: a.status === 'allow' ? 'izin' : 'ret', via: `${via}${remember ? ' (hatırlanacak)' : ''}`, detail: a.detail.slice(0, 300) }]);
  return a;
}

/**
 * Adil'in karari. via: 'ekran' | 'ses' | 'yazi'. speakerOk: ses kayitli profille eslesti mi (sayfa olcer).
 * "hepsor" yalnizca ekran dugmesiyle ya da profili eslesen sesle onaylanir; "hatirla" yalnizca "sor" icin.
 */
export async function decideApproval(store, id, { allow, remember = false, via = 'ekran', speakerOk = false } = {}) {
  const a = (await allApprovals(store)).find((x) => x.id === id);
  if (!a) throw new BridgeError('Böyle bir onay isteği yok.');
  if (a.status !== 'pending') throw new BridgeError(a.status === 'expired' ? 'Onay süresi dolmuş.' : 'Bu istek zaten karara bağlandı.');
  if (!allow) return closeApproval(store, id, 'deny', via);
  if (remember && !(a.tier === 'sor' && a.key)) throw new BridgeError('Bu işlem hatırlanamaz; her seferinde sorulur.');
  if (a.tier === 'hepsor' && via === 'yazi') throw new BridgeError('Bu işlem yalnızca ekrandaki onay düğmesiyle ya da doğrulanmış sesinle onaylanır.');
  if (a.tier === 'hepsor' && via === 'ses' && !speakerOk) throw new BridgeError('Sesin doğrulanamadı. Bu işlem için ekrandaki onay düğmesine bas.');
  if (!['ekran', 'ses', 'yazi'].includes(via)) throw new BridgeError('Onay yolu bilinmiyor.');
  const done = await closeApproval(store, id, 'allow', via === 'ses' && a.tier === 'hepsor' ? 'ses (profil doğrulandı)' : via, !!remember);
  if (remember) await addRule(store, a.dev, a.key);
  return done;
}

const YES_RE = /^\s*(?:n[eö]r[vf]\W*)?(evet|onayla|onaylıyorum|onay|izin\s+ver|yap|tamam|olur)\b/iu;
const NO_RE2 = /^\s*(?:n[eö]r[vf]\W*)?(hay[ıi]r|reddet|yapma|izin\s+verme|iptal|vazge[çc])\b/iu;
const ALWAYS_RE = /\b(hep\s+yap|her\s+zaman|hatırla|bundan\s+sonra\s+sorma)\b/iu;

/** Bekleyen onaya sesli/yazili cevap. Cevap degilse null. */
export async function answerApproval(store, text, { via = 'ses', speakerOk = false } = {}) {
  const list = await pendingApprovals(store);
  if (!list.length) return null;
  const t = String(text || '').trim();
  if (t.split(/\s+/).length > 8) return null;
  const a = list[0];
  if (NO_RE2.test(t)) { await decideApproval(store, a.id, { allow: false, via }); return 'Reddettim, yapılmayacak.'; }
  if (!YES_RE.test(t)) return null;
  try {
    await decideApproval(store, a.id, { allow: true, remember: ALWAYS_RE.test(t), via, speakerOk });
    return ALWAYS_RE.test(t) ? 'Onayladım; bu makinede bunu bir daha sormayacağım.' : 'Onayladım.';
  } catch (e) {
    if (e instanceof BridgeError) return e.message;
    throw e;
  }
}
