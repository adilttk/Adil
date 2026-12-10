// Nerv 1.0: hizli yol, uyarlanan konusma bitisi, tercih esitleme, yardimci guncelleme, kullanici yazilari.
// Tum veriler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handle, STT_DEFAULT } from '../brain/core.mjs';
import { fastReply } from '../brain/fastpath.mjs';
import { cleanPrefs } from '../brain/prefs.mjs';
import { endSilenceMs, splitTracker, trimTail, END_SILENCE } from '../web/src/turns.js';
import { friendlyError, matchesQuery, stateLine, newer as webNewer, VERSION } from '../web/src/ux.js';
import { applyUpdate, checkManifest, newer, sha256, HELPER_FILES } from '../desktop/guncelle.mjs';
import { HELPER_VERSION } from '../desktop/nerv-pc.mjs';

function setup() {
  const data = new Map();
  const store = { get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
  const salt = '9a'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync('deneme-sifre-9', salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g' });
  const call = (p, { method = 'GET', body, device, raw, headers = {} } = {}) => handle(new Request(`http://x${p}`, {
    method,
    headers: { ...(device ? { 'x-nerv-device': device } : { authorization: 'Bearer deneme-sifre-9' }), ...(raw ? {} : { 'content-type': 'application/json' }), ...headers },
    body: raw || (body ? JSON.stringify(body) : undefined),
  }), store);
  const j = async (p, o) => (await call(p, o)).json();
  return { data, call, j };
}

function fakeFetch(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push(String(url)); return handler(String(url), init); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('hizli yol: saat, tarih, gun, selam, ayarlar modelsiz; uzun soru modele kalir', () => {
  const now = new Date('2026-03-05T09:07:00Z'); // Istanbul 12:07, Persembe
  assert.equal(fastReply('Nerv saat kaç', now).reply, 'Saat 12.07.');
  assert.equal(fastReply('Nerv, şimdi saat kaç?', now).reply, 'Saat 12.07.');
  assert.equal(fastReply('bugün ayın kaçı', now).reply, 'Bugün 5 Mart 2026, Perşembe.');
  assert.equal(fastReply('Nerv bugün günlerden ne', now).reply, 'Bugün Perşembe, 5 Mart.');
  assert.match(fastReply('Nerv günaydın', now).reply, /^Günaydın/);
  assert.equal(fastReply('Nerv günaydın', now).greet, true);
  assert.deepEqual(fastReply('Nerv ayarları aç', now).actions, [{ type: 'settings' }]);
  assert.equal(fastReply('Nerv', now).reply, 'Dinliyorum.');
  assert.equal(fastReply('Nerv saat kaçta toplantım var', now), null);
  assert.equal(fastReply('Nerv yarın hava güzel mi', now), null);
  assert.equal(fastReply('', now), null);
});

test('hizli yol sunucuda: model cagrilmaz, kopru modunda bile yerel', async () => {
  const s = setup();
  const g = fakeFetch(() => Response.json({ choices: [{ message: { content: 'model' } }] }));
  try {
    const r = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv saat kaç' } });
    assert.match(r.reply, /^Saat \d\d\.\d\d\.$/);
    assert.equal(r.timing.tier, 'aninda');
    // kopru modu acik ve makine bagli: saat yine Nerv'de
    const { key, device } = await s.j('/api/pc/pair', { method: 'POST', body: { name: 'Deneme sunucu' } });
    await s.j('/api/pc/poll', { device: key });
    await s.call('/api/pc/mode', { method: 'POST', body: { id: device.id, work: true, password: 'deneme-sifre-9' } });
    const r2 = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv bugün ayın kaçı' } });
    assert.match(r2.reply, /^Bugün /);
    assert.equal((await s.j('/api/pc/poll', { device: key })).commands.length, 0, 'kopruye gitmedi');
    // is istegi kopruye gider, kisa "Bakıyorum."
    const r3 = await s.j('/api/chat', { method: 'POST', body: { text: 'Nerv raporu güncelle' } });
    assert.equal(r3.reply, 'Bakıyorum.');
    assert.equal(g.calls.length, 0, 'hicbir model cagrisi yok');
  } finally {
    g.restore();
  }
});

test('yazi cevirme: model listesi beklenmeden turbo, dil tr, ipucu "Nerv"; model kalktiysa listeden secilir', async () => {
  const s = setup();
  const forms = [];
  let gone = false;
  const g = fakeFetch(async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'whisper-large-v4' }] });
    if (url.endsWith('/audio/transcriptions')) {
      const f = init.body;
      forms.push({ model: f.get('model'), language: f.get('language'), prompt: f.get('prompt') });
      if (gone && f.get('model') === STT_DEFAULT) return new Response('{"error":{"message":"The model `whisper-large-v3-turbo` does not exist"}}', { status: 404 });
      return Response.json({ text: 'merhaba dünya' });
    }
    return Response.json({ choices: [{ message: { content: 'x' } }] });
  });
  try {
    const r = await s.j('/api/hear', { method: 'POST', raw: new Uint8Array(3200), headers: { 'content-type': 'audio/wav' } });
    assert.equal(r.text, 'merhaba dünya');
    assert.deepEqual(forms[0], { model: STT_DEFAULT, language: 'tr', prompt: 'Nerv' });
    assert.ok(!g.calls.some((u) => u.endsWith('/models')), 'soguk baslangicta model listesi beklenmedi');
    gone = true;
    await s.j('/api/hear', { method: 'POST', raw: new Uint8Array(3200), headers: { 'content-type': 'audio/wav' } });
    assert.equal(forms.at(-1).model, 'whisper-large-v4');
  } finally {
    g.restore();
  }
});

test('konusma bitisi uyarlanir: kisa komut hizli, uzun anlatim ve bolunme sabirli', () => {
  assert.equal(endSilenceMs({ speechMs: 900 }), END_SILENCE.normal);
  assert.ok(END_SILENCE.normal <= 600 && END_SILENCE.fast >= 400, 'hedef 450-600 ms');
  assert.equal(endSilenceMs({ speechMs: 4000 }), END_SILENCE.normal + 250);
  assert.equal(endSilenceMs({ speechMs: 900, splits: 2 }), END_SILENCE.normal + 200);
  assert.equal(endSilenceMs({ speechMs: 9000, splits: 9, base: END_SILENCE.patient }), 900, 'en cok 900');
  let t = 0;
  const sp = splitTracker(() => t);
  sp.end(); t += 500; sp.start(); // sustuktan 0,5 sn sonra devam: bolunme
  sp.end(); t += 3000; sp.start(); // 3 sn sonra: yeni soz
  assert.equal(sp.count, 1);
  t += 700_000;
  assert.equal(sp.count, 0, '10 dk sonra unutulur');
});

test('sondaki sessizlik kirpilir, konusma korunur', () => {
  const rate = 16000;
  const a = new Float32Array(rate * 2); // 1 sn konusma + 1 sn sessizlik
  for (let i = 0; i < rate; i++) a[i] = Math.sin(i / 5) * 0.3;
  const t = trimTail(a, rate);
  assert.ok(t.length >= rate && t.length <= rate + rate * 0.3, `${t.length}`); // 250 ms pay
  assert.equal(trimTail(new Float32Array(1000), rate).length, 1000, 'tamamen sessiz parcaya dokunulmaz');
});

test('tercihler sunucuda: izinli anahtarlar esitlenir, cihaza ozel ve gecersiz olanlar atilir', async () => {
  assert.deepEqual(cleanPrefs({ theme: 'gunduz', threshold: 0.9, headphones: true, journal: 'evet', rate: 3, endPace: 'fast' }), { theme: 'gunduz', endPace: 'fast' });
  const s = setup();
  assert.deepEqual((await s.j('/api/prefs')).prefs, {});
  await s.j('/api/prefs', { method: 'POST', body: { theme: 'sade', tone: false } });
  await s.j('/api/prefs', { method: 'POST', body: { noWake: true } });
  assert.deepEqual((await s.j('/api/prefs')).prefs, { theme: 'sade', tone: false, noWake: true });
  const anon = await handle(new Request('http://x/api/prefs'), { get: async (k) => s.data.get(k) ?? null, set: async () => {} });
  assert.equal(anon.status, 401);
});

test('yardimciyi guncelle: yalnizca sifreli sayfadan, secilen makinenin kuyruguna; surum gorunur', async () => {
  const s = setup();
  const { key, device } = await s.j('/api/pc/pair', { method: 'POST', body: { name: 'Deneme sunucu' } });
  await s.call('/api/pc/hello', { method: 'POST', device: key, body: { bridge: { version: '1.0.0', ready: true, dir: 'Isler' } } });
  const b = await s.j('/api/bridge');
  assert.equal(b.version, '1.0.0');
  assert.equal(b.trust, 'dikkatli');
  assert.equal((await s.call('/api/pc/update', { method: 'POST', body: { id: 'yok' } })).status, 404);
  assert.equal((await s.call('/api/pc/update', { method: 'POST', device: key, body: { id: device.id } })).status, 401, 'cihaz anahtari kendini guncelleyemez');
  await s.j('/api/pc/update', { method: 'POST', body: { id: device.id } });
  const cmds = (await s.j('/api/pc/poll', { device: key })).commands;
  assert.deepEqual(cmds.map((c) => c.action), [{ do: 'guncelle' }]);
});

function fakeSite(files, { tamper = null } = {}) {
  const manifest = { version: '1.0.1', files: Object.entries(files).map(([name, text]) => ({ name, sha256: sha256(Buffer.from(text)), size: text.length })) };
  return async (url) => {
    const u = new URL(url);
    if (u.pathname === '/yardimci/manifest.json') return Response.json(manifest);
    const name = u.pathname.replace('/yardimci/', '');
    if (!(name in files)) return new Response('yok', { status: 404 });
    return new Response(name === tamper ? `${files[name]}// degistirildi` : files[name]);
  };
}

test('guncelleme: hepsi SHA-256 ile dogrulanir, eskiler yedeklenir; biri tutmazsa hicbir dosya degismez', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-guncelle-'));
  try {
    fs.writeFileSync(path.join(dir, 'nerv-pc.mjs'), '// eski');
    fs.writeFileSync(path.join(dir, 'kopru.mjs'), '// ayni');
    const files = { 'nerv-pc.mjs': '// yeni yardimci', 'kopru.mjs': '// ayni', 'izin.mjs': '// yeni izin' };
    // 1) bir dosya bozuk: hicbir sey yazilmaz
    await assert.rejects(applyUpdate({ server: 'https://nerv.example', dir, fetchImpl: fakeSite(files, { tamper: 'izin.mjs' }) }), /doğrulanamadı/);
    assert.equal(fs.readFileSync(path.join(dir, 'nerv-pc.mjs'), 'utf8'), '// eski');
    assert.ok(!fs.existsSync(path.join(dir, 'izin.mjs')));
    // 2) hepsi dogru: degisenler yazilir, eskisi yedeklenir
    const r = await applyUpdate({ server: 'https://nerv.example', dir, fetchImpl: fakeSite(files) });
    assert.equal(r.version, '1.0.1');
    assert.deepEqual(r.changed.sort(), ['izin.mjs', 'nerv-pc.mjs']);
    assert.equal(fs.readFileSync(path.join(dir, 'nerv-pc.mjs'), 'utf8'), '// yeni yardimci');
    assert.equal(fs.readFileSync(path.join(dir, 'onceki', 'nerv-pc.mjs'), 'utf8'), '// eski');
    // 3) listede bilinmeyen dosya adi reddedilir
    assert.throws(() => checkManifest({ version: '1', files: [{ name: '../../Windows/x.exe', sha256: 'a'.repeat(64) }] }), /bilinmeyen/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('surum ve yazilar: surum 1.0, karsilastirma, tek cumlelik hatalar, ayar arama, durum satiri', () => {
  assert.equal(VERSION, '1.2.5');
  assert.equal(HELPER_VERSION, '1.2.4', 'yardimci degismedi; gereksiz guncelleme istenmesin');
  for (const f of HELPER_FILES) assert.ok(fs.existsSync(path.join('desktop', f)), f);
  for (const [a, b] of [['1.0.1', '1.0.0'], ['1.0.0', '1.0.0'], ['0.9', '1.0'], ['1.10.0', '1.9.9']]) assert.equal(webNewer(a, b), newer(a, b), `${a} ${b}`);
  assert.equal(newer('1.10.0', '1.9.9'), true);
  assert.match(friendlyError({ status: 0, message: 'Beyin zamanında cevap vermedi, tekrar söyle.' }), /gecikti/);
  assert.match(friendlyError({ status: 0, message: 'Beyne ulaşılamadı.' }), /İnternete ulaşamadım/);
  assert.match(friendlyError({ status: 502, message: 'groq 401: invalid api key' }), /Groq anahtarı/);
  assert.match(friendlyError({ status: 500, message: 'x' }), /sunucusu/);
  assert.equal(friendlyError({ status: 409, message: 'Claude hâlâ önceki soruyu cevaplıyor.' }), 'Claude hâlâ önceki soruyu cevaplıyor.');
  for (const e of [{ status: 0, message: '' }, { status: 418, message: 'TypeError: x is undefined' }]) assert.equal(friendlyError(e).split(/[.!?](\s|$)/).filter((x) => x && x.trim()).length, 1);
  assert.ok(matchesQuery('Köprü modu: açıkken her şey Claude\'a gider', 'kopru'));
  assert.ok(matchesQuery('Kulaklık modu', 'KULAKLIK mod'));
  assert.ok(!matchesQuery('Tema', 'ses'));
  assert.equal(stateLine(null).on, false);
  assert.equal(stateLine({ paired: true, device: 'Bulut', online: true, settings: { mode: true }, work: true, trust: 'rahat' }).text, 'Bulut bağlı · Köprü modu · Rahat');
  assert.equal(stateLine({ paired: true, device: 'Ev', online: false, settings: { mode: true }, work: false }).text, 'Ev çevrimdışı · Nerv modu · Salt okunur');
});
