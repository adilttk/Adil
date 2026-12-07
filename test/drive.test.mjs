import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { handle, setClaudeFactory, extractActions } from '../brain/core.mjs';
import { setDriveFetch, lineDiff, matchReport, speakable, DRIVE_SCOPE } from '../brain/drive.mjs';

const PASS = 'dogru-sifre-1';

function makeStore() {
  const data = new Map();
  const salt = 'ab'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}

const call = (store, path, { method, body, auth = true } = {}) => handle(new Request(`https://nerv.test${path}`, {
  method: method || (body ? 'POST' : 'GET'),
  headers: { ...(auth ? { authorization: `Bearer ${PASS}` } : {}), 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store);
const api = (...a) => call(...a).then((r) => r.json());

/** Sahte Google: OAuth ve Drive v3 uc noktalari. */
function fakeGoogle() {
  const g = {
    files: {
      root: { id: 'root1', name: 'Eski Raporlar', mimeType: 'application/vnd.google-apps.folder' },
      sub: { id: 'sub1', name: 'Mağaza', mimeType: 'application/vnd.google-apps.folder', parent: 'root1' },
      doc: { id: 'doc1', name: 'Haftalık rapor', mimeType: 'application/vnd.google-apps.document', parent: 'sub1', version: '5', modifiedTime: '2026-12-01T08:00:00Z', text: '# Durum\nSipariş: 120\nKargo: Aras\n' },
      md: { id: 'md1', name: 'Blog.md', mimeType: 'text/markdown', parent: 'root1', version: '2', modifiedTime: '2026-12-02T08:00:00Z', text: 'Yazı sayısı 4' },
      pdf: { id: 'pdf1', name: 'Fatura.pdf', mimeType: 'application/pdf', parent: 'root1', version: '1', modifiedTime: '2026-12-02T08:00:00Z' },
    },
    calls: [],
    tokenFails: false,
  };
  setDriveFetch(async (input, init = {}) => {
    const u = new URL(String(input));
    g.calls.push(`${init.method || 'GET'} ${u.host}${u.pathname}`);
    const reply = (obj, status = 200) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });
    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/token') {
      const p = new URLSearchParams(init.body);
      if (p.get('client_secret') !== 'gizli') return reply({ error: 'invalid_client' }, 401);
      if (p.get('grant_type') === 'authorization_code') {
        if (p.get('code') !== 'kod-123') return reply({ error: 'invalid_grant' }, 400);
        return reply({ access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-1', scope: DRIVE_SCOPE });
      }
      if (g.tokenFails) return reply({ error: 'invalid_grant' }, 400);
      return reply({ access_token: 'at-2', expires_in: 3599 });
    }
    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/revoke') return reply({});
    assert.equal(u.host, 'www.googleapis.com');
    assert.match(init.headers?.authorization || '', /^Bearer at-/);
    assert.ok(!init.method || init.method === 'GET', 'Drive\'a yalnizca okuma istegi gider');
    const all = Object.values(g.files);
    if (u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q');
      const named = q.match(/name = '([^']+)'/);
      if (named) return reply({ files: all.filter((f) => f.name === named[1] && f.id === 'root1') });
      const parent = q.match(/'([^']+)' in parents/)[1];
      return reply({ files: all.filter((f) => f.parent === parent).map(({ text, parent: _, ...m }) => m) });
    }
    const m = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
    const f = all.find((x) => x.id === m?.[1]);
    if (!f) return reply({ error: {} }, 404);
    if (m[2]) { assert.equal(u.searchParams.get('mimeType'), 'text/plain'); return reply(f.text); }
    assert.equal(u.searchParams.get('alt'), 'media');
    return reply(f.text);
  });
  return g;
}

function fakeClaude() {
  const prompts = [];
  setClaudeFactory(() => ({
    messages: {
      create: async (p) => {
        const last = p.messages.at(-1).content;
        prompts.push(p);
        if (/ne değişti/i.test(last)) return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: '[[DRIVE is=degisenler]]' }] };
        if (/raporunu oku/i.test(last)) return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: '[[DRIVE is=oku proje="mağaza"]]' }] };
        if (/EKLENEN SATIRLAR/.test(last)) return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: 'Sipariş sayısı 120\'den 180\'e çıktı.' }] };
        return { stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 }, content: [{ type: 'text', text: 'Yeni rapor özeti.' }] };
      },
    },
  }));
  return prompts;
}

test('satir farki, eslestirme, okunabilir metin', () => {
  assert.deepEqual(lineDiff('a\nb\n\nc', 'a\n  b  \nc\nd'), { added: ['d'], removed: [] });
  assert.deepEqual(lineDiff('a\nb', 'a\nx'), { added: ['x'], removed: ['b'] });
  const idx = [{ id: '1', project: 'Mağaza', name: 'Haftalık', modifiedTime: '2026-01-01' }, { id: '2', project: 'Blog', name: 'Blog.md', modifiedTime: '2026-01-02' }];
  assert.equal(matchReport(idx, 'magaza')?.id, '1');
  assert.equal(matchReport(idx, 'mağaza projesi')?.id, '1');
  assert.equal(matchReport(idx, 'yok'), null);
  assert.equal(speakable('# Başlık\n- **kalın** [link](https://x.y)'), 'Başlık kalın link');
  assert.deepEqual(extractActions('[[DRIVE is=oku proje="Mağaza"]]').actions, [{ type: 'drive', do: 'oku', project: 'Mağaza' }]);
  assert.deepEqual(extractActions('[[DRIVE is=degisenler]]').actions, [{ type: 'drive', do: 'degisenler' }]);
});

test('ayarlar sirlari geri vermez, baglanma linki ve geri donus', async () => {
  const g = fakeGoogle();
  const store = makeStore();
  assert.equal((await call(store, '/api/drive', { auth: false })).status, 401, 'sifresiz olmaz');
  let s = await api(store, '/api/drive', { body: { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'gizli' } });
  assert.equal(s.hasClient, true);
  assert.equal(s.connected, false);
  assert.ok(!JSON.stringify(s).includes('gizli'), 'gizli anahtar sayfaya donmez');
  const bad = await api(store, '/api/drive', { body: { clientId: 'yanlis' } });
  assert.match(bad.error, /apps\.googleusercontent\.com/);

  const { url } = await api(store, '/api/drive/connect', { method: 'POST' });
  const u = new URL(url);
  assert.equal(u.host, 'accounts.google.com');
  assert.equal(u.searchParams.get('scope'), DRIVE_SCOPE);
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://nerv.test/api/drive/callback');
  const state = u.searchParams.get('state');

  // yanlis state kabul edilmez (ve tek kullanimliktir)
  let r = await call(store, `/api/drive/callback?state=baska&code=kod-123`, { auth: false });
  assert.equal(r.status, 400);
  assert.equal((await api(store, '/api/drive')).connected, false);
  const { url: url2 } = await api(store, '/api/drive/connect', { method: 'POST' });
  r = await call(store, `/api/drive/callback?state=${new URL(url2).searchParams.get('state')}&code=kod-123`, { auth: false });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /bağlandı/);
  assert.notEqual(state, new URL(url2).searchParams.get('state'));
  s = await api(store, '/api/drive');
  assert.equal(s.connected, true);
  assert.ok(!JSON.stringify(s).includes('rt-1'));
  assert.equal(store.data.get('drive').refreshToken, 'rt-1');
  assert.ok(g.calls.includes('POST oauth2.googleapis.com/token'));
});

test('tarama, fark, sesli "ne degisti" ve "raporunu oku"', async () => {
  const g = fakeGoogle();
  const prompts = fakeClaude();
  const store = makeStore();
  store.data.set('drive', { clientId: '1.apps.googleusercontent.com', clientSecret: 'gizli', refreshToken: 'rt-1', folderName: 'Eski Raporlar' }); // kendi adini vermis: duz eski yapi okunur

  // ilk tarama: hepsi yeni
  let r = await api(store, '/api/drive/check', { method: 'POST' });
  assert.deepEqual(r.changed.map((f) => f.project).sort(), ['Blog', 'Mağaza']);
  assert.deepEqual(r.skipped, ['Fatura.pdf']);
  let reports = (await api(store, '/api/drive/reports')).reports;
  assert.equal(reports.length, 3);
  assert.equal(reports.find((f) => f.id === 'doc1').summary, 'Yeni rapor özeti.');

  // sesli: ilk soruda iki yeni rapor
  let chat = await api(store, '/api/chat', { body: { text: 'Nerv projelerde ne değişti?' } });
  assert.match(chat.reply, /2 raporda değişiklik var/);
  chat = await api(store, '/api/chat', { body: { text: 'Nerv projelerde ne değişti?' } });
  assert.match(chat.reply, /değişiklik yok/);

  // rapor guncellendi
  g.files.doc.version = '6';
  g.files.doc.modifiedTime = '2026-12-03T08:00:00Z';
  g.files.doc.text = '# Durum\nSipariş: 180\nKargo: Aras\nYeni: iade oranı %2\n';
  r = await api(store, '/api/drive/check', { method: 'POST' });
  assert.equal(r.changed.length, 1);
  const diffPrompt = prompts.at(-1).messages[0].content;
  assert.match(diffPrompt, /EKLENEN SATIRLAR:\nSipariş: 180\nYeni: iade oranı %2/);
  assert.match(diffPrompt, /ÇIKAN SATIRLAR:\nSipariş: 120/);
  const one = await api(store, '/api/drive/reports/doc1');
  assert.deepEqual(one.diff.removed, ['Sipariş: 120']);

  // ayni surum tekrar indirilmez
  const before = g.calls.filter((c) => c.includes('/export')).length;
  await api(store, '/api/drive/check', { method: 'POST' });
  assert.equal(g.calls.filter((c) => c.includes('/export')).length, before);

  chat = await api(store, '/api/chat', { body: { text: 'Nerv projelerde ne değişti?' } });
  assert.equal(chat.reply, '1 raporda değişiklik var. Mağaza: Sipariş sayısı 120\'den 180\'e çıktı.');

  chat = await api(store, '/api/chat', { body: { text: 'Nerv mağaza projesinin son raporunu oku' } });
  assert.match(chat.reply, /^Mağaza projesinin son raporu, 3 Aralık/);
  assert.match(chat.reply, /Sipariş: 180/);
  assert.deepEqual(chat.actions, [{ type: 'report', source: 'drive', id: 'doc1' }]);
  // Drive'a hicbir yazma istegi gitmedi
  assert.ok(g.calls.every((c) => c.startsWith('GET www.googleapis.com') || c.includes('oauth2.googleapis.com')));
});

test('suresi dolan yenileme anahtari anlasilir hata verir', async () => {
  const g = fakeGoogle();
  fakeClaude();
  g.tokenFails = true;
  const store = makeStore();
  store.data.set('drive', { clientId: '1.apps.googleusercontent.com', clientSecret: 'gizli', refreshToken: 'rt-eski' });
  const r = await api(store, '/api/drive/check', { method: 'POST' });
  assert.match(r.error, /süresi dolmuş/);
  assert.match(r.error, /In production/);
  const s = await api(store, '/api/drive');
  assert.equal(s.connected, false);
  assert.match(s.lastError, /süresi dolmuş/);
  const chat = await api(store, '/api/chat', { body: { text: 'Nerv projelerde ne değişti?' } });
  assert.match(chat.reply, /Drive'a bakamadım/);
});
