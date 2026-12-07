// Nerv-Beyin: Adil'in Claude projelerinin ortak klasoru (Google Drive).
//   projeler/<proje>/durum.md  her projenin durum raporu (Nerv okur)
//   gorevler/<dosya>.md        Adil'in Nerv uzerinden bir projeye ilettigi gorevler
// Bulut Drive izni salt okunur kalir. Gorev dosyasini etkin makinedeki yardimci, yerel Drive
// klasorune YENI dosya olarak yazar (nerv-pc.mjs > writeTask). Bu dosya saf fonksiyonlar ve
// sunucu tarafindaki gorev kuyrugunu icerir.
import { devices, isOnline, queueTo } from './devices.mjs';
import { notify } from './push.mjs';

export const BEYIN = {
  maxTasks: 60, // saklanan gorev kaydi
  briefProjects: 12, // cekirdek baglama giren en fazla proje
  staleMs: 10 * 60 * 1000, // duyuru yoklamasinda Drive bundan eskiyse yeniden taranir
};

const TR = { ğ: 'g', ü: 'u', ş: 's', ı: 'i', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };
/** Proje adi bicimi: kucuk harf, Turkce karaktersiz, tireli (BENI-OKU.md). */
export function projectSlug(s) {
  return String(s || '').toLocaleLowerCase('tr').replace(/[ğüşıöçâîû]/g, (c) => TR[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

/** Markdown'u "## Baslik" bolumlerine ayirir. */
function sections(text) {
  const out = { _title: '', _head: [] };
  let cur = '_head';
  for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const h1 = /^#\s+(.+)$/.exec(line);
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h1 && !out._title) { out._title = h1[1].trim(); continue; }
    if (h2) { cur = projectSlug(h2[1]); out[cur] = []; continue; }
    (out[cur] ||= []).push(line);
  }
  return out;
}
const body = (lines) => (lines || []).join('\n').trim();
const oneLine = (s, n) => { const t = String(s || '').replace(/^[\s>*-]+/gm, '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n).replace(/\s\S*$/, '')}…` : t; };
const field = (head, name) => new RegExp(`^${name}\\s*:\\s*(.+)$`, 'im').exec(body(head))?.[1]?.trim() || '';

const NONE_RE = /^(yok|-|—|hiçbir şey|yok\.)$/i;

/** durum.md: baslik, guncelleme, ozet, Adil'den beklenen, acik isler. */
export function parseDurum(text) {
  const s = sections(text);
  const bekleyen = body(s['adil-den-beklenen'] || s['adilden-beklenen']);
  return {
    title: s._title,
    updated: field(s._head, 'Güncelleme') || field(s._head, 'Guncelleme'),
    ozet: body(s.ozet),
    bekleyen: NONE_RE.test(oneLine(bekleyen, 20)) ? '' : bekleyen,
    acik: body(s['acik-isler']),
    son: body(s['son-degisiklikler']),
  };
}

/** Gorev dosyasi: baslik, proje, tarih, durum, istek, sonuc. */
export function parseGorev(text) {
  const s = sections(text);
  const sonuc = body(s.sonuc);
  return {
    title: s._title,
    proje: field(s._head, 'Proje'),
    tarih: field(s._head, 'Tarih'),
    durum: (field(s._head, 'Durum') || 'yeni').toLocaleLowerCase('tr'),
    istek: body(s.istek),
    sonuc: /^\(.*\)$/s.test(sonuc) ? '' : sonuc,
  };
}

export const isDone = (durum) => /tamamland|bitti|tamam\b|yap[ıi]ld/i.test(String(durum || ''));

const istParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));

/** Gorev dosyasinin adi: YYYY-AA-GG-SSDD-<proje>-<kisa-baslik>.md (Turkiye saati). */
export function taskFileName(date, proje, baslik) {
  const p = istParts(date);
  const title = projectSlug(baslik).slice(0, 40).replace(/-+$/, '') || 'gorev';
  return `${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}-${projectSlug(proje)}-${title}.md`;
}

/** Yardimcinin kabul ettigi ad (yol kacisi yok: yalnizca harf, rakam, tire). */
export const TASK_FILE_RE = /^\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9][a-z0-9-]{0,90}\.md$/;

export function taskBody({ baslik, proje, date, istek }) {
  const p = istParts(date);
  const clean = (s, n) => String(s || '').replace(/\r/g, '').trim().slice(0, n);
  return `# ${clean(baslik, 120).replace(/\n/g, ' ')}\nProje: ${projectSlug(proje)}\nTarih: ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}\nDurum: yeni\n\n## İstek\n${clean(istek, 4000)}\n\n## Sonuç\n(Proje işi bitirince buraya yazar ve Durum satırını "tamamlandı" yapar.)\n`;
}

/**
 * Soylenen proje adini bilinen projelerle eslestirir.
 * @returns {{hit:string}|{ambiguous:string[]}|{none:true}}
 */
export function matchProject(known, query) {
  const q = projectSlug(query);
  if (!q) return { none: true };
  if (known.includes(q)) return { hit: q };
  const loose = (s) => s.replace(/-/g, '');
  const exactLoose = known.filter((k) => loose(k) === loose(q));
  if (exactLoose.length === 1) return { hit: exactLoose[0] };
  const part = known.filter((k) => k.includes(q) || (q.includes(k) && k.length >= 3) || q.split('-').filter((w) => w.length >= 3).some((w) => k.split('-').includes(w)));
  if (part.length === 1) return { hit: part[0] };
  if (part.length > 1) return { ambiguous: part };
  return { none: true };
}

/** Drive dizininden proje durumlari (projeler/<ad>/durum.md). */
export const projectStates = (index) => (index || []).filter((f) => f.kind === 'durum');

/** Her konusmada cekirdek baglama giren kisa "projeler ozeti". */
export function projectsBrief(index, tasks = []) {
  const list = projectStates(index).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime))).slice(0, BEYIN.briefProjects);
  if (!list.length) return '';
  const lines = list.map((f) => `- ${f.project} (güncelleme ${f.updated || String(f.modifiedTime || '').slice(0, 10)}): ${oneLine(f.ozet, 220) || 'özet yok'}${f.bekleyen ? ` Adil'den beklenen: ${oneLine(f.bekleyen, 160)}` : ''}`);
  const open = tasks.filter((t) => !isDone(t.durum)).slice(0, 6).map((t) => `- ${t.proje}: ${oneLine(t.baslik, 80)} (${t.state === 'bekliyor' ? 'henüz Drive\'a yazılamadı' : t.durum || 'yeni'})`);
  return `\n\nAdil'in projeleri (Nerv-Beyin, projelerin kendi durum raporları; ayrıntı istenirse [[DRIVE is=oku proje="<ad>"]]):\n${lines.join('\n')}${open.length ? `\nProjelere iletilen açık görevler:\n${open.join('\n')}` : ''}`;
}

// ---- Gorev kuyrugu (sunucu) ---------------------------------------------------

export async function loadTasks(store) {
  return (await store.get('beyin:tasks')) || [];
}

async function saveTasks(store, tasks) {
  await store.set('beyin:tasks', tasks.slice(-BEYIN.maxTasks));
}

/** Nerv-Beyin klasorune yazabilen bagli makine: once etkin makine. */
async function writer(store) {
  const list = (await devices(store)).filter((d) => isOnline(d) && d.bridge?.beyin);
  const act = await store.get('pc:active');
  return list.find((d) => d.id === act) || list[0] || null;
}

/** Bekleyen gorevleri Drive'a yazabilen makineye gonderir. Gonderilen sayisini doner. */
export async function flushTasks(store, now = Date.now()) {
  const tasks = await loadTasks(store);
  // Gonderildi ama sonuc gelmediyse (makine kapandi) 2 dakika sonra yeniden denenir
  const due = tasks.filter((t) => t.state === 'bekliyor' || (t.state === 'gonderildi' && now - (t.sentAt || 0) > 120_000));
  if (!due.length) return 0;
  const dev = await writer(store);
  if (!dev) return 0;
  await queueTo(store, dev.id, due.map((t) => ({ do: 'gorev_yaz', file: t.file, content: t.content })));
  for (const t of due) { t.state = 'gonderildi'; t.sentAt = now; t.pc = dev.name; }
  await saveTasks(store, tasks);
  return due.length;
}

/**
 * Gorev olusturur. Proje adi bilinen projelerden biriyle eslesmezse ya da birden fazlasina uyuyorsa
 * gorev olusturulmaz, soru doner.
 * @returns {Promise<{say:string, task?:object}>}
 */
export async function createTask(store, index, { proje, baslik, istek }, now = new Date()) {
  const known = projectStates(index).map((f) => projectSlug(f.project));
  const text = String(istek || '').trim();
  if (!text) return { say: 'Görevde ne istendiğini anlayamadım, bir daha söyler misin?' };
  let slug;
  if (known.length) {
    const m = matchProject(known, proje);
    if (m.ambiguous) return { say: `Hangi projeye ileteyim: ${m.ambiguous.join(' mi, ')} mi?` };
    if (m.none) return { say: `Hangi projeye ileteyim? Nerv-Beyin'deki projeler: ${known.slice(0, 8).join(', ')}.` };
    slug = m.hit;
  } else {
    slug = projectSlug(proje);
    if (!slug) return { say: 'Hangi projeye ileteyim?' };
  }
  const title = String(baslik || '').trim() || text.split(/\s+/).slice(0, 6).join(' ');
  const file = taskFileName(now, slug, title);
  const tasks = await loadTasks(store);
  if (tasks.some((t) => t.file === file)) return { say: 'Bu görevi az önce ilettim.' };
  const task = { file, proje: slug, baslik: title.slice(0, 120), istek: text.slice(0, 4000), content: taskBody({ baslik: title, proje: slug, date: now, istek: text }), state: 'bekliyor', durum: 'yeni', at: now.getTime() };
  await saveTasks(store, [...tasks, task]);
  const sent = await flushTasks(store, now.getTime());
  const short = oneLine(text, 90);
  return {
    task,
    say: sent
      ? `${slug} projesine iletiyorum: "${short}".`
      : `${slug} projesine görev hazır: "${short}". Bilgisayar yardımcısı Drive klasörüne şu an ulaşamıyor; görev bende bekliyor, yardımcı bağlanınca yazarım.`,
  };
}

/** Yardimcinin yazma sonucu. */
export async function taskResult(store, file, ok, message = '') {
  const tasks = await loadTasks(store);
  const t = tasks.find((x) => x.file === file);
  if (!t) return;
  if (ok || /zaten var/i.test(message)) { t.state = 'yazildi'; t.error = null; delete t.content; }
  else { t.state = 'bekliyor'; t.error = String(message).slice(0, 200); }
  await saveTasks(store, tasks);
}

/**
 * Drive taramasindan sonra: gorev dosyalarinin durumunu kayitlara isler; yeni tamamlananlari
 * duyuru listesine ekler.
 */
export async function trackTasks(store, index) {
  const files = (index || []).filter((f) => f.kind === 'gorev');
  if (!files.length) return [];
  const tasks = await loadTasks(store);
  const done = [];
  for (const f of files) {
    let t = tasks.find((x) => x.file === f.name);
    if (!t) { t = { file: f.name, proje: projectSlug(f.proje || ''), baslik: f.title || f.name, state: 'yazildi', durum: f.durum, at: Date.now(), outside: true, told: isDone(f.durum) }; tasks.push(t); }
    if (t.state !== 'yazildi') { t.state = 'yazildi'; delete t.content; }
    t.durum = f.durum;
    t.sonuc = f.sonuc || '';
    if (isDone(f.durum) && !t.told) { t.told = true; done.push({ file: t.file, proje: t.proje, baslik: t.baslik, sonuc: oneLine(t.sonuc, 300) }); }
  }
  await saveTasks(store, tasks);
  if (done.length) await store.set('beyin:announce', [...((await store.get('beyin:announce')) || []), ...done].slice(-10));
  if (done.length) await notify(store, { kind: 'gorev', title: 'Nerv', body: done.length === 1 ? `${done[0].proje} projesi bir görevi tamamladı.` : `${done.length} proje görevi tamamlandı.`, url: '/', tag: 'gorev' });
  return done;
}

export async function takeTaskAnnouncements(store) {
  const list = (await store.get('beyin:announce')) || [];
  if (list.length) await store.set('beyin:announce', []);
  return list;
}

/** "Projelerde ne var": tum projelerin kisa durumu. */
export function projectsOverview(index) {
  const list = projectStates(index).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
  if (!list.length) return 'Nerv-Beyin\'de henüz proje durum raporu yok.';
  return `${list.length} proje var. ${list.slice(0, 6).map((f) => `${f.project}: ${oneLine(f.ozet, 160).split(/(?<=[.!?])\s/)[0] || 'özet yok'}`).join(' ')}${list.length > 6 ? ` ${list.length - 6} proje daha var, panelde görebilirsin.` : ''}`;
}

/** "X projesinde benden ne bekleniyor" (proje verilmezse hepsi). */
export function expectedSpeech(index, proje) {
  const list = projectStates(index);
  if (!list.length) return 'Nerv-Beyin\'de henüz proje durum raporu yok.';
  if (proje) {
    const m = matchProject(list.map((f) => projectSlug(f.project)), proje);
    if (m.ambiguous) return `Hangi proje: ${m.ambiguous.join(' mi, ')} mi?`;
    if (m.none) return `"${proje}" adında proje bulamadım. Projeler: ${list.map((f) => f.project).slice(0, 8).join(', ')}.`;
    const f = list.find((x) => projectSlug(x.project) === m.hit);
    return f.bekleyen ? `${f.project} projesinde senden beklenen: ${oneLine(f.bekleyen, 600)}` : `${f.project} projesinde şu an senden beklenen bir şey yok.`;
  }
  const waiting = list.filter((f) => f.bekleyen);
  if (!waiting.length) return 'Hiçbir projede şu an senden beklenen bir şey yok.';
  return waiting.slice(0, 5).map((f) => `${f.project}: ${oneLine(f.bekleyen, 200)}`).join(' ');
}
