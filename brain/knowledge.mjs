// Nerv'in kalici bilgi tabani ("Adil hakkinda").
// Adil'in kendi verdigi basilikli kayitlar (kimlik, kisiler, projeler, planlar, tercihler, notlar)
// ve uzun belgeler. Her sohbette sistem istemine eklenir; degismeyen kisim istem onbellegine girer.
//
// Saklama (store):
//   kb            -> { seq, items: [{id, kind, title, text, at}], docs: [{id, title, summary, chars, parts, at}] }
//   kbdoc:<id>:<n> -> belgenin n. parcasi (Durable Object deger sinirina takilmamak icin bolunur)
//   kbset         -> { toGroq: false, useDrive: true }
//   kb:pending    -> { op: 'add'|'del', ..., at }  sesle "hatirlayayim mi / sileyim mi" onayi bekleyen is
//
// Bu dosyada ve testlerde Adil'e ait gercek bilgi yoktur; icerigi Adil Ayarlar'dan kendisi girer.

export const KINDS = { kimlik: 'Kimlik', kisiler: 'Kişiler', projeler: 'Projeler', planlar: 'Planlar', tercihler: 'Tercihler', not: 'Notlar' };
export const KB_LIMITS = {
  title: 120,
  itemText: 4000,
  items: 400,
  docs: 60,
  docChars: 400_000, // tek belge en fazla
  partChars: 150_000, // belge parcasi
  coreChars: 24_000, // ~6-8k token: bunun altinda her sey (belgeler dahil) her sohbette tam gider
  chunkChars: 900, // arama parcasi
  pickChars: 6000, // sohbette eklenecek ilgili parca toplami
};
const PENDING_MS = 3 * 60 * 1000;

const clean = (s, n) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, n);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function normKind(k) {
  const a = String(k || '').toLocaleLowerCase('tr').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ç/g, 'c').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ğ/g, 'g');
  if (KINDS[a]) return a;
  if (/^kim/.test(a)) return 'kimlik';
  if (/^kis|^insan|^aile/.test(a)) return 'kisiler';
  if (/^proj/.test(a)) return 'projeler';
  if (/^plan|^hedef/.test(a)) return 'planlar';
  if (/^terc|^sev|^zevk/.test(a)) return 'tercihler';
  return 'not';
}

export class KbError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export async function loadKb(store) {
  const kb = (await store.get('kb')) || {};
  return { seq: kb.seq || 0, items: kb.items || [], docs: kb.docs || [] };
}

export async function kbSettings(store) {
  const s = (await store.get('kbset')) || {};
  return { toGroq: s.toGroq === true, useDrive: s.useDrive !== false };
}

export async function saveKbSettings(store, body = {}) {
  const cur = await kbSettings(store);
  const next = { toGroq: body.toGroq === undefined ? cur.toGroq : body.toGroq === true, useDrive: body.useDrive === undefined ? cur.useDrive : body.useDrive !== false };
  await store.set('kbset', next);
  return next;
}

// ---- Kayitlar --------------------------------------------------------------

export async function addItem(store, { kind, title, text }) {
  const t = clean(text, KB_LIMITS.itemText);
  if (!t) throw new KbError('Kayıt metni boş.');
  const kb = await loadKb(store);
  if (kb.items.length >= KB_LIMITS.items) throw new KbError(`Hafızada en fazla ${KB_LIMITS.items} kayıt olabilir; eskileri sil ya da belgeye dönüştür.`);
  kb.seq += 1;
  const item = { id: `k${kb.seq}`, kind: normKind(kind), title: clean(title, KB_LIMITS.title) || oneLine(t).slice(0, 60), text: t, at: Date.now() };
  kb.items.push(item);
  await store.set('kb', kb);
  return item;
}

export async function updateItem(store, id, { kind, title, text }) {
  const kb = await loadKb(store);
  const item = kb.items.find((i) => i.id === id);
  if (!item) throw new KbError('Kayıt bulunamadı.', 404);
  if (text !== undefined) {
    const t = clean(text, KB_LIMITS.itemText);
    if (!t) throw new KbError('Kayıt metni boş.');
    item.text = t;
  }
  if (title !== undefined) item.title = clean(title, KB_LIMITS.title) || item.title;
  if (kind !== undefined) item.kind = normKind(kind);
  item.at = Date.now();
  await store.set('kb', kb);
  return item;
}

// ---- Belgeler --------------------------------------------------------------

async function writeDocText(store, id, text, oldParts = 0) {
  const parts = Math.max(1, Math.ceil(text.length / KB_LIMITS.partChars));
  for (let n = 0; n < parts; n++) await store.set(`kbdoc:${id}:${n}`, text.slice(n * KB_LIMITS.partChars, (n + 1) * KB_LIMITS.partChars));
  for (let n = parts; n < oldParts; n++) await store.set(`kbdoc:${id}:${n}`, null);
  return parts;
}

export async function docText(store, doc) {
  const parts = await Promise.all(Array.from({ length: doc.parts || 1 }, (_, n) => store.get(`kbdoc:${doc.id}:${n}`)));
  return parts.map((p) => p || '').join('');
}

/** Uzun metinler eklenirken bir kez ozetlenir; ozet her sohbette, metnin ilgili parcalari soruya gore gider. */
async function summaryFor(text, summarize) {
  if (text.length <= 1500) return oneLine(text);
  if (summarize) {
    try {
      const s = oneLine(await summarize(text.slice(0, 120_000)));
      if (s) return s.slice(0, 1500);
    } catch { /* ozetlenemezse basi kullanilir */ }
  }
  return `${oneLine(text).slice(0, 600)}…`;
}

export async function addDoc(store, { title, text }, summarize = null) {
  const t = clean(text, KB_LIMITS.docChars + 1);
  if (t.length < 20) throw new KbError('Belge metni çok kısa.');
  if (t.length > KB_LIMITS.docChars) throw new KbError(`Belge en fazla ${KB_LIMITS.docChars.toLocaleString('tr-TR')} karakter olabilir; parçalara bölüp ekle.`);
  const kb = await loadKb(store);
  if (kb.docs.length >= KB_LIMITS.docs) throw new KbError(`En fazla ${KB_LIMITS.docs} belge eklenebilir.`);
  kb.seq += 1;
  const id = `b${kb.seq}`;
  const parts = await writeDocText(store, id, t);
  const doc = { id, title: clean(title, KB_LIMITS.title) || oneLine(t).slice(0, 60), summary: await summaryFor(t, summarize), chars: t.length, parts, at: Date.now() };
  kb.docs.push(doc);
  await store.set('kb', kb);
  return doc;
}

export async function updateDoc(store, id, { title, text }, summarize = null) {
  const kb = await loadKb(store);
  const doc = kb.docs.find((d) => d.id === id);
  if (!doc) throw new KbError('Belge bulunamadı.', 404);
  if (title !== undefined) doc.title = clean(title, KB_LIMITS.title) || doc.title;
  if (text !== undefined) {
    const t = clean(text, KB_LIMITS.docChars + 1);
    if (t.length < 20) throw new KbError('Belge metni çok kısa.');
    if (t.length > KB_LIMITS.docChars) throw new KbError('Belge çok uzun.');
    doc.parts = await writeDocText(store, id, t, doc.parts);
    doc.chars = t.length;
    doc.summary = await summaryFor(t, summarize);
  }
  doc.at = Date.now();
  await store.set('kb', kb);
  return doc;
}

export async function removeEntry(store, id) {
  const kb = await loadKb(store);
  const item = kb.items.find((i) => i.id === id);
  const doc = kb.docs.find((d) => d.id === id);
  if (!item && !doc) throw new KbError('Kayıt bulunamadı.', 404);
  kb.items = kb.items.filter((i) => i.id !== id);
  kb.docs = kb.docs.filter((d) => d.id !== id);
  if (doc) for (let n = 0; n < (doc.parts || 1); n++) await store.set(`kbdoc:${id}:${n}`, null);
  await store.set('kb', kb);
  return item || doc;
}

export async function clearKb(store) {
  const kb = await loadKb(store);
  for (const d of kb.docs) for (let n = 0; n < (d.parts || 1); n++) await store.set(`kbdoc:${d.id}:${n}`, null);
  await store.set('kb', { seq: kb.seq, items: [], docs: [] });
  await store.set('kb:pending', null);
}

/** Her seyi (belge metinleri dahil) disa aktarir. */
export async function exportKb(store) {
  const kb = await loadKb(store);
  const docs = await Promise.all(kb.docs.map(async (d) => ({ ...d, text: await docText(store, d) })));
  return { nerv: 'hafiza', version: 1, exportedAt: new Date().toISOString(), settings: await kbSettings(store), items: kb.items, docs: docs.map(({ parts, ...d }) => d) };
}

// ---- Arama (BM25) -----------------------------------------------------------

const STOP = new Set('ve ile ama fakat veya ya da de da ki mi mı mu mü bu şu o bir için gibi daha çok en ne neden nasıl hangi kadar olan olarak sonra önce her şey ben sen biz siz onlar beni bana benim senin onun bunu şunu nerv adil var yok evet hayır'.split(' ').map((w) => fold(w)));

function fold(s) {
  return String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u');
}

/** Turkce icin kaba kok: eklemeli dilde "kiralar/kirayi/kira" ayni kume. */
export function terms(text) {
  return fold(text).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (/^\d+$/.test(w) ? w : w.slice(0, 5)));
}

/** Metni ~900 karakterlik parcalara boler (paragraf/cumle sinirinda). */
export function chunkText(text, size = KB_LIMITS.chunkChars) {
  const out = [];
  let cur = '';
  const pieces = String(text || '').split(/\n{2,}|(?<=[.!?…])\s+/u);
  for (const p of pieces) {
    const s = p.trim();
    if (!s) continue;
    if (cur && cur.length + s.length + 1 > size) { out.push(cur); cur = ''; }
    if (s.length > size) {
      for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
    } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * BM25 ile sorguya en uygun parcalari secer.
 * @param {{source:string, text:string}[]} chunks
 */
export function bm25(chunks, query, { maxChars = KB_LIMITS.pickChars, k1 = 1.4, b = 0.75 } = {}) {
  const q = [...new Set(terms(query))];
  if (!q.length || !chunks.length) return [];
  const docs = chunks.map((c) => { const t = terms(c.text); const tf = new Map(); for (const w of t) tf.set(w, (tf.get(w) || 0) + 1); return { c, tf, len: t.length }; });
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const df = new Map(q.map((w) => [w, docs.filter((d) => d.tf.has(w)).length]));
  const N = docs.length;
  const scored = docs.map((d) => {
    let score = 0;
    for (const w of q) {
      const f = d.tf.get(w) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)));
    }
    return { ...d.c, score };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
  const out = [];
  let used = 0;
  for (const s of scored) {
    if (used + s.text.length > maxChars) continue;
    out.push(s);
    used += s.text.length;
  }
  return out;
}

// ---- Sistem istemine giden bilgi ---------------------------------------------

function itemLine(i) {
  return `- [${i.id}] ${i.title}: ${oneLine(i.text)}`;
}

/**
 * Degismeyen (onbellege giren) cekirdek metin ve soruya gore secilecek parca havuzu.
 * Cekirdek yalnizca kayitlar degisince degisir; saat, gunluk gibi degisken bilgi buraya girmez.
 */
export async function kbCore(store) {
  const kb = await loadKb(store);
  if (!kb.items.length && !kb.docs.length) return { core: '', pool: [], kb };
  const order = Object.keys(KINDS);
  const items = [...kb.items].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const lines = [];
  const pool = [];
  let used = 0;
  let lastKind = '';
  const overflow = [];
  for (const i of items) {
    const line = itemLine(i);
    if (used + line.length > KB_LIMITS.coreChars) { overflow.push(i); continue; }
    if (i.kind !== lastKind) { lines.push(`${KINDS[i.kind]}:`); lastKind = i.kind; }
    lines.push(line);
    used += line.length;
  }
  if (overflow.length) {
    lines.push(`Diğer kayıtlar (yalnızca başlık; ilgili olanların metni soruya göre ayrıca verilir): ${overflow.map((i) => `[${i.id}] ${i.title}`).join('; ')}`);
    for (const i of overflow) pool.push({ source: `${i.id} ${i.title}`, text: oneLine(i.text) });
  }
  if (kb.docs.length) {
    const texts = await Promise.all(kb.docs.map((d) => docText(store, d)));
    const total = texts.reduce((s, t) => s + t.length, 0);
    const full = used + total <= KB_LIMITS.coreChars;
    lines.push('Belgeler:');
    kb.docs.forEach((d, n) => {
      if (full) lines.push(`- [${d.id}] ${d.title} (tam metin):\n${texts[n]}`);
      else {
        lines.push(`- [${d.id}] ${d.title} (özet): ${d.summary}`);
        for (const c of chunkText(texts[n])) pool.push({ source: `${d.id} ${d.title}`, text: c });
      }
    });
  }
  const core = `Adil hakkında bilinenler (Adil'in kendi verdiği kalıcı hafıza; köşeli parantezdeki kayıt numaralarını yalnızca komutlarda kullan, sesli okuma):\n${lines.join('\n')}`;
  return { core, pool, kb };
}

/** Drive'daki rapor metinleri (Ayarlar'da kapatilabilir) aramaya katilir. */
async function drivePool(store) {
  const index = (await store.get('drive:index')) || [];
  const files = await Promise.all(index.slice(0, 60).map((f) => store.get(`drive:file:${f.id}`)));
  const pool = [];
  for (const f of files) if (f?.text) for (const c of chunkText(f.text)) pool.push({ source: `Drive: ${f.project ? `${f.project} / ` : ''}${f.name}`, text: c });
  return pool;
}

/**
 * Sohbet/arastirma icin bilgi tabani baglami.
 * @returns {Promise<{core:string, relevant:string, approxTokens:number}>}
 */
export async function kbContext(store, query, { maxChars = KB_LIMITS.pickChars } = {}) {
  const { core, pool } = await kbCore(store);
  const settings = await kbSettings(store);
  const all = settings.useDrive ? [...pool, ...(await drivePool(store))] : pool;
  const picked = bm25(all, query, { maxChars });
  const relevant = picked.length ? `Soruyla ilgili olabilecek hafıza ve belge parçaları:\n${picked.map((p) => `[${p.source}] ${p.text}`).join('\n')}` : '';
  return { core, relevant, approxTokens: Math.round((core.length + relevant.length) / 3.5) };
}

export async function kbStatus(store) {
  const { core, pool, kb } = await kbCore(store);
  return {
    kinds: KINDS,
    items: kb.items,
    docs: kb.docs.map(({ parts, ...d }) => d),
    settings: await kbSettings(store),
    stats: { coreChars: core.length, approxTokens: Math.round(core.length / 3.5), retrieval: pool.length > 0 },
  };
}

// ---- Sesle onay bekleyen isler ------------------------------------------------

export async function setPending(store, p) {
  await store.set('kb:pending', p ? { ...p, at: Date.now() } : null);
}

export async function getPending(store) {
  const p = await store.get('kb:pending');
  return p && Date.now() - p.at < PENDING_MS ? p : null;
}
