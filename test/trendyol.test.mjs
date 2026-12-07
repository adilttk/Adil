// Trendyol testleri: sahte Trendyol sunucusu ve sahte Claude. Butun veriler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory } from '../brain/core.mjs';
import { setTrendyolFetch, tyCheck, submitDraft, flattenCategories } from '../brain/trendyol.mjs';

const PASS = 'dogru-sifre-1';
function makeStore() {
  const data = new Map();
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const call = (store, method, path, body, raw) => handle(new Request(`http://nerv.test${path}`, { method, headers: { authorization: `Bearer ${PASS}`, 'content-type': raw ? 'image/jpeg' : 'application/json' }, ...(body ? { body: raw ? body : JSON.stringify(body) } : {}) }), store);
const api = async (...a) => (await call(...a)).json();

const NOW = Date.now();
const order = (id, status, total, extra = {}) => ({
  shipmentPackageId: id, orderNumber: `90${id}`, shipmentPackageStatus: status, orderDate: NOW - 3600_000, agreedDeliveryDate: NOW + 5 * 3600_000,
  packageTotalPrice: total, currencyCode: 'TRY',
  customerFirstName: 'Uydurmaad', customerLastName: 'Uydurmasoyad', customerEmail: 'uydurma@ornek.test', identityNumber: '11111111111',
  shipmentAddress: { fullName: 'Uydurmaad Uydurmasoyad', address1: 'Uydurma Sokak No 1', phone: '05000000000', city: 'Örnekşehir' },
  invoiceAddress: { address1: 'Uydurma Sokak No 1' },
  lines: [{ productName: 'Örnek Kupa', quantity: 1, barcode: 'ORN-1', lineUnitPrice: total }],
  ...extra,
});

function fakeTrendyol({ orders, questions }) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const p = u.pathname;
    calls.push({ method: init.method || 'GET', path: p, query: Object.fromEntries(u.searchParams), headers: init.headers, body: init.body });
    const J = (o) => Response.json(o);
    if (p.endsWith('/v2/orders')) return J({ content: orders(), totalPages: 1 });
    if (p.endsWith('/questions/filter')) return J({ content: questions() });
    if (p.endsWith('/products/approved')) return J({ content: [{ title: 'Örnek Kupa', variants: [{ barcode: 'ORN-1', stock: { quantity: 2 } }, { barcode: 'ORN-2', stock: { quantity: 40 } }] }], totalPages: 1 });
    if (p.endsWith('/products/unapproved')) return J({ content: u.searchParams.get('status') === 'rejected' ? [{ title: 'Örnek Tabak', barcode: 'ORN-9', rejectReasonDetails: [{ rejectReason: 'Görsel', rejectReasonDetail: 'Arka plan beyaz olmalı' }] }] : [] });
    if (p.endsWith('/claims')) return J({ content: [{ id: 'c1', orderNumber: '901', claimDate: NOW, customerFirstName: 'Uydurmaad', items: [{ orderLine: { productName: 'Örnek Kupa' }, claimItems: [{ claimItemStatus: { name: 'WaitingInAction' }, customerClaimItemReason: { name: 'Kırık geldi' }, customerNote: 'Uydurmaad not' }] }] }] });
    if (p.endsWith('/product-categories')) return J({ categories: [{ id: 1, name: 'Ev', subCategories: [{ id: 11, name: 'Mutfak', subCategories: [{ id: 111, name: 'Kupa', subCategories: [] }, { id: 112, name: 'Tabak', subCategories: [] }] }] }] });
    if (p.endsWith('/brands/by-name')) return J(u.searchParams.get('name') === 'ÖRNEKMARKA' ? [{ id: 555, name: 'ÖRNEKMARKA' }] : []);
    if (p.endsWith('/categories/111/attributes')) return J({ categoryAttributes: [{ attribute: { id: 47, name: 'Renk' }, required: true, allowCustom: false, varianter: false, attributeValues: [{ id: 700, name: 'Beyaz' }, { id: 701, name: 'Siyah' }] }, { attribute: { id: 48, name: 'Hacim' }, required: true, allowCustom: true, attributeValues: [] }] });
    if (p.endsWith('/categories/112/attributes')) return J({ categoryAttributes: [] });
    if (/\/attributes\/48\/values$/.test(p)) return J({ content: [] });
    if (p.endsWith('/addresses')) return J({ supplierAddresses: [{ id: 9, addressType: 'Shipment', default: true }, { id: 8, addressType: 'Returning', default: true }] });
    if (p.endsWith('/v2/products') && init.method === 'POST') return J({ batchRequestId: 'batch-1' });
    if (p.endsWith('/batch-requests/batch-1')) return J({ status: 'COMPLETED', itemCount: 1, failedItemCount: 0, items: [{ status: 'SUCCESS', failureReasons: [] }] });
    return new Response('{}', { status: 404 });
  };
  return { fn, calls };
}

async function connect(store) {
  const s = await api(store, 'POST', '/api/trendyol/settings', { sellerId: '123456', apiKey: 'sahte-anahtar', apiSecret: 'sahte-gizli' });
  assert.equal(s.status.configured, true);
  assert.equal(JSON.stringify(s).includes('sahte-gizli'), false, 'sir sayfaya donmez');
  assert.equal(JSON.stringify(s).includes('sahte-anahtar'), false);
}

test('kod yalnizca okur; tek yazma urun acma', () => {
  const src = readFileSync(new URL('../brain/trendyol.mjs', import.meta.url), 'utf8');
  const methods = [...src.matchAll(/method:\s*'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(methods.sort(), ['GET', 'POST']);
  assert.equal((src.match(/doFetch\(/g) || []).length, 2, 'iki istek yeri: tyGet ve postCreateProducts');
  for (const w of ['price-and-inventory', '/answers', 'update-tracking', 'shipment-packages/', 'PUT', 'DELETE', 'PATCH']) assert.equal(src.includes(w), false, `yazma ucu yok: ${w}`);
});

test('ozet: sayilar var, musteri bilgisi yok; basliklar dogru', async () => {
  const store = makeStore();
  const ty = fakeTrendyol({ orders: () => [order(1, 'Created', 250), order(2, 'Shipped', 100), order(3, 'Cancelled', 999)], questions: () => [{ id: 5, text: 'Bulaşık makinesine girer mi?', productName: 'Örnek Kupa', creationDate: NOW - 2 * 3600_000, customerId: 77, userName: 'Uydurmaad U.' }] });
  setTrendyolFetch(ty.fn);
  await connect(store);
  const r = await api(store, 'GET', '/api/trendyol');
  const s = JSON.stringify(r);
  for (const bad of ['Uydurmaad', 'Uydurmasoyad', 'uydurma@ornek', '11111111111', 'Uydurma Sokak', '05000000000']) assert.equal(s.includes(bad), false, `kisisel veri: ${bad}`);
  assert.equal(r.snapshot.orders.today.count, 2, 'iptal haric');
  assert.equal(r.snapshot.orders.today.revenue, 350);
  assert.equal(r.snapshot.products.low[0].barcode, 'ORN-1');
  assert.equal(r.snapshot.claims[0].items[0].reason, 'Kırık geldi');
  const h = ty.calls[0].headers;
  assert.equal(h['user-agent'], '123456 - SelfIntegration');
  assert.equal(h.authorization, `Basic ${btoa('sahte-anahtar:sahte-gizli')}`);
  assert.ok(ty.calls.every((c) => c.method === 'GET'));
  assert.ok(ty.calls.every((c) => c.path.startsWith('/integration/')));

  // Beyin: sayilarla cevaplar, kisisel veri modele gitmez
  const sent = [];
  setClaudeFactory(() => ({ messages: { create: async (p) => { sent.push(p); return { stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'Bugün iki sipariş var.' }] }; } } }));
  await api(store, 'POST', '/api/chat', { text: 'Nerv bugün kaç sipariş var' });
  const sys = [].concat(sent[0].system).map((b) => b.text).join('\n');
  assert.match(sys, /Bugün 2 sipariş, 350 TL/);
  assert.match(sys, /Cevap bekleyen 1 müşteri sorusu: "Bulaşık makinesine girer mi\?"/);
  assert.match(sys, /Reddedilen 1 ürün: Örnek Tabak \(Görsel: Arka plan beyaz olmalı\)/);
  for (const bad of ['Uydurmaad', 'Uydurma Sokak', '05000000000']) assert.equal(sys.includes(bad), false);
  // Trendyol'la ilgisiz soruda magaza verisi gonderilmez
  await call(store, 'DELETE', '/api/memory');
  await api(store, 'POST', '/api/chat', { text: 'Nerv hava nasıl olacak' });
  assert.doesNotMatch([].concat(sent[1].system).map((b) => b.text).join('\n'), /Trendyol mağazası \(veri/);
});

test('yeni siparis ve soru bildirimi; ilk kontrol sessiz', async () => {
  const store = makeStore();
  let orders = [order(1, 'Created', 10)];
  let questions = [];
  setTrendyolFetch(fakeTrendyol({ orders: () => orders, questions: () => questions }).fn);
  await connect(store);
  await tyCheck(store);
  assert.deepEqual((await api(store, 'GET', '/api/trendyol/announce')).items, []);
  orders = [...orders, order(2, 'Created', 20)];
  questions = [{ id: 9, text: 'Rengi solar mı?', productName: 'Örnek Kupa', creationDate: NOW }];
  await tyCheck(store);
  const a = await api(store, 'GET', '/api/trendyol/announce');
  assert.deepEqual(a.items.map((x) => x.text), ["Trendyol'da 1 yeni sipariş var.", 'Yeni müşteri sorusu: Örnek Kupa için "Rengi solar mı?"']);
  assert.equal(a.voice, false);
  assert.deepEqual((await api(store, 'GET', '/api/trendyol/announce')).items, [], 'bir kez verilir');
});

test('sesle urun taslagi; model gonderemez, yalnizca onayla gonderilir', async () => {
  const store = makeStore();
  const ty = fakeTrendyol({ orders: () => [], questions: () => [] });
  setTrendyolFetch(ty.fn);
  await connect(store);
  let reply = '';
  setClaudeFactory(() => ({ messages: { create: async (p) => {
    const sys = [].concat(p.system).map((b) => b.text ?? b).join('\n');
    const text = /taslağı çıkar/.test(sys)
      ? JSON.stringify({ baslik: 'ÖRNEKMARKA Porselen Kupa 350 ml Beyaz', aciklama: 'Uydurma test ürünü.', marka: 'ÖrnekMarka', kategoriAnahtar: 'kupa', barkod: 'ORN 100', stokKodu: null, satisFiyati: 199.9, kdv: 20, stok: 15, desi: 1, ozellikler: { Renk: 'beyaz', Hacim: '350 ml' } })
      : reply;
    return { stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text }] };
  } } }));

  reply = 'Taslağı hazırlıyorum. [[URUN_TASLAK metin="ÖrnekMarka beyaz porselen kupa 350 ml, barkod ORN100, 199,90 lira, KDV yüzde 20, 15 adet, 1 desi"]]';
  let r = await api(store, 'POST', '/api/chat', { text: 'Nerv Trendyol\'da yeni ürün aç: ÖrnekMarka beyaz kupa 350 ml, 199,90 lira' });
  assert.equal(r.reply, 'Taslak kaydedildi: ÖRNEKMARKA Porselen Kupa 350 ml Beyaz. Eksik: görsel. Söyleyebilir ya da Trendyol panelinden tamamlayabilirsin.');
  const id = r.actions.find((a) => a.type === 'trendyol').draft;
  let d = (await api(store, 'GET', `/api/trendyol/drafts/${id}`)).draft;
  assert.equal(d.fields.barcode, 'ORN100');
  assert.equal(d.fields.brandId, 555);
  assert.equal(d.fields.categoryId, 111);
  assert.equal(d.fields.listPrice, 199.9);
  assert.equal(d.fields.productMainId, 'ORN100');
  assert.equal(d.fields.shipmentAddressId, 9);
  assert.deepEqual(d.attributes.map((a) => [a.name, a.valueId, a.value]), [['Renk', 700, 'Beyaz'], ['Hacim', null, '350 ml']]);

  // Gorsel yukle (herkese acik adres), taslaga ekle
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const img = await api(store, 'POST', '/api/trendyol/images', jpeg, true);
  assert.match(img.url, /^http:\/\/nerv\.test\/api\/img\/[\w-]+\.jpg$/);
  const pub = await handle(new Request(img.url), store);
  assert.equal(pub.status, 200, 'sifresiz acilir');
  assert.deepEqual(new Uint8Array(await pub.arrayBuffer()), jpeg);
  await api(store, 'PUT', `/api/trendyol/drafts/${id}`, { images: ['https://cdn.ornek.test/kupa.jpg'] });

  // Model gondermeye kalkar: yalnizca onay sorusu dogar, Trendyol'a yazma yok
  reply = '[[URUN_GONDER]]';
  r = await api(store, 'POST', '/api/chat', { text: 'Nerv taslağı gönder' });
  assert.match(r.reply, /^Trendyol'a gönderilecek: ÖRNEKMARKA Porselen Kupa 350 ml Beyaz, marka ÖRNEKMARKA, kategori Kupa, satış fiyatı 199,9 TL, KDV yüzde 20, stok 15, 1 görsel\. Onaylıyor musun\?$/);
  const posts = () => ty.calls.filter((c) => c.method !== 'GET');
  assert.equal(posts().length, 0);

  // Belirtecsiz / yanlis belirtecle gonderim reddedilir
  assert.equal((await call(store, 'POST', `/api/trendyol/drafts/${id}/send`, { token: 'uydurma' })).status, 403);
  await assert.rejects(() => submitDraft(store, id, undefined), /Onay belirteci geçersiz/);
  assert.equal(posts().length, 0);

  r = await api(store, 'POST', '/api/chat', { text: 'onayla' });
  assert.equal(r.reply, "Trendyol'a gönderdim. Sonucu gelince haber veririm.");
  assert.equal(posts().length, 1);
  const sentBody = JSON.parse(posts()[0].body);
  assert.equal(posts()[0].path, '/integration/product/sellers/123456/v2/products');
  assert.deepEqual(Object.keys(sentBody), ['items']);
  const item = sentBody.items[0];
  assert.equal(item.barcode, 'ORN100');
  assert.deepEqual(item.images, [{ url: 'https://cdn.ornek.test/kupa.jpg' }]);
  assert.deepEqual(item.attributes, [{ attributeId: 47, attributeValueId: 700 }, { attributeId: 48, customAttributeValue: '350 ml' }]);
  for (const k of ['title', 'productMainId', 'brandId', 'categoryId', 'quantity', 'stockCode', 'dimensionalWeight', 'description', 'listPrice', 'salePrice', 'vatRate']) assert.ok(item[k] !== undefined, k);

  // Ayni onay ikinci kez kullanilamaz
  r = await api(store, 'POST', '/api/chat', { text: 'onayla' });
  assert.equal(posts().length, 1);

  // Sonuc izlenir, gunluge yazilir, haber verilir
  const st = await api(store, 'GET', '/api/trendyol');
  assert.equal(st.drafts.find((x) => x.id === id).status, 'onaya gitti');
  assert.deepEqual(st.log.map((e) => e.status), ['onaya gitti', 'gönderildi']);
  assert.match((await api(store, 'GET', '/api/trendyol/announce')).items[0].text, /ürününü aldı; ürün Trendyol'un onayına gitti/);
});

test('ekrandan gonderim: hazirla + tek kullanimlik belirtec; degisiklik onayi bozar', async () => {
  const store = makeStore();
  const ty = fakeTrendyol({ orders: () => [], questions: () => [] });
  setTrendyolFetch(ty.fn);
  await connect(store);
  const { draft } = await api(store, 'POST', '/api/trendyol/drafts', {});
  let r = await call(store, 'POST', `/api/trendyol/drafts/${draft.id}/prepare`);
  assert.equal(r.status, 400, 'eksikler varken hazirlanmaz');
  assert.match((await r.json()).error, /Eksik alanlar var: başlık, açıklama, marka/);
  await api(store, 'PUT', `/api/trendyol/drafts/${draft.id}`, { title: 'Örnek Tabak', description: 'Uydurma.', brandId: 555, brandName: 'ÖRNEKMARKA', categoryId: 112, categoryName: 'Ev > Mutfak > Tabak', barcode: 'ORN-7', stockCode: 'ORN-7', productMainId: 'ORN-7', listPrice: 100, salePrice: 120, vatRate: 20, quantity: 3, dimensionalWeight: 1, images: ['https://cdn.ornek.test/t.jpg'] });
  r = await call(store, 'POST', `/api/trendyol/drafts/${draft.id}/prepare`);
  assert.match((await r.json()).error, /Liste fiyatı satış fiyatından düşük olamaz/);
  await api(store, 'PUT', `/api/trendyol/drafts/${draft.id}`, { listPrice: 150 });
  const prep = await api(store, 'POST', `/api/trendyol/drafts/${draft.id}/prepare`);
  assert.ok(prep.token);
  assert.equal(JSON.stringify(await api(store, 'GET', `/api/trendyol/drafts/${draft.id}`)).includes(prep.token), false, 'belirtec taslakla geri donmez');
  // Onaydan sonra degisirse eski belirtec gecmez
  await api(store, 'PUT', `/api/trendyol/drafts/${draft.id}`, { quantity: 4 });
  assert.equal((await call(store, 'POST', `/api/trendyol/drafts/${draft.id}/send`, { token: prep.token })).status, 403);
  const p2 = await api(store, 'POST', `/api/trendyol/drafts/${draft.id}/prepare`);
  r = await call(store, 'POST', `/api/trendyol/drafts/${draft.id}/send`, { token: p2.token });
  assert.equal(r.status, 200);
  assert.equal(ty.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal((await call(store, 'POST', `/api/trendyol/drafts/${draft.id}/send`, { token: p2.token })).status, 403, 'tek kullanimlik');
});

test('kategori agaci yapraklara iner; hatali anahtar Turkce hata', async () => {
  assert.deepEqual(flattenCategories({ categories: [{ id: 1, name: 'A', subCategories: [{ id: 2, name: 'B', subCategories: [] }] }] }), [{ id: 2, name: 'B', path: 'A > B' }]);
  const store = makeStore();
  setTrendyolFetch(async () => new Response('{"errors":[{"message":"x"}]}', { status: 401 }));
  await connect(store);
  const r = await api(store, 'POST', '/api/trendyol/test');
  assert.equal(r.ok, false);
  assert.match(r.message, /API anahtarı ya da gizli anahtar yanlış/);
  assert.match(r.status.lastError, /yanlış/);
});
