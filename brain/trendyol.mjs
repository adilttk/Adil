// Trendyol satici (Marketplace v2.0) baglantisi: tek magaza.
// Okuma: siparisler, urunler/stok, musteri sorulari, iade talepleri (yalnizca GET).
// Yazma: YALNIZCA urun acma (createProducts v2). Gonderim tek kullanimlik onay belirteci ister;
// belirteci yalnizca Ayarlar/taslak ekranindaki dugme ya da Adil'in sesli "onayla"si dogurur, model degil.
// Musteri adi, adresi, telefonu, kimlik numarasi gibi kisisel veriler hicbir yere tasinmaz:
// cevaplardan yalnizca izin verilen alanlar secilir (beyaz liste).
// Belgeler: https://developers.trendyol.com/v2.0/ (2026-12-07'de okundu)

import { notify } from './push.mjs';
const BASE = { prod: 'https://apigw.trendyol.com', stage: 'https://stageapigw.trendyol.com' };
const base = (env) => globalThis.process?.env?.NERV_TRENDYOL_BASE || BASE[env] || BASE.prod;

export const TY = {
  ordersDays: 14, // getShipmentPackages en fazla 2 haftalik aralik
  pageSize: 200,
  maxOrderPages: 5,
  snapTtlMs: 60_000, // ozet en fazla dakikada bir yenilenir (siparis siniri dakikada 30 istek)
  productTtlMs: 5 * 60_000,
  catTtlMs: 7 * 24 * 3600_000, // kategori agaci haftada bir
  addrTtlMs: 24 * 3600_000, // adres servisi saatte 1 istek
  logMax: 100,
  imageMaxBytes: 1_500_000,
};

let doFetch = (...a) => fetch(...a);
/** Testlerde sahte Trendyol kullanmak icin. */
export function setTrendyolFetch(fn) { doFetch = fn; }

export class TyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const now = () => Date.now();
const dayOf = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const money = (n) => `${Number(n || 0).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} TL`;
const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[^a-z0-9]+/g, ' ').trim();
const rid = () => { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };

// ---- Ayarlar ---------------------------------------------------------------

async function cfg(store) {
  return (await store.get('ty')) || {};
}

export async function tyStatus(store) {
  const t = await cfg(store);
  return {
    configured: !!(t.sellerId && t.apiKey && t.apiSecret),
    sellerId: t.sellerId || '', // gizli degil; ekranda gosterilir
    env: t.env || 'prod',
    lowStock: t.lowStock ?? 3,
    notifyScreen: t.notifyScreen !== false,
    notifyVoice: t.notifyVoice === true,
    lastOk: t.lastOk || null,
    lastError: t.lastError || null,
  };
}

/** Bos birakilan gizli alan eskisini korur; sirlar sayfaya geri donmez. */
export async function saveTy(store, body = {}) {
  const t = await cfg(store);
  const clean = (v, n) => String(v ?? '').trim().slice(0, n);
  const next = { ...t };
  if (body.sellerId !== undefined) {
    const id = clean(body.sellerId, 20);
    if (id && !/^\d+$/.test(id)) throw new TyError('Satıcı ID yalnızca rakamlardan oluşur.');
    next.sellerId = id;
  }
  if (clean(body.apiKey, 200)) next.apiKey = clean(body.apiKey, 200);
  if (clean(body.apiSecret, 200)) next.apiSecret = clean(body.apiSecret, 200);
  if (body.env !== undefined) next.env = body.env === 'stage' ? 'stage' : 'prod';
  if (body.lowStock !== undefined) next.lowStock = Math.max(0, Math.min(1000, Number(body.lowStock) || 0));
  if (body.notifyScreen !== undefined) next.notifyScreen = body.notifyScreen !== false;
  if (body.notifyVoice !== undefined) next.notifyVoice = body.notifyVoice === true;
  await store.set('ty', next);
  await store.set('ty:snap', null);
  return tyStatus(store);
}

/** Baglantiyi kaldirir: anahtarlar, onbellek ve gorulen kayitlar silinir (taslak ve gunluk kalir). */
export async function removeTy(store) {
  const t = await cfg(store);
  await store.set('ty', { lowStock: t.lowStock, notifyScreen: t.notifyScreen, notifyVoice: t.notifyVoice });
  for (const k of ['ty:snap', 'ty:seen', 'ty:announce', 'ty:products', 'ty:addr']) await store.set(k, null);
}

// ---- HTTP: okuma ve tek yazma --------------------------------------------------

function headers(t) {
  return {
    authorization: `Basic ${btoa(`${t.apiKey}:${t.apiSecret}`)}`,
    'user-agent': `${t.sellerId} - SelfIntegration`, // zorunlu; yoksa 403
    accept: 'application/json',
  };
}

async function failure(res) {
  const body = await res.text().catch(() => '');
  if (res.status === 401) return new TyError('Trendyol API anahtarı ya da gizli anahtar yanlış (canlı ve test ortamının anahtarları farklıdır).', 502);
  if (res.status === 403) return new TyError('Trendyol erişimi reddetti (satıcı ID, ortam ya da yetki).', 502);
  if (res.status === 429) return new TyError('Trendyol hız sınırına takıldık, biraz sonra tekrar dene.', 429);
  if (res.status === 426) return new TyError('Trendyol bu servisin eski sürümünü kapatmış; Nerv güncellenmeli.', 502);
  let msg = '';
  try { const j = JSON.parse(body); msg = (j.errors || []).map((e) => e.message).filter(Boolean).join('; ') || j.message || ''; } catch { msg = body.slice(0, 200); }
  return new TyError(`Trendyol hata verdi (${res.status})${msg ? `: ${msg}` : ''}.`, 502);
}

/** Tek okuma kapisi: yalnizca GET. */
async function tyGet(t, path, query = {}) {
  if (!t.sellerId || !t.apiKey || !t.apiSecret) throw new TyError('Trendyol bağlı değil. Ayarlar > Trendyol.', 409);
  const u = new URL(`${base(t.env)}${path.replace('{sellerId}', t.sellerId)}`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const res = await doFetch(u.href, { method: 'GET', headers: headers(t) });
  if (!res.ok) throw await failure(res);
  return res.json();
}

const CREATE_PATH = '/integration/product/sellers/{sellerId}/v2/products';

/** Tek yazma kapisi: urun acma. Yalnizca submitDraft (gecerli onay belirteciyle) cagirir. */
async function postCreateProducts(t, items) {
  const res = await doFetch(`${base(t.env)}${CREATE_PATH.replace('{sellerId}', t.sellerId)}`, {
    method: 'POST',
    headers: { ...headers(t), 'content-type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) throw await failure(res);
  return res.json();
}

async function cached(store, key, ttl, fn) {
  const c = await store.get(key);
  if (c && now() - c.at < ttl) return c.data;
  const data = await fn();
  await store.set(key, { at: now(), data });
  return data;
}

// ---- Okuma: beyaz listeyle kisisel veriden arindirilmis ozet -------------------------

const OPEN = ['Created', 'Picking', 'Invoiced'];
const STATUS_TR = { Created: 'yeni', Picking: 'hazırlanıyor', Invoiced: 'faturalandı', Shipped: 'kargoda', Delivered: 'teslim edildi', Cancelled: 'iptal', UnSupplied: 'tedarik edilemedi', Returned: 'iade', UnDelivered: 'teslim edilemedi', Awaiting: 'bekliyor', AtCollectionPoint: 'teslim noktasında' };

/** Siparis paketinden yalnizca izin verilen alanlar (musteri ve adres bilgisi yok). */
export function cleanOrder(p) {
  return {
    id: p.shipmentPackageId ?? p.id,
    orderNumber: String(p.orderNumber ?? ''),
    status: p.shipmentPackageStatus || p.status || '',
    orderDate: p.orderDate || null,
    deadline: p.agreedDeliveryDate || null,
    total: Number(p.packageTotalPrice ?? p.totalPrice ?? 0),
    currency: p.currencyCode || 'TRY',
    lines: (p.lines || []).map((l) => ({ productName: String(l.productName || '').slice(0, 150), quantity: Number(l.quantity || 0), barcode: l.barcode || '', price: Number(l.lineUnitPrice ?? l.price ?? 0) })),
  };
}

export function cleanQuestion(q) {
  return { id: q.id, text: String(q.text || '').slice(0, 500), productName: String(q.productName || '').slice(0, 150), creationDate: q.creationDate || null, status: q.status || '' };
}

const reasonName = (r) => (r && typeof r === 'object' ? r.name || r.code || '' : String(r || ''));
export function cleanClaim(c) {
  return {
    id: c.id ?? c.claimId,
    orderNumber: String(c.orderNumber ?? ''),
    claimDate: c.claimDate || null,
    items: (c.items || []).map((it) => ({
      productName: String(it.orderLine?.productName || '').slice(0, 150),
      status: it.claimItems?.[0]?.claimItemStatus?.name || '',
      reason: reasonName(it.claimItems?.[0]?.customerClaimItemReason || it.claimItems?.[0]?.trendyolClaimItemReason),
    })),
  };
}

async function readOrders(t) {
  const end = now();
  const all = [];
  for (let page = 0; page < TY.maxOrderPages; page++) {
    const r = await tyGet(t, '/integration/order/sellers/{sellerId}/v2/orders', { startDate: end - TY.ordersDays * 86400_000, endDate: end, page, size: TY.pageSize, orderByField: 'CreatedDate', orderByDirection: 'DESC' });
    all.push(...(r.content || []).map(cleanOrder));
    if (page + 1 >= (r.totalPages || 1)) break;
  }
  return all;
}

async function readProducts(store, t) {
  return cached(store, 'ty:products', TY.productTtlMs, async () => {
    const low = [];
    let total = 0;
    let page = 0;
    let token;
    for (; page < 10; page++) {
      const r = await tyGet(t, '/integration/product/sellers/{sellerId}/products/approved', { status: 'onSale', page, size: 100, ...(token ? { nextPageToken: token } : {}) });
      for (const p of r.content || []) for (const v of p.variants || []) {
        total++;
        const q = Number(v.stock?.quantity ?? v.quantity ?? 0);
        if (q <= (t.lowStock ?? 3)) low.push({ title: String(p.title || '').slice(0, 150), barcode: v.barcode || '', quantity: q });
      }
      token = r.nextPageToken;
      if (page + 1 >= (r.totalPages || 1) && !token) break;
    }
    const unapproved = async (status) => {
      const r = await tyGet(t, '/integration/product/sellers/{sellerId}/products/unapproved', { status, page: 0, size: 100 });
      return (r.content || []).map((p) => ({ title: String(p.title || '').slice(0, 150), barcode: p.barcode || '', reasons: (p.rejectReasonDetails || []).map((x) => [x.rejectReason, x.rejectReasonDetail].filter(Boolean).join(': ')).slice(0, 3) }));
    };
    const [pending, rejected] = await Promise.all([unapproved('pendingApproval'), unapproved('rejected')]);
    return { onSale: total, low: low.sort((a, b) => a.quantity - b.quantity).slice(0, 50), pending, rejected };
  });
}

async function readQuestions(t) {
  const r = await tyGet(t, '/integration/qna/sellers/{sellerId}/questions/filter', { supplierId: t.sellerId, status: 'WAITING_FOR_ANSWER', page: 0, size: 50, orderByField: 'CreatedDate', orderByDirection: 'DESC' });
  return (r.content || []).map(cleanQuestion);
}

async function readClaims(t) {
  const r = await tyGet(t, '/integration/order/sellers/{sellerId}/claims', { claimItemStatus: 'WaitingInAction', page: 0, size: 50 });
  return (r.content || []).map(cleanClaim);
}

/** Siparis listesinden sayilar: bugun/dun adet ve ciro, duruma gore dagilim, suresi dolmak uzere olanlar. */
export function orderStats(orders, at = now()) {
  const today = dayOf(at);
  const yesterday = dayOf(at - 86400_000);
  const live = orders.filter((o) => !['Cancelled', 'UnSupplied'].includes(o.status));
  const sum = (list) => list.reduce((s, o) => s + o.total, 0);
  const on = (d) => live.filter((o) => o.orderDate && dayOf(o.orderDate) === d);
  const byStatus = {};
  for (const o of orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
  const urgent = orders.filter((o) => OPEN.includes(o.status) && o.deadline && o.deadline - at < 24 * 3600_000).sort((a, b) => a.deadline - b.deadline);
  return {
    today: { count: on(today).length, revenue: sum(on(today)) },
    yesterday: { count: on(yesterday).length, revenue: sum(on(yesterday)) },
    byStatus,
    open: orders.filter((o) => OPEN.includes(o.status)).slice(0, 30),
    urgent: urgent.slice(0, 20),
  };
}

/** Panel ve beyin icin tek ozet. Her bolum ayri hata verebilir; digerleri gelir. */
export async function tySnapshot(store, { force = false } = {}) {
  const t = await cfg(store);
  if (!(t.sellerId && t.apiKey && t.apiSecret)) return { configured: false };
  const prev = await store.get('ty:snap');
  if (!force && prev && now() - prev.at < TY.snapTtlMs) return prev;
  const part = async (fn) => { try { return { ok: await fn() }; } catch (e) { return { err: e.message }; } };
  const [orders, products, questions, claims] = await Promise.all([part(() => readOrders(t)), part(() => readProducts(store, t)), part(() => readQuestions(t)), part(() => readClaims(t))]);
  const snap = {
    configured: true,
    at: now(),
    orders: orders.ok ? { ...orderStats(orders.ok), ids: orders.ok.filter((o) => o.status === 'Created').map((o) => String(o.id)) } : null,
    products: products.ok || null,
    questions: questions.ok ? questions.ok.slice(0, 20) : null,
    claims: claims.ok || null,
    errors: Object.fromEntries([['siparişler', orders], ['ürünler', products], ['sorular', questions], ['iadeler', claims]].filter(([, v]) => v.err).map(([k, v]) => [k, v.err])),
  };
  await store.set('ty:snap', snap);
  const okAll = !Object.keys(snap.errors).length;
  await store.set('ty', { ...t, ...(okAll ? { lastOk: now(), lastError: null } : { lastError: Object.values(snap.errors)[0] }) });
  return snap;
}

/** "Baglantiyi dene": tek ucuz istek. */
export async function tyTest(store) {
  const t = await cfg(store);
  try {
    await tyGet(t, '/integration/qna/sellers/{sellerId}/questions/filter', { supplierId: t.sellerId, status: 'WAITING_FOR_ANSWER', page: 0, size: 1 });
    await store.set('ty', { ...t, lastOk: now(), lastError: null });
    return { ok: true, message: 'Trendyol bağlantısı çalışıyor.' };
  } catch (e) {
    await store.set('ty', { ...t, lastError: e.message });
    return { ok: false, message: e.message };
  }
}

const ago = (ms, at = now()) => {
  const m = Math.max(0, Math.round((at - ms) / 60000));
  return m < 60 ? `${m} dakikadır` : m < 48 * 60 ? `${Math.round(m / 60)} saattir` : `${Math.round(m / 1440)} gündür`;
};

/** Beyne giden kisa metin: yalnizca sayilar, urun adlari, siparis numaralari, soru metinleri. */
export function snapshotText(snap, at = now()) {
  if (!snap?.configured) return '';
  const out = [`Trendyol mağazası (veri ${new Date(snap.at).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' })} itibarıyla, son ${TY.ordersDays} gün):`];
  const o = snap.orders;
  if (o) {
    out.push(`Bugün ${o.today.count} sipariş, ${money(o.today.revenue)}; dün ${o.yesterday.count} sipariş, ${money(o.yesterday.revenue)} (iptaller hariç).`);
    const st = Object.entries(o.byStatus).map(([k, v]) => `${STATUS_TR[k] || k} ${v}`).join(', ');
    if (st) out.push(`Duruma göre paketler: ${st}.`);
    if (o.urgent.length) out.push(`Teslim süresi 24 saat içinde dolan açık siparişler: ${o.urgent.slice(0, 8).map((x) => `${x.orderNumber} (${x.lines.map((l) => l.productName).join(', ').slice(0, 80)}; ${x.deadline < at ? 'süresi geçti' : `${Math.max(1, Math.round((x.deadline - at) / 3600_000))} saat kaldı`})`).join('; ')}.`);
  }
  const q = snap.questions;
  if (q) out.push(q.length ? `Cevap bekleyen ${q.length} müşteri sorusu: ${q.slice(0, 6).map((x) => `"${x.text.slice(0, 160)}" (${x.productName.slice(0, 60)}, ${ago(x.creationDate, at)})`).join('; ')}.` : 'Cevap bekleyen müşteri sorusu yok.');
  const p = snap.products;
  if (p) {
    out.push(`Satıştaki ürün çeşidi ${p.onSale}. ${p.low.length ? `Stoku azalan: ${p.low.slice(0, 10).map((x) => `${x.title.slice(0, 60)} (${x.quantity})`).join('; ')}.` : 'Stoku azalan ürün yok.'}`);
    if (p.pending.length) out.push(`Onay bekleyen ${p.pending.length} ürün.`);
    if (p.rejected.length) out.push(`Reddedilen ${p.rejected.length} ürün: ${p.rejected.slice(0, 5).map((x) => `${x.title.slice(0, 60)}${x.reasons.length ? ` (${x.reasons.join(', ').slice(0, 120)})` : ''}`).join('; ')}.`);
  }
  if (snap.claims) out.push(snap.claims.length ? `İşlem bekleyen ${snap.claims.length} iade talebi.` : 'İşlem bekleyen iade talebi yok.');
  const errs = Object.entries(snap.errors || {});
  if (errs.length) out.push(`Okunamayanlar: ${errs.map(([k, v]) => `${k} (${v})`).join('; ')}.`);
  return out.join('\n');
}

export const TY_ASK_RE = /(trendyol|ma[ğg]aza|sipari[şs]|ciro|sat[ıi][şs]|m[üu][şs]teri\s+soru|cevaps[ıi]z|soru\s+var|stok|iade|kargo|[üu]r[üu]n|reddedil|onay\s+bekle)/iu;

// ---- Bildirim: yeni siparis ve yeni soru ---------------------------------------

/** Periyodik kontrol (cron). Ilk calismada yalnizca "goruldu" isaretler, haber vermez. */
export async function tyCheck(store) {
  const t = await cfg(store);
  if (!(t.sellerId && t.apiKey && t.apiSecret)) return { skipped: true };
  const snap = await tySnapshot(store, { force: true });
  await checkBatches(store).catch(() => {});
  const seen = await store.get('ty:seen');
  const ids = snap.orders?.ids || [];
  const qids = (snap.questions || []).map((q) => String(q.id));
  const news = [];
  if (seen) {
    const newOrders = snap.orders ? ids.filter((id) => !seen.orders.includes(id)) : [];
    const newQs = snap.questions ? snap.questions.filter((q) => !seen.questions.includes(String(q.id))) : [];
    if (newOrders.length) news.push({ kind: 'siparis', text: `Trendyol'da ${newOrders.length} yeni sipariş var.` });
    if (newQs.length) news.push({ kind: 'soru', text: newQs.length === 1 ? `Yeni müşteri sorusu: ${newQs[0].productName.slice(0, 60)} için "${newQs[0].text.slice(0, 120)}"` : `${newQs.length} yeni müşteri sorusu var.` });
  }
  await store.set('ty:seen', {
    orders: [...new Set([...(snap.orders ? ids : seen?.orders || []), ...(seen?.orders || [])])].slice(-500),
    questions: [...new Set([...(snap.questions ? qids : []), ...(seen?.questions || [])])].slice(-500),
  });
  if (news.length) await announce(store, news);
  // Bildirimde musteri sorusunun metni yok (kisisel veri olabilir)
  if (news.length) await notify(store, { kind: 'trendyol', title: 'Trendyol', body: news.map((n) => (n.kind === 'siparis' ? n.text : 'Yeni müşteri sorusu var.')).join(' '), url: '/', tag: 'trendyol' });
  return { news };
}

async function announce(store, items) {
  const t = await cfg(store);
  if (t.notifyScreen === false) return;
  const q = (await store.get('ty:announce')) || [];
  await store.set('ty:announce', [...q, ...items.map((x) => ({ ...x, at: now() }))].slice(-20));
}

/** Sayfa ceker: bekleyen haberler bir kez verilir. */
export async function takeAnnouncements(store) {
  const q = (await store.get('ty:announce')) || [];
  if (q.length) await store.set('ty:announce', []);
  const t = await cfg(store);
  return { items: q, voice: t.notifyVoice === true };
}

// ---- Urun acma: kategori, marka, ozellik, adres ---------------------------------

/** Kategori agaci duz yaprak listesine cevrilir (yalnizca yaprak kategorilere urun acilir). */
export function flattenCategories(tree) {
  const out = [];
  const walk = (list, path) => {
    for (const c of list || []) {
      const p = [...path, c.name];
      if (!c.subCategories?.length) out.push({ id: c.id, name: c.name, path: p.join(' > ') });
      else walk(c.subCategories, p);
    }
  };
  walk(tree?.categories || tree, []);
  return out;
}

async function leafCategories(store, t) {
  return cached(store, 'ty:cats', TY.catTtlMs, async () => flattenCategories(await tyGet(t, '/integration/product/product-categories')));
}

/** Basit kelime eslestirme ile kategori arar (tum yol uzerinde). */
export async function searchCategories(store, q, limit = 10) {
  const t = await cfg(store);
  const leaves = await leafCategories(store, t);
  const words = fold(q).split(' ').filter((w) => w.length > 1).map((w) => w.slice(0, 5));
  if (!words.length) return [];
  return leaves
    .map((c) => {
      const name = fold(c.name);
      const path = fold(c.path);
      let s = 0;
      for (const w of words) { if (name.split(' ').some((x) => x.startsWith(w))) s += 3; else if (path.split(' ').some((x) => x.startsWith(w))) s += 1; }
      return { ...c, score: s };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length)
    .slice(0, limit)
    .map(({ score, ...c }) => c);
}

/** Marka arama: by-name buyuk/kucuk harfe duyarli; birkac yazilisi denenir. */
export async function searchBrands(store, name) {
  const t = await cfg(store);
  const n = String(name || '').trim();
  if (!n) return [];
  const forms = [...new Set([n, n.toLocaleUpperCase('tr'), n.toLocaleLowerCase('tr'), n.replace(/\p{L}+/gu, (w) => w[0].toLocaleUpperCase('tr') + w.slice(1).toLocaleLowerCase('tr'))])];
  for (const f of forms) {
    const r = await tyGet(t, '/integration/product/brands/by-name', { name: f }).catch((e) => { if (e.status === 429) throw e; return []; });
    const list = Array.isArray(r) ? r : r?.brands || [];
    if (list.length) return list.slice(0, 10).map((b) => ({ id: b.id, name: b.name }));
  }
  return [];
}

/** Kategori ozellikleri; zorunlu ve varyant ozelliklerinin degerleri de getirilir. */
export async function categoryAttributes(store, categoryId) {
  const t = await cfg(store);
  const id = Number(categoryId);
  if (!id) throw new TyError('Kategori seçilmedi.');
  return cached(store, `ty:attr:${id}`, TY.catTtlMs, async () => {
    const r = await tyGet(t, `/integration/product/categories/${id}/attributes`);
    const list = (r.categoryAttributes || r.attributes || r || []).map((a) => ({
      attributeId: a.attribute?.id ?? a.attributeId,
      name: a.attribute?.name ?? a.name,
      required: !!a.required,
      allowCustom: !!a.allowCustom,
      varianter: !!a.varianter,
      slicer: !!a.slicer,
      values: (a.attributeValues || []).map((v) => ({ id: v.id ?? v.attributeValueId, name: v.name ?? v.attributeValue })),
    }));
    for (const a of list.filter((x) => (x.required || x.varianter) && !x.values.length).slice(0, 20)) {
      const v = await tyGet(t, `/integration/product/categories/${id}/attributes/${a.attributeId}/values`, { page: 0, size: 1000 }).catch(() => null);
      a.values = (v?.content || []).map((x) => ({ id: x.attributeValueId, name: x.attributeValue }));
    }
    return list;
  });
}

async function addresses(store, t) {
  return cached(store, 'ty:addr', TY.addrTtlMs, async () => {
    const r = await tyGet(t, '/integration/sellers/{sellerId}/addresses');
    const list = r.supplierAddresses || [];
    const pick = (type) => (list.find((a) => a.addressType === type && a.default) || list.find((a) => a.addressType === type))?.id || null;
    return { shipment: pick('Shipment'), returning: pick('Returning') };
  });
}

export async function cargoProviders(store) {
  const t = await cfg(store);
  return cached(store, 'ty:cargo', TY.catTtlMs, async () => (await tyGet(t, '/integration/product/lookup/cargo-providers')).map?.((c) => ({ code: c.code, name: c.name })) || []);
}

// ---- Taslaklar ------------------------------------------------------------------

const FIELDS = {
  title: 'başlık', description: 'açıklama', brandId: 'marka', categoryId: 'kategori', barcode: 'barkod', stockCode: 'stok kodu',
  productMainId: 'ana ürün kodu', listPrice: 'liste fiyatı', salePrice: 'satış fiyatı', vatRate: 'KDV oranı', quantity: 'stok adedi',
  dimensionalWeight: 'desi', images: 'görsel',
};
const VAT = [0, 1, 10, 20];

function emptyDraft(id) {
  return { id, version: 1, status: 'taslak', createdAt: now(), updatedAt: now(), fields: { images: [] }, attributes: [], variants: [], categories: [], batchRequestId: null, result: null };
}

export async function listDrafts(store) {
  return (await store.get('ty:drafts')) || [];
}

export async function getDraft(store, id) {
  const d = await store.get(`ty:draft:${String(id).replace(/[^\w-]/g, '')}`);
  if (!d) throw new TyError('Taslak bulunamadı.', 404);
  return d;
}

async function putDraft(store, d) {
  d.updatedAt = now();
  await store.set(`ty:draft:${d.id}`, d);
  const idx = (await listDrafts(store)).filter((x) => x.id !== d.id);
  idx.unshift({ id: d.id, title: d.fields.title || 'Adsız taslak', status: d.status, updatedAt: d.updatedAt, missing: missingFields(d).length });
  await store.set('ty:drafts', idx.slice(0, 50));
  return d;
}

export async function deleteDraft(store, id) {
  const d = await getDraft(store, id);
  await store.set(`ty:draft:${d.id}`, null);
  await store.set('ty:drafts', (await listDrafts(store)).filter((x) => x.id !== d.id));
  if ((await store.get('ty:current')) === d.id) await store.set('ty:current', null);
}

/** Zorunlu ama bos ya da gecersiz alanlar (Turkce adlariyla). */
export function missingFields(d) {
  const f = d.fields || {};
  const miss = [];
  for (const [k, label] of Object.entries(FIELDS)) {
    const v = f[k];
    if (k === 'images' ? !(v || []).length : v === undefined || v === null || v === '') miss.push(label);
  }
  for (const a of d.attributes || []) if (a.required && !a.varianter && !(a.valueId || a.value)) miss.push(a.name);
  for (const a of d.attributes || []) if (a.varianter && a.required && !(a.valueId || a.value) && !(d.variants || []).length) miss.push(a.name);
  return [...new Set(miss)];
}

/** Bicim kurallari (belgeden): barkod en fazla 40 ve yalnizca . - _ ozel karakter, baslik 100, liste >= satis, en fazla 8 https gorsel. */
export function validateDraft(d) {
  const f = d.fields || {};
  const errs = [];
  const bc = /^[A-Za-z0-9._-]{1,40}$/;
  if (f.title && f.title.length > 100) errs.push('Başlık en fazla 100 karakter olabilir.');
  if (f.barcode && !bc.test(f.barcode)) errs.push('Barkod en fazla 40 karakter; harf, rakam ve yalnızca . - _ içerebilir.');
  for (const v of d.variants || []) if (v.barcode && !bc.test(v.barcode)) errs.push(`Varyant barkodu geçersiz: ${v.barcode}`);
  if (f.productMainId && String(f.productMainId).length > 40) errs.push('Ana ürün kodu en fazla 40 karakter olabilir.');
  if (f.stockCode && String(f.stockCode).length > 100) errs.push('Stok kodu en fazla 100 karakter olabilir.');
  if (f.description && f.description.length > 30000) errs.push('Açıklama en fazla 30.000 karakter olabilir.');
  if (f.listPrice != null && f.salePrice != null && Number(f.listPrice) < Number(f.salePrice)) errs.push('Liste fiyatı satış fiyatından düşük olamaz.');
  if (f.vatRate != null && f.vatRate !== '' && !VAT.includes(Number(f.vatRate))) errs.push('KDV oranı 0, 1, 10 ya da 20 olmalı.');
  if ((f.images || []).length > 8) errs.push('En fazla 8 görsel eklenebilir.');
  if ((f.images || []).some((u) => !/^https:\/\//i.test(u))) errs.push('Görsel adresleri https ile başlamalı.');
  return errs;
}

const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? undefined : Number(v));

/** Ekrandan gelen duzenleme. Onay belirteci gecersiz olur (surum artar). */
export async function updateDraft(store, id, body = {}) {
  const d = await getDraft(store, id);
  if (d.status === 'gönderildi' || d.status === 'onaya gitti') throw new TyError('Gönderilmiş taslak değiştirilemez.', 409);
  const f = { ...d.fields };
  const s = (v, n) => (v === undefined ? undefined : String(v ?? '').trim().slice(0, n));
  for (const [k, n] of [['title', 100], ['description', 30000], ['barcode', 40], ['stockCode', 100], ['productMainId', 40], ['brandName', 100], ['categoryName', 300]]) if (body[k] !== undefined) f[k] = s(body[k], n);
  for (const k of ['brandId', 'categoryId', 'listPrice', 'salePrice', 'vatRate', 'quantity', 'dimensionalWeight', 'deliveryDuration']) if (body[k] !== undefined) f[k] = num(body[k]);
  if (body.cargoProvider !== undefined) f.cargoProvider = s(body.cargoProvider, 40);
  if (Array.isArray(body.images)) f.images = body.images.map((u) => String(u).trim()).filter(Boolean).slice(0, 8);
  if (body.categoryId !== undefined && Number(body.categoryId) !== Number(d.fields.categoryId)) d.attributes = await attributesFor(store, f.categoryId, {}).catch(() => []);
  if (Array.isArray(body.attributes)) {
    for (const a of d.attributes) {
      const b = body.attributes.find((x) => Number(x.attributeId) === Number(a.attributeId));
      if (!b) continue;
      a.valueId = num(b.valueId) ?? null;
      a.value = s(b.value, 200) || '';
      if (a.valueId) a.value = a.values?.find((v) => v.id === a.valueId)?.name || a.value;
    }
  }
  if (Array.isArray(body.variants)) d.variants = body.variants.slice(0, 50).map((v) => ({ barcode: s(v.barcode, 40) || '', stockCode: s(v.stockCode, 100) || '', quantity: num(v.quantity) ?? 0, salePrice: num(v.salePrice), listPrice: num(v.listPrice), attrs: v.attrs && typeof v.attrs === 'object' ? v.attrs : {} }));
  d.fields = f;
  d.version += 1;
  d.sendToken = null;
  return putDraft(store, d);
}

async function attributesFor(store, categoryId, wanted) {
  if (!categoryId) return [];
  const list = await categoryAttributes(store, categoryId);
  const want = Object.entries(wanted || {}).map(([k, v]) => [fold(k), String(v)]);
  return list.map((a) => {
    const w = want.find(([k]) => k === fold(a.name) || fold(a.name).startsWith(k) || k.startsWith(fold(a.name)));
    let valueId = null;
    let value = '';
    if (w) {
      const hit = a.values.find((v) => fold(v.name) === fold(w[1])) || a.values.find((v) => fold(v.name).startsWith(fold(w[1])));
      if (hit) { valueId = hit.id; value = hit.name; } else if (a.allowCustom) value = w[1].slice(0, 200);
    }
    return { attributeId: a.attributeId, name: a.name, required: a.required, allowCustom: a.allowCustom, varianter: a.varianter, values: a.values.slice(0, 1000), valueId, value };
  });
}

const EXTRACT_PROMPT = `Adil'in Trendyol'da açmak istediği ürün için söylediklerinden bir ürün taslağı çıkar.
Yalnızca söylenen ya da açıkça çıkarılabilen bilgiyi yaz; bilmediğin alanı boş bırak (null), uydurma. Fiyat, barkod, stok, KDV ve desiyi asla tahmin etme.
Başlık Trendyol'a uygun, en fazla 100 karakter, marka + ürün + temel özellik. Açıklama düz, satışa uygun Türkçe, 2-5 cümle; söylenmeyen teknik iddia ekleme.
"kategoriAnahtar": ürün türünü anlatan 2-4 Türkçe kelime (ör. "erkek tişört", "kahve makinesi").
"ozellikler": söylenen özellikler ad -> değer (ör. {"Renk":"Siyah","Beden":"M","Materyal":"Pamuk"}).
"varyantlar": farklı beden/renk gibi seçenekler söylendiyse her biri için {barkod, stokKodu, stok, ozellikler}.
Var olan taslak verildiyse onu yeni bilgiyle güncelle, söylenmeyen alanlara dokunma.
YALNIZCA şu biçimde JSON yaz, başka hiçbir şey yazma:
{"baslik":null,"aciklama":null,"marka":null,"kategoriAnahtar":null,"barkod":null,"stokKodu":null,"anaUrunKodu":null,"listeFiyati":null,"satisFiyati":null,"kdv":null,"stok":null,"desi":null,"gorseller":[],"ozellikler":{},"varyantlar":[]}`;

export function parseExtract(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

/**
 * Adil'in sozlerinden taslak olusturur ya da acik taslagi gunceller.
 * @param {(system:string, user:string)=>Promise<string>} extract  modele soran fonksiyon (harcamaya yazar)
 */
/** Bos taslak (ekrandan "Yeni taslak"). */
export async function newDraft(store) {
  const d = emptyDraft(`t${now().toString(36)}${rid().slice(0, 4)}`);
  await putDraft(store, d);
  await store.set('ty:current', d.id);
  return d;
}

export async function draftFromText(store, text, extract, { draftId, fresh = false } = {}) {
  const t = await cfg(store);
  if (!(t.sellerId && t.apiKey && t.apiSecret)) throw new TyError('Trendyol bağlı değil. Ayarlar > Trendyol.', 409);
  const curId = draftId || (fresh ? null : await store.get('ty:current'));
  let d = curId ? await getDraft(store, curId).catch(() => null) : null;
  if (!d || d.status !== 'taslak') { d = emptyDraft(`t${now().toString(36)}${rid().slice(0, 4)}`); }
  const prev = { baslik: d.fields.title, aciklama: d.fields.description, marka: d.fields.brandName, barkod: d.fields.barcode, stokKodu: d.fields.stockCode, anaUrunKodu: d.fields.productMainId, listeFiyati: d.fields.listPrice, satisFiyati: d.fields.salePrice, kdv: d.fields.vatRate, stok: d.fields.quantity, desi: d.fields.dimensionalWeight, ozellikler: Object.fromEntries(d.attributes.filter((a) => a.value).map((a) => [a.name, a.value])) };
  const x = parseExtract(await extract(EXTRACT_PROMPT, `${d.fields.title ? `Var olan taslak: ${JSON.stringify(prev)}\n\n` : ''}Adil'in söyledikleri: ${text}`)) || {};
  const f = d.fields;
  const set = (k, v) => { if (v !== null && v !== undefined && v !== '') f[k] = v; };
  set('title', x.baslik && String(x.baslik).slice(0, 100));
  set('description', x.aciklama && String(x.aciklama).slice(0, 30000));
  set('barcode', x.barkod && String(x.barkod).replace(/\s+/g, ''));
  set('stockCode', x.stokKodu && String(x.stokKodu));
  set('productMainId', x.anaUrunKodu && String(x.anaUrunKodu));
  set('listPrice', num(x.listeFiyati));
  set('salePrice', num(x.satisFiyati));
  if (f.salePrice != null && f.listPrice == null) f.listPrice = f.salePrice; // indirim soylenmediyse liste = satis
  set('vatRate', num(x.kdv));
  set('quantity', num(x.stok));
  set('dimensionalWeight', num(x.desi));
  if (Array.isArray(x.gorseller)) f.images = [...new Set([...(f.images || []), ...x.gorseller.filter((u) => /^https:\/\//i.test(u))])].slice(0, 8);
  if (!f.productMainId && (f.stockCode || f.barcode)) f.productMainId = String(f.stockCode || f.barcode).slice(0, 40);
  if (!f.stockCode && f.barcode) f.stockCode = f.barcode;
  if (x.marka && fold(x.marka) !== fold(f.brandName)) {
    const brands = await searchBrands(store, x.marka).catch(() => []);
    const exact = brands.find((b) => fold(b.name) === fold(x.marka)) || brands[0];
    f.brandName = exact?.name || x.marka;
    f.brandId = exact?.id;
  }
  if (!f.categoryId && (x.kategoriAnahtar || f.title)) {
    d.categories = await searchCategories(store, `${x.kategoriAnahtar || ''} ${f.title || ''}`, 8).catch(() => []);
    if (d.categories[0]) { f.categoryId = d.categories[0].id; f.categoryName = d.categories[0].path; }
  }
  const wanted = { ...Object.fromEntries(d.attributes.filter((a) => a.value).map((a) => [a.name, a.value])), ...(x.ozellikler || {}) };
  if (f.categoryId) d.attributes = await attributesFor(store, f.categoryId, wanted).catch(() => d.attributes);
  if (Array.isArray(x.varyantlar) && x.varyantlar.length) {
    d.variants = x.varyantlar.slice(0, 50).map((v) => ({ barcode: String(v.barkod || '').replace(/\s+/g, ''), stockCode: String(v.stokKodu || v.barkod || ''), quantity: num(v.stok) ?? 0, attrs: v.ozellikler || {} }));
  }
  try { const a = await addresses(store, t); f.shipmentAddressId ??= a.shipment; f.returningAddressId ??= a.returning; } catch { /* adres istegi saatte bir; sonra denenir */ }
  d.version += 1;
  d.sendToken = null;
  await putDraft(store, d);
  await store.set('ty:current', d.id);
  return d;
}

/** Sesli cevap: taslak ozeti ve eksikler. */
export function draftSpeech(d) {
  const miss = missingFields(d);
  const errs = validateDraft(d);
  const name = d.fields.title || 'ürün';
  if (!miss.length && !errs.length) return `Taslak hazır: ${name}. Göndermemi istersen "Nerv, taslağı gönder" de ya da Trendyol panelinden gönder.`;
  return `Taslak kaydedildi: ${name}.${miss.length ? ` Eksik: ${miss.slice(0, 6).join(', ')}${miss.length > 6 ? ` ve ${miss.length - 6} alan daha` : ''}.` : ''}${errs.length ? ` ${errs[0]}` : ''} Söyleyebilir ya da Trendyol panelinden tamamlayabilirsin.`;
}

/** Gonderimden once Adil'e okunacak/ekranda gosterilecek ozet. */
export function draftSummary(d) {
  const f = d.fields;
  const n = (d.variants || []).length;
  return `${f.title}, marka ${f.brandName || f.brandId}, kategori ${String(f.categoryName || f.categoryId).split(' > ').slice(-1)[0]}, satış fiyatı ${money(f.salePrice)}${f.listPrice > f.salePrice ? ` (liste ${money(f.listPrice)})` : ''}, KDV yüzde ${f.vatRate}, ${n ? `${n} varyant` : `stok ${f.quantity}`}, ${(f.images || []).length} görsel`;
}

/** Trendyol'a gidecek urun listesi. Ozellik bicimi: belgedeki rehber ornegi (attributeValueId / customAttributeValue). */
export function buildItems(d) {
  const f = d.fields;
  const attr = (a) => (a.valueId ? { attributeId: a.attributeId, attributeValueId: a.valueId } : { attributeId: a.attributeId, customAttributeValue: a.value });
  const baseAttrs = (d.attributes || []).filter((a) => a.valueId || a.value);
  const one = (over = {}, attrs = baseAttrs) => ({
    barcode: over.barcode || f.barcode,
    title: f.title,
    productMainId: f.productMainId,
    brandId: f.brandId,
    categoryId: f.categoryId,
    quantity: over.quantity ?? f.quantity,
    stockCode: over.stockCode || f.stockCode,
    dimensionalWeight: f.dimensionalWeight,
    description: f.description,
    listPrice: over.listPrice ?? f.listPrice,
    salePrice: over.salePrice ?? f.salePrice,
    vatRate: f.vatRate,
    images: (f.images || []).map((url) => ({ url })),
    attributes: attrs.map(attr),
    ...(f.shipmentAddressId ? { shipmentAddressId: f.shipmentAddressId } : {}),
    ...(f.returningAddressId ? { returningAddressId: f.returningAddressId } : {}),
    ...(f.cargoProvider ? { cargoProviders: f.cargoProvider } : {}),
    ...(f.deliveryDuration ? { deliveryOption: { deliveryDuration: f.deliveryDuration } } : {}),
  });
  if (!(d.variants || []).length) return [one()];
  return d.variants.map((v) => {
    const attrs = baseAttrs.filter((a) => !Object.keys(v.attrs || {}).some((k) => fold(k) === fold(a.name)));
    for (const [k, val] of Object.entries(v.attrs || {})) {
      const a = (d.attributes || []).find((x) => fold(x.name) === fold(k));
      if (!a) continue;
      const hit = a.values?.find((x) => fold(x.name) === fold(val));
      attrs.push(hit ? { ...a, valueId: hit.id, value: hit.name } : { ...a, valueId: null, value: String(val) });
    }
    return one({ barcode: v.barcode, stockCode: v.stockCode || v.barcode, quantity: v.quantity, salePrice: v.salePrice, listPrice: v.listPrice }, attrs);
  });
}

// ---- Onay belirteci ve gonderim ----------------------------------------------------

/**
 * Gonderim icin tek kullanimlik belirtec uretir (10 dk, taslagin bu surumune bagli).
 * Yalnizca Adil'in eylemleri cagirir: ekrandaki "Trendyol'a gonder" ve sesli onay sorusu.
 */
export async function prepareSend(store, id) {
  const d = await getDraft(store, id);
  if (d.status !== 'taslak' && d.status !== 'reddedildi' && d.status !== 'hata') throw new TyError('Bu taslak zaten gönderildi.', 409);
  const miss = missingFields(d);
  if (miss.length) throw new TyError(`Eksik alanlar var: ${miss.join(', ')}.`);
  const errs = validateDraft(d);
  if (errs.length) throw new TyError(errs.join(' '));
  const token = rid();
  d.sendToken = { token, version: d.version, exp: now() + 10 * 60_000 };
  await store.set(`ty:draft:${d.id}`, d);
  return { token, summary: draftSummary(d), items: buildItems(d).length };
}

/** Gonderir. Gecerli belirtec yoksa reddeder; belirtec bir kez kullanilir. */
export async function submitDraft(store, id, token, { via = 'ekran' } = {}) {
  const d = await getDraft(store, id);
  const st = d.sendToken;
  if (!token || !st || st.token !== token) throw new TyError('Onay belirteci geçersiz; gönderim reddedildi.', 403);
  if (st.version !== d.version) throw new TyError('Taslak onaydan sonra değişti; yeniden onayla.', 409);
  if (now() > st.exp) throw new TyError('Onayın süresi doldu; yeniden onayla.', 409);
  d.sendToken = null; // tek kullanimlik
  await store.set(`ty:draft:${d.id}`, d);
  const t = await cfg(store);
  const items = buildItems(d);
  const entry = { at: now(), draftId: d.id, title: d.fields.title, via, items: items.map((i) => ({ barcode: i.barcode, salePrice: i.salePrice, quantity: i.quantity })), request: { items } };
  try {
    const r = await postCreateProducts(t, items);
    d.status = 'gönderildi';
    d.batchRequestId = r.batchRequestId || null;
    d.sentAt = now();
    entry.response = { batchRequestId: d.batchRequestId };
    entry.status = 'gönderildi';
  } catch (e) {
    d.status = 'hata';
    d.result = { message: e.message };
    entry.status = 'hata';
    entry.error = e.message;
  }
  await putDraft(store, d);
  await addLog(store, entry);
  if (entry.status === 'hata') throw new TyError(`Gönderilemedi: ${entry.error}`, 502);
  return d;
}

async function addLog(store, entry) {
  const log = (await store.get('ty:log')) || [];
  await store.set('ty:log', [entry, ...log].slice(0, TY.logMax));
}

export async function readLog(store) {
  return ((await store.get('ty:log')) || []).map(({ request, ...e }) => e);
}

/** Gonderilen taslaklarin toplu islem sonucuna bakar (sonuclar 4 saat gorunur). */
export async function checkBatches(store) {
  const t = await cfg(store);
  const open = (await listDrafts(store)).filter((x) => x.status === 'gönderildi');
  const done = [];
  for (const x of open.slice(0, 10)) {
    const d = await getDraft(store, x.id).catch(() => null);
    if (!d?.batchRequestId) continue;
    const r = await tyGet(t, `/integration/product/sellers/{sellerId}/products/batch-requests/${encodeURIComponent(d.batchRequestId)}`);
    if (r.status !== 'COMPLETED') {
      if (now() - (d.sentAt || 0) > 4 * 3600_000) { d.status = 'hata'; d.result = { message: 'Toplu işlem sonucu 4 saat içinde alınamadı; Trendyol satıcı panelinden kontrol et.' }; await putDraft(store, d); }
      continue;
    }
    const failed = (r.items || []).filter((i) => i.status === 'FAILED');
    d.status = failed.length ? 'reddedildi' : 'onaya gitti';
    d.result = { itemCount: r.itemCount, failed: failed.length, reasons: [...new Set(failed.flatMap((i) => i.failureReasons || []))].slice(0, 10) };
    await putDraft(store, d);
    const text = failed.length
      ? `Trendyol "${d.fields.title}" ürününü kabul etmedi: ${d.result.reasons.slice(0, 3).join('; ') || 'neden belirtilmedi'}.`
      : `Trendyol "${d.fields.title}" ürününü aldı; ürün Trendyol'un onayına gitti.`;
    await addLog(store, { at: now(), draftId: d.id, title: d.fields.title, status: d.status, result: d.result });
    done.push(text);
  }
  if (done.length) await announce(store, done.map((text) => ({ kind: 'urun', text })));
  return done;
}

// ---- Gorseller -----------------------------------------------------------------
// Trendyol gorseli herkese acik https adresinden ceker (1200x1800 px onerilir, en fazla 8).
// Sayfada 1200x1800 JPEG'e cevrilen fotograf burada saklanir ve tahmin edilemez bir adresle sunulur.

export async function saveImage(store, bytes, origin) {
  if (!bytes?.length) throw new TyError('Görsel boş.');
  if (bytes.length > TY.imageMaxBytes) throw new TyError('Görsel çok büyük (en fazla 1,5 MB).', 413);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  if (!jpeg && !png) throw new TyError('Yalnızca JPEG ya da PNG yüklenebilir.');
  const id = rid();
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  await store.set(`tyimg:${id}`, { type: jpeg ? 'image/jpeg' : 'image/png', data: btoa(bin), at: now() });
  return { id, url: `${origin}/api/img/${id}.${jpeg ? 'jpg' : 'png'}` };
}

export async function loadImage(store, name) {
  const id = String(name || '').replace(/\.(jpg|png)$/i, '');
  if (!/^[\w-]{20,40}$/.test(id)) return null;
  const img = await store.get(`tyimg:${id}`);
  if (!img) return null;
  const bin = atob(img.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { type: img.type, bytes };
}
