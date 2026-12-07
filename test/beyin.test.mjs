// Nerv-Beyin: proje durumlari, projeler ozeti, gorev iletme (yardimci yerel Drive'a yazar), kopru izinleri.
// Tum proje adlari ve metinler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handle, setClaudeFactory, extractActions } from '../brain/core.mjs';
import { setDriveFetch } from '../brain/drive.mjs';
import { parseDurum, parseGorev, taskFileName, taskBody, matchProject, projectsBrief, projectSlug, TASK_FILE_RE } from '../brain/beyin.mjs';
import { writeTask, findBeyin, TASK_FILE_RE as HELPER_RE } from '../desktop/nerv-pc.mjs';
import { classify } from '../desktop/izin.mjs';
import { claudeArgs, claudeWorkArgs } from '../desktop/kopru.mjs';

const PASS = 'deneme-sifre-5';
const FOLDER = 'application/vnd.google-apps.folder';

const DURUM_A = `# Kuşkonmaz Atölyesi
Güncelleme: 2026-03-04 10:15 (Türkiye saati)

## Özet
Deneme amaçlı bir atölye projesi. Yeni katalog hazırlanıyor.

## Son değişiklikler
- 2026-03-04: katalog taslağı bitti

## Açık işler
- Fiyat listesi, Adil

## Kararlar
- 2026-03-01: kırmızı tema

## Adil'den beklenen
- Kapak fotoğrafını seçmesi

## Önemli bilgiler
Hedef: 40 ürün.
`;

const DURUM_B = `# Mavi Kuş
Güncelleme: 2026-03-03 09:00

## Özet
Uydurma bir blog projesi.

## Adil'den beklenen
Yok
`;

function makeStore() {
  const data = new Map();
  const salt = 'cd'.repeat(16);
  data.set('config', { salt, passHash: pbkdf2Sync(PASS, salt, 20000, 32, 'sha256').toString('hex'), groqKey: 'g', anthropicKey: 'a' });
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); } };
}
const call = (store, p, { method, body, device } = {}) => handle(new Request(`https://nerv.test${p}`, {
  method: method || (body ? 'POST' : 'GET'),
  headers: { ...(device ? { 'x-nerv-device': device } : { authorization: `Bearer ${PASS}` }), 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}), store);
const api = (...a) => call(...a).then((r) => r.json());

/** Sahte Drive: Nerv-Beyin/{BENI-OKU.md, projeler/<ad>/durum.md, gorevler/*} */
function fakeDrive() {
  const g = {
    files: {
      root: { id: 'r', name: 'Nerv-Beyin', mimeType: FOLDER },
      oku: { id: 'oku', name: 'BENI-OKU.md', mimeType: 'text/markdown', parent: 'r', version: '1', modifiedTime: '2026-03-01T08:00:00Z', text: '# Nerv-Beyin' },
      pr: { id: 'pr', name: 'projeler', mimeType: FOLDER, parent: 'r' },
      gr: { id: 'gr', name: 'gorevler', mimeType: FOLDER, parent: 'r' },
      pa: { id: 'pa', name: 'kuskonmaz-atolyesi', mimeType: FOLDER, parent: 'pr' },
      pb: { id: 'pb', name: 'mavi-kus', mimeType: FOLDER, parent: 'pr' },
      da: { id: 'da', name: 'durum.md', mimeType: 'text/markdown', parent: 'pa', version: '3', modifiedTime: '2026-03-04T07:15:00Z', text: DURUM_A },
      db: { id: 'db', name: 'durum.md', mimeType: 'text/markdown', parent: 'pb', version: '1', modifiedTime: '2026-03-03T06:00:00Z', text: DURUM_B },
    },
    writes: 0,
  };
  setDriveFetch(async (input, init = {}) => {
    const u = new URL(String(input));
    const reply = (obj, status = 200) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });
    if (u.host === 'oauth2.googleapis.com') return reply({ access_token: 'at-9', expires_in: 3599 });
    if (init.method && init.method !== 'GET') g.writes++;
    const all = Object.values(g.files);
    if (u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q');
      const named = q.match(/name = '([^']+)'/);
      if (named) return reply({ files: all.filter((f) => f.name === named[1] && !f.parent) });
      const parent = q.match(/'([^']+)' in parents/)[1];
      return reply({ files: all.filter((f) => f.parent === parent).map(({ text, parent: _, ...m }) => m) });
    }
    const f = all.find((x) => x.id === u.pathname.split('/')[4]);
    return f ? reply(f.text) : reply({}, 404);
  });
  return g;
}

function fakeClaude() {
  const seen = [];
  setClaudeFactory(() => ({
    messages: {
      create: async (p) => {
        const last = p.messages.at(-1).content;
        seen.push(p);
        const out = (text) => ({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text }] });
        if (/projelerde ne var/i.test(last)) return out('[[DRIVE is=projeler]]');
        if (/benden ne bekleniyor/i.test(last)) return out('[[DRIVE is=bekleyen proje="kuşkonmaz"]]');
        if (/mavi.*ilet/i.test(last)) return out('[[GOREV proje="mavi kuş" baslik="Yeni yazı taslağı" istek="Bahar için yeni yazı taslağı hazırla"]]');
        if (/belirsiz.*ilet/i.test(last)) return out('[[GOREV proje="olmayan" baslik="X" istek="bir şey yap"]]');
        return out('Tamam.');
      },
    },
  }));
  return seen;
}

test('durum ve gorev dosyalari BENI-OKU bicimine gore okunur; dosya adi ve proje eslestirme', () => {
  const d = parseDurum(DURUM_A);
  assert.equal(d.title, 'Kuşkonmaz Atölyesi');
  assert.match(d.updated, /^2026-03-04 10:15/);
  assert.match(d.ozet, /katalog hazırlanıyor/);
  assert.match(d.bekleyen, /Kapak fotoğrafını/);
  assert.equal(parseDurum(DURUM_B).bekleyen, '', '"Yok" bekleyen sayilmaz');

  const date = new Date('2026-03-04T21:05:00Z'); // Istanbul 05 Mart 00:05
  const file = taskFileName(date, 'Mavi Kuş', 'Yeni yazı: taslağı!');
  assert.equal(file, '2026-03-05-0005-mavi-kus-yeni-yazi-taslagi.md');
  assert.ok(TASK_FILE_RE.test(file) && HELPER_RE.test(file));
  const g = parseGorev(taskBody({ baslik: 'Yeni yazı', proje: 'mavi-kus', date, istek: 'Taslak hazırla' }));
  assert.deepEqual([g.title, g.proje, g.tarih, g.durum, g.istek, g.sonuc], ['Yeni yazı', 'mavi-kus', '2026-03-05 00:05', 'yeni', 'Taslak hazırla', '']);

  const known = ['kuskonmaz-atolyesi', 'mavi-kus', 'mavi-dag'];
  assert.deepEqual(matchProject(known, 'Kuşkonmaz'), { hit: 'kuskonmaz-atolyesi' });
  assert.deepEqual(matchProject(known, 'mavi kuş'), { hit: 'mavi-kus' });
  assert.deepEqual(matchProject(known, 'mavi'), { ambiguous: ['mavi-kus', 'mavi-dag'] });
  assert.deepEqual(matchProject(known, 'yok'), { none: true });
  assert.equal(projectSlug('Ç Ş Ğ ü'), 'c-s-g-u');

  assert.deepEqual(extractActions('[[DRIVE is=projeler]]').actions, [{ type: 'drive', do: 'projeler' }]);
  assert.deepEqual(extractActions('[[DRIVE is=bekleyen]]').actions, [{ type: 'drive', do: 'bekleyen', project: '' }]);
  assert.deepEqual(extractActions('[[GÖREV proje="a" baslik="b" istek="c d"]]').actions, [{ type: 'gorev', project: 'a', title: 'b', text: 'c d' }]);
});

test('Nerv-Beyin taranir: eski varsayilandan gecis, projeler ozeti baglamda, "ne var" ve "ne bekleniyor"', async () => {
  const g = fakeDrive();
  const seen = fakeClaude();
  const store = makeStore();
  // 1.0'da kaydedilmis eski varsayilan ad: yeni varsayilana gecilir
  store.data.set('drive', { clientId: '1.apps.googleusercontent.com', clientSecret: 'gizli', refreshToken: 'rt', folderName: 'Nerv Raporlar', folderId: 'eski-klasor' });
  assert.equal((await api(store, '/api/drive')).folderName, 'Nerv-Beyin');
  const r = await api(store, '/api/drive/check', { method: 'POST' });
  assert.deepEqual(r.changed.map((f) => f.project).sort(), ['kuskonmaz-atolyesi', 'mavi-kus'], 'BENI-OKU rapor sayilmaz');
  const index = store.data.get('drive:index');
  assert.ok(index.every((f) => f.kind === 'durum'));
  assert.match(projectsBrief(index), /kuskonmaz-atolyesi \(güncelleme 2026-03-04 10:15.*Adil'den beklenen: Kapak/);

  let chat = await api(store, '/api/chat', { body: { text: 'Nerv projelerde ne var?' } });
  assert.match(chat.reply, /^2 proje var\. kuskonmaz-atolyesi: Deneme amaçlı bir atölye projesi\./);
  // her konusmada cekirdek baglamda projeler ozeti
  const sys = JSON.stringify(seen.at(-1).system);
  assert.match(sys, /Adil'in projeleri \(Nerv-Beyin/);
  assert.match(sys, /mavi-kus/);
  chat = await api(store, '/api/chat', { body: { text: 'Nerv kuşkonmaz projesinde benden ne bekleniyor?' } });
  assert.match(chat.reply, /kuskonmaz-atolyesi projesinde senden beklenen: Kapak fotoğrafını seçmesi/);
  const projects = await api(store, '/api/projects');
  assert.equal(projects.beyin[0].project, 'kuskonmaz-atolyesi');
  assert.equal(g.writes, 0, 'Drive\'a yazma istegi yok');
});

test('gorev iletme: makine yoksa bekler, Drive klasorune ulasan yardimci baglaninca yazilir; tamamlaninca bir kez haber', async () => {
  const g = fakeDrive();
  fakeClaude();
  const store = makeStore();
  store.data.set('drive', { clientId: '1.apps.googleusercontent.com', clientSecret: 'gizli', refreshToken: 'rt' });
  await api(store, '/api/drive/check', { method: 'POST' });

  let chat = await api(store, '/api/chat', { body: { text: 'Nerv bunu belirsiz projeye ilet' } });
  assert.match(chat.reply, /Hangi projeye ileteyim\? Nerv-Beyin'deki projeler: kuskonmaz-atolyesi, mavi-kus/);
  assert.equal((store.data.get('beyin:tasks') || []).length, 0, 'belirsizse gorev olusmaz');

  chat = await api(store, '/api/chat', { body: { text: 'Nerv mavi kuşa şunu ilet' } });
  assert.match(chat.reply, /^mavi-kus projesine görev hazır: "Bahar için yeni yazı taslağı hazırla"\. Bilgisayar yardımcısı Drive klasörüne şu an ulaşamıyor/);
  let [task] = store.data.get('beyin:tasks');
  assert.equal(task.state, 'bekliyor');
  assert.match(task.file, /^\d{4}-\d{2}-\d{2}-\d{4}-mavi-kus-yeni-yazi-taslagi\.md$/);
  assert.match(task.content, /^# Yeni yazı taslağı\nProje: mavi-kus\nTarih: .+\nDurum: yeni\n\n## İstek\nBahar için yeni yazı taslağı hazırla\n/);

  // Drive klasoru OLMAYAN makine baglanir: gorev ona gitmez
  const a = await api(store, '/api/pc/pair', { body: { name: 'Deneme masaustu' } });
  await api(store, '/api/pc/hello', { device: a.key, body: { bridge: { ready: true, beyin: false } } });
  assert.equal((await api(store, '/api/pc/poll', { device: a.key })).commands.length, 0);
  // Drive klasoru OLAN makine baglanir: bekleyen gorev ona gider
  const b = await api(store, '/api/pc/pair', { body: { name: 'Deneme sunucu' } });
  await api(store, '/api/pc/hello', { device: b.key, body: { bridge: { ready: true, beyin: true } } });
  const { commands } = await api(store, '/api/pc/poll', { device: b.key });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].action.do, 'gorev_yaz');
  assert.equal(commands[0].action.file, task.file);
  await api(store, '/api/pc/result', { device: b.key, body: { id: commands[0].id, do: 'gorev_yaz', file: task.file, ok: true, message: 'yazıldı' } });
  [task] = store.data.get('beyin:tasks');
  assert.equal(task.state, 'yazildi');

  // Proje gorevi bitirip dosyayi gunceller; Drive taramasi bunu gorur, Nerv bir kez haber verir
  g.files.t1 = { id: 't1', name: task.file, mimeType: 'text/markdown', parent: 'gr', version: '2', modifiedTime: '2026-03-06T08:00:00Z', text: `# Yeni yazı taslağı\nProje: mavi-kus\nTarih: 2026-03-05 00:05\nDurum: tamamlandı\n\n## İstek\nBahar için yeni yazı taslağı hazırla\n\n## Sonuç\nTaslak taslaklar klasöründe.\n` };
  await api(store, '/api/drive/check', { method: 'POST' });
  let ann = await api(store, '/api/beyin/announce');
  assert.deepEqual(ann.done, [{ file: task.file, proje: 'mavi-kus', baslik: 'Yeni yazı taslağı', sonuc: 'Taslak taslaklar klasöründe.' }]);
  await api(store, '/api/drive/check', { method: 'POST' });
  ann = await api(store, '/api/beyin/announce');
  assert.deepEqual(ann.done, [], 'bir kez');
  // gorev dosyasi "projelerde ne degisti"ye rapor olarak karismaz
  assert.ok(!(await api(store, '/api/projects')).beyin.some((p) => p.project === 'görevler'));
  assert.equal(g.writes, 0);
});

test('yardimci gorev dosyasini yalnizca gorevler altina, yalnizca yeni dosya olarak yazar', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nerv-beyin-'));
  const beyin = path.join(root, 'Nerv-Beyin');
  fs.mkdirSync(path.join(beyin, 'gorevler'), { recursive: true });
  fs.mkdirSync(path.join(beyin, 'projeler', 'mavi-kus'), { recursive: true });
  try {
    const name = '2026-03-05-0005-mavi-kus-deneme.md';
    const out = writeTask(beyin, name, '# Deneme\n');
    assert.equal(fs.readFileSync(out, 'utf8'), '# Deneme\n');
    assert.throws(() => writeTask(beyin, name, '# Baska\n'), /zaten var/);
    assert.equal(fs.readFileSync(out, 'utf8'), '# Deneme\n', 'uzerine yazilmadi');
    for (const bad of ['../durum.md', '..\\x.md', 'projeler/mavi-kus/durum.md', 'C:\\x.md', 'deneme.md', '2026-03-05-0005-a.txt', '2026-03-05-0005-A.md']) {
      assert.throws(() => writeTask(beyin, bad, 'x'), /geçersiz/, bad);
    }
    assert.throws(() => writeTask(null, name, 'x'), /bulunamadı/);
    assert.throws(() => writeTask(beyin, '2026-03-05-0005-bos.md', '  '), /boş/);
    // gorevler baska yere giden bir baglantiysa yazilmaz
    const evil = path.join(root, 'Sahte-Beyin');
    fs.mkdirSync(evil);
    let linked = true;
    try { fs.symlinkSync(path.join(root, 'baska'), path.join(evil, 'gorevler'), 'junction'); fs.mkdirSync(path.join(root, 'baska')); } catch { linked = false; }
    if (linked) assert.throws(() => writeTask(evil, '2026-03-05-0005-x.md', 'x'), /içinde değil/);
    // klasor bulma: ayar > ortam degiskeni > Drive'in bilinen yerleri
    assert.equal(findBeyin({ beyinDir: beyin }), path.resolve(beyin));
    assert.equal(findBeyin({}, { env: { NERV_BEYIN: beyin } }), path.resolve(beyin));
    const seen = [];
    assert.equal(findBeyin({}, { env: {}, platform: 'win32', exists: (p) => { seen.push(p); return p === "G:\\Drive'ım\\Nerv-Beyin\\gorevler"; } }), path.resolve("G:\\Drive'ım\\Nerv-Beyin"));
    assert.equal(findBeyin({}, { env: {}, platform: 'win32', exists: () => false }), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('kopru: Nerv-Beyin okunur, yalnizca gorevler altina yeni dosya yazilir', () => {
  const beyin = path.resolve('/deneme/Nerv-Beyin');
  const ctx = { workDirs: [path.resolve('/deneme/isler')], beyinDir: beyin, exists: (p) => p.endsWith('var.md') };
  assert.equal(classify('Read', { file_path: path.join(beyin, 'projeler', 'mavi-kus', 'durum.md') }, ctx).tier, 'oto');
  assert.equal(classify('Grep', { path: beyin }, ctx).tier, 'oto');
  assert.equal(classify('Write', { file_path: path.join(beyin, 'gorevler', '2026-03-05-0005-x.md') }, ctx).tier, 'oto');
  assert.equal(classify('Write', { file_path: path.join(beyin, 'gorevler', 'var.md') }, ctx).tier, 'yasak', 'uzerine yazma');
  assert.equal(classify('Write', { file_path: path.join(beyin, 'projeler', 'mavi-kus', 'durum.md') }, ctx).tier, 'yasak');
  assert.equal(classify('Write', { file_path: path.join(beyin, 'gorevler', 'alt', 'x.md') }, ctx).tier, 'yasak');
  assert.equal(classify('Edit', { file_path: path.join(beyin, 'gorevler', 'var.md') }, ctx).tier, 'yasak');
  assert.equal(classify('Write', { file_path: path.join(beyin, 'gorevler', '..', 'BENI-OKU.md') }, ctx).tier, 'yasak');

  const ro = claudeArgs({ prompt: 'merhaba', beyinDir: beyin });
  assert.equal(ro[ro.indexOf('--add-dir') + 1], beyin);
  assert.match(ro[ro.indexOf('--append-system-prompt') + 1], /Nerv-Beyin/);
  assert.ok(!claudeArgs({ prompt: 'merhaba' }).includes('--add-dir'));
  const wk = claudeWorkArgs({ prompt: 'merhaba', workDirs: ctx.workDirs, beyinDir: beyin, mcpConfig: { mcpServers: {} } });
  assert.equal(wk[wk.indexOf('--add-dir') + 1], beyin);
  assert.match(wk[wk.indexOf('--append-system-prompt') + 1], /yalnızca gorevler\/ altına YENİ/);
});
