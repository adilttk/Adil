import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle } from '../brain/core.mjs';
import { voiceCut, voiceLimiter, speakable, DETAIL_RE } from '../brain/voicecut.mjs';
import { bargeTracker } from '../web/src/turns.js';

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '56'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('dogru-sifre-1', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (p, { method = 'GET', body, device } = {}) => handle(new Request(`http://x${p}`, {
    method,
    headers: { ...(device ? { 'x-nerv-device': device } : { authorization: 'Bearer dogru-sifre-1' }), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }), store);
  const j = async (p, o) => (await call(p, o)).json();
  return { data, call, j };
}

function fakeGroq(reply) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
    return Response.json({ choices: [{ message: { content: reply } }] });
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('sesli cevap en cok 2 kisa cumle; kod, liste, yol okunmaz', () => {
  const long = 'Bugün hava güneşli. Akşama doğru rüzgâr artacak. Yarın yağmur bekleniyor. Hafta sonu ısınacak.';
  assert.deepEqual(voiceCut(long), { say: 'Bugün hava güneşli. Akşama doğru rüzgâr artacak.', more: 'Yarın yağmur bekleniyor. Hafta sonu ısınacak.' });
  const one = `${'kelime '.repeat(50).trim()}.`;
  assert.ok(voiceCut(one).say.split(' ').length <= 31);
  assert.equal(speakable('Dosyayı oluşturdum.\n```js\nx\n```\n- madde\n1. bir\nYol C:\\Isler\\a.txt oldu.'), 'Dosyayı oluşturdum. Yol oldu.');
  assert.equal(speakable('README.md dosyası hazır.'), 'README.md dosyası hazır.');
  // akista: model uzatsa bile ses kisa kalir
  const lim = voiceLimiter();
  assert.equal(lim.add('Birinci cümle kısa.'), 'Birinci cümle kısa.');
  assert.equal(lim.add('İkinci cümle de kısa.'), 'İkinci cümle de kısa.');
  assert.equal(lim.add('Üçüncü okunmaz.'), '');
  assert.equal(lim.held, 'Üçüncü okunmaz.');
  for (const t of ['detay ver', 'Nerv devamını oku', 'ayrıntı ver', 'hepsini oku']) assert.ok(DETAIL_RE.test(t), t);
  assert.ok(!DETAIL_RE.test('hava nasıl'));
});

test('kulaklik modu yaklasik 0,4 sn konusmada keser', () => {
  const t = bargeTracker('kulaklik');
  let fired = false;
  for (let i = 0; i < 14 && !fired; i++) fired = t.push(0.7, 32);
  assert.ok(fired, '~400 ms');
  const d = bargeTracker('dusuk');
  let f2 = false;
  for (let i = 0; i < 12 && !f2; i++) f2 = d.push(0.95, 32);
  assert.ok(!f2, 'dusuk hassasiyet 400 ms de kesmez');
});

test('"detay ver" son cevabin okunmayan kismini modelsiz okur', async () => {
  const s = setup();
  const g = fakeGroq('Bugün hava güneşli. Akşama doğru rüzgâr artacak. Yarın yağmur bekleniyor ve sıcaklık düşecek.');
  try {
    await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv hava nasıl' } });
    const n = g.calls.length;
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv detay ver' } });
    assert.equal(r.reply, 'Yarın yağmur bekleniyor ve sıcaklık düşecek.');
    assert.ok(r.actions.some((a) => a.type === 'speak' && a.all));
    assert.equal(g.calls.length, n, 'model cagrilmadi');
  } finally {
    g.restore();
  }
});

test('kopru modu: is modundaki bagli makinede kendiliginden acik; yerel komutlar Nerv\'de; bagli degilse Nerv cevaplar', async () => {
  const s = setup();
  const g = fakeGroq('Normal beyinden cevap.');
  try {
    const { key, device } = await s.j('/api/pc/pair', { method: 'POST', body: { name: 'Bulut' } });
    await s.j('/api/pc/poll', { device: key });
    // is modu kapali: otomatik kapali
    assert.equal((await s.j('/api/bridge')).settings.mode, false);
    await s.call('/api/pc/mode', { method: 'POST', body: { id: device.id, work: true, password: 'dogru-sifre-1' } });
    const st = await s.j('/api/bridge');
    assert.equal(st.settings.mode, true);
    assert.equal(st.settings.auto, true);
    // "Claude'a sor" demeden dogrudan kopruye
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv node sürümünü söyle' } });
    assert.equal(r.reply, "Claude'a soruyorum.");
    const a = (await s.j('/api/pc/poll', { device: key })).commands[0].action;
    assert.equal(a.prompt, 'node sürümünü söyle');
    await s.call('/api/bridge/cancel', { method: 'POST' });
    // yerel kalanlar: hafiza, panel, detay, sus
    const before = g.calls.length;
    for (const t of ['Nerv bunu hatırla: kahveyi şekersiz içerim', 'Nerv hava panelini aç']) {
      const x = await s.j('/api/chat', { method: 'POST', body: { text: t } });
      assert.notEqual(x.reply, "Claude'a soruyorum.", t);
    }
    assert.ok(g.calls.length > before, 'yerel komutlar Nerv beyninde islendi');
    // secim sunucuda saklanir
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: false } });
    assert.equal((await s.j('/api/bridge')).settings.mode, false);
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: 'auto' } });
    // yardimci bagli degil: Nerv tek cumleyle soyler ve kendisi cevaplar
    s.data.set('pcs', s.data.get('pcs').map((d) => ({ ...d, seenAt: Date.now() - 600_000 })));
    await s.j('/api/bridge/settings', { method: 'POST', body: { mode: true } });
    const off = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv bugün ne yapsam' } });
    assert.equal(off.reply, 'Normal beyinden cevap.');
    assert.match(off.notice, /bağlı değil/);
  } finally {
    g.restore();
  }
});
