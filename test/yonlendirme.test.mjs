// Kopru modunda ("her soz komut") Nerv'in kendi araclarinin karsiladigi sozler Nerv'de kalir;
// yalniz bilgisayar/sunucu isi Claude'a gider. Magaza baglanti sorusunda Nerv gercek baglantiyi dener.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { bridgeIntent, nervHandles } from '../brain/bridge.mjs';
import { handle } from '../brain/core.mjs';
import { setTrendyolFetch } from '../brain/trendyol.mjs';

test('kopru modunda Nerv\'in isleri Nerv\'de, bilgisayar isi Claude\'da', () => {
  const nerv = [
    'Merhaba şu an mağaza bağlı gözüküyor bir kontrol eder misin?',
    "Trendyol'da bugün kaç sipariş var",
    'cevapsız müşteri sorusu var mı',
    'stokta azalan ürün var mı',
    'iade talebi geldi mi',
    'yarın hava nasıl olacak',
    'dolar kaç lira',
    'altın ne kadar',
    'bugünkü gündemim ne',
    'notlarımı oku',
    'bu ay harcama ne kadar oldu',
    'ikinci ekranı kapat',
    'bunu hatırla: kargo saat beşte gelir',
  ];
  for (const t of nerv) {
    assert.equal(nervHandles(t), true, t);
    assert.equal(bridgeIntent(`Nerv ${t}`, { mode: true }), null, t);
  }
  const claude = [
    'masaüstündeki rapor dosyasını özetle',
    'sunucudaki günlük dosyasına bak',
    'mağaza sitesinin kodunu düzelt',
    'Trendyol siparişlerini excel dosyasına aktar',
    'bana kısa bir şiir yaz',
    'şu konuyu araştır ve özetle',
  ];
  for (const t of claude) {
    assert.equal(nervHandles(t), false, t);
    assert.equal(bridgeIntent(`Nerv ${t}`, { mode: true })?.op, 'ask', t);
  }
  assert.equal(bridgeIntent('Nerv dolar kaç lira'), null, 'kopru modu kapaliyken zaten Nerv');
});

const PASS = 'deneme-sifre-9';
function makeStore() {
  const data = new Map();
  const salt = 'cd'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  // Kopru modu acik ve yardimci bagli (uydurma cihaz)
  data.set('bridge:settings', { mode: true });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const chat = async (store, text) => (await handle(new Request('http://nerv.test/api/chat', { method: 'POST', headers: { authorization: `Bearer ${PASS}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) }), store)).json();
const Q = 'Nerv merhaba şu an mağaza bağlı gözüküyor bir kontrol eder misin?';

test('magaza baglanti sorusu: Nerv gercek baglantiyi dener, Claude\'a gitmez', async () => {
  const store = makeStore();
  let calls = 0;
  setTrendyolFetch(async (url) => { calls++; assert.match(String(url), /questions\/filter/); return Response.json({ content: [] }); });
  store.data.set('ty', { sellerId: '123456', apiKey: 'sahte-anahtar', apiSecret: 'sahte-gizli' });
  const r = await chat(store, Q);
  assert.equal(r.reply, 'Kontrol ettim: Trendyol mağazan bağlı, bağlantı çalışıyor.');
  assert.equal(calls, 1, 'tek ucuz istek');
  assert.equal(store.data.get('bridge:job') ?? null, null, "Claude'a is gitmedi");
  assert.equal(JSON.stringify(r).includes('sahte-gizli'), false);
});

test('magaza baglantisi bozuksa ya da kurulu degilse kisa ve dogru soyler', async () => {
  const store = makeStore();
  setTrendyolFetch(async () => new Response('{"errors":[{"message":"x"}]}', { status: 401 }));
  store.data.set('ty', { sellerId: '123456', apiKey: 'sahte-anahtar', apiSecret: 'sahte-gizli' });
  const r = await chat(store, Q);
  assert.match(r.reply, /^Kontrol ettim: Trendyol bağlantısı şu an çalışmıyor\./);
  assert.equal(JSON.stringify(r).includes('sahte'), false, 'anahtar cevapta yok');
  const bos = makeStore();
  const r2 = await chat(bos, Q);
  assert.match(r2.reply, /bağlı değil/);
  assert.equal(bos.data.get('bridge:job') ?? null, null);
});
