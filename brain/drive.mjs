// Google Drive'dan proje raporlarini SALT OKUNUR izler.
// Varsayilan klasor "Nerv-Beyin": projeler/<proje>/durum.md (proje durumu), gorevler/*.md (iletilen gorevler).
// Eski duz yapi da okunur: klasordeki dosyalar ve bir alt klasor (alt klasor adi = proje adi).
// Adil'in kendi Google Cloud OAuth istemcisi kullanilir (kapsam: drive.readonly).
// Istemci kimligi, gizli anahtar ve yenileme anahtari yalnizca sunucuda (Durable Object) durur,
// sayfaya hicbir zaman geri gonderilmez. Nerv Drive'a hicbir sey yazmaz, silmez, paylasmaz.

import { parseDurum, parseGorev, trackTasks, projectsOverview, expectedSpeech } from './beyin.mjs';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

export const DRIVE = {
  folderName: 'Nerv-Beyin',
  maxFiles: 60, // klasorde izlenen en fazla dosya
  maxSummaries: 8, // bir taramada Claude ile ozetlenen en fazla degisen dosya
  maxChars: 60_000, // saklanan metin (Durable Object deger siniri icin)
  stateTtlMs: 10 * 60 * 1000, // baglanma linki 10 dakika gecerli
  minGapMs: 2 * 60 * 1000, // "ne degisti" sorusunda bundan yeni tarama varsa tekrar taranmaz
  lockMs: 5 * 60 * 1000,
};

const FOLDER = 'application/vnd.google-apps.folder';
/** 1.0 ve oncesinin varsayilan klasoru: kayitli ad buysa yeni varsayilana gecilir. */
export const OLD_FOLDER = 'Nerv Raporlar';
export const folderOf = (d) => (!d.folderName || d.folderName === OLD_FOLDER ? DRIVE.folderName : d.folderName);
// Google dosyalari disa aktarilarak, digerleri dogrudan indirilerek metne cevrilir
const EXPORTS = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain',
};
const TEXT_RE = /^(text\/|application\/(json|xml|x-yaml|yaml|markdown|csv))/i;

let doFetch = (...a) => fetch(...a);
/** Testlerde sahte Drive kullanmak icin. */
export function setDriveFetch(fn) { doFetch = fn; }

export class DriveError extends Error {}

const ascii = (s) => String(s || '').toLocaleLowerCase('tr')
  .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// ---- Ayarlar ve baglanma ---------------------------------------------------

export async function driveStatus(store) {
  const d = (await store.get('drive')) || {};
  const index = (await store.get('drive:index')) || [];
  return {
    hasClient: !!(d.clientId && d.clientSecret),
    connected: !!d.refreshToken,
    folderName: folderOf(d),
    folderFound: !!d.folderId,
    lastCheck: d.lastCheck || null,
    lastError: d.lastError || null,
    files: index.length,
  };
}

/** Ayarlar ekranindan gelen bilgileri kaydeder; bos birakilan alan eskisini korur. */
export async function saveDrive(store, body) {
  const d = (await store.get('drive')) || {};
  const clean = (v, max) => String(v ?? '').trim().slice(0, max);
  const clientId = clean(body.clientId, 200) || d.clientId || '';
  const clientSecret = clean(body.clientSecret, 200) || d.clientSecret || '';
  const refreshToken = clean(body.refreshToken, 600) || d.refreshToken || '';
  const folderName = clean(body.folderName, 100) || folderOf(d);
  if (clientId && !/\.apps\.googleusercontent\.com$/.test(clientId)) throw new DriveError('İstemci kimliği ".apps.googleusercontent.com" ile bitmeli.');
  const changedClient = clientId !== d.clientId || clientSecret !== d.clientSecret;
  const next = {
    ...d,
    clientId,
    clientSecret,
    // Istemci degistiyse eski yenileme anahtari artik gecmez
    refreshToken: changedClient && !clean(body.refreshToken, 600) ? '' : refreshToken,
    folderName,
    folderId: folderName === d.folderName && !changedClient ? d.folderId : null,
    accessToken: null,
    accessUntil: 0,
    lastError: null,
  };
  await store.set('drive', next);
  return next;
}

export async function authUrl(store, redirectUri, state) {
  const d = (await store.get('drive')) || {};
  if (!d.clientId || !d.clientSecret) throw new DriveError('Önce istemci kimliğini ve gizli anahtarı kaydet.');
  await store.set('drive:state', { state, at: Date.now(), redirectUri });
  const q = new URLSearchParams({
    client_id: d.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline', // yenileme anahtari icin
    prompt: 'consent', // her seferinde yeni yenileme anahtari verilsin
    include_granted_scopes: 'false',
    state,
  });
  return `${AUTH_URL}?${q}`;
}

/** Google'in geri donusu: kodu yenileme anahtarina cevirir. */
export async function finishAuth(store, params) {
  const saved = await store.get('drive:state');
  await store.set('drive:state', null);
  if (params.get('error')) throw new DriveError(params.get('error') === 'access_denied' ? 'İzin verilmedi.' : `Google hata verdi: ${params.get('error')}`);
  if (!saved || !params.get('state') || saved.state !== params.get('state') || Date.now() - saved.at > DRIVE.stateTtlMs) {
    throw new DriveError('Bağlantı linkinin süresi geçmiş ya da geçersiz. Ayarlardan yeniden "Google ile bağlan"a bas.');
  }
  const d = (await store.get('drive')) || {};
  const res = await doFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: params.get('code') || '', client_id: d.clientId, client_secret: d.clientSecret, redirect_uri: saved.redirectUri, grant_type: 'authorization_code' }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new DriveError(`Google anahtar vermedi: ${j.error_description || j.error || res.status}`);
  if (!j.refresh_token) throw new DriveError('Google yenileme anahtarı vermedi. myaccount.google.com/permissions adresinden Nerv erişimini kaldırıp yeniden bağlan.');
  if (j.scope && !String(j.scope).includes(DRIVE_SCOPE)) throw new DriveError('Drive okuma izni verilmedi. Bağlanırken Drive kutusunu işaretle.');
  await store.set('drive', { ...d, refreshToken: j.refresh_token, accessToken: j.access_token || null, accessUntil: j.access_token ? Date.now() + (j.expires_in - 60) * 1000 : 0, connectedAt: Date.now(), lastError: null });
}

export async function disconnectDrive(store) {
  const d = (await store.get('drive')) || {};
  if (d.refreshToken) {
    // Google tarafinda da izni geri al; olmazsa sorun degil
    await doFetch(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: d.refreshToken }) }).catch(() => {});
  }
  await store.set('drive', { folderName: folderOf(d) });
  await store.set('drive:index', []);
}

// ---- Drive istekleri -------------------------------------------------------

async function accessToken(store, d) {
  if (d.accessToken && d.accessUntil > Date.now()) return d.accessToken;
  if (!d.refreshToken) throw new DriveError('Google Drive bağlı değil. Ayarlar ekranından bağlan.');
  const res = await doFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: d.clientId, client_secret: d.clientSecret, refresh_token: d.refreshToken, grant_type: 'refresh_token' }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === 'invalid_grant') {
      await store.set('drive', { ...d, refreshToken: '', accessToken: null, accessUntil: 0 });
      throw new DriveError('Google bağlantısının süresi dolmuş ya da izin geri alınmış. Ayarlardan yeniden bağlan. Her hafta oluyorsa Google Cloud\'da uygulamayı "Testing"den "In production"a al.');
    }
    if (j.error === 'invalid_client' || j.error === 'unauthorized_client') throw new DriveError('Google istemci kimliği ya da gizli anahtar yanlış.');
    throw new DriveError(`Google anahtar yenilemedi: ${j.error || res.status}`);
  }
  d.accessToken = j.access_token;
  d.accessUntil = Date.now() + ((j.expires_in || 3600) - 60) * 1000;
  await store.set('drive', d);
  return d.accessToken;
}

async function driveGet(token, path, params = {}, as = 'json') {
  const res = await doFetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new DriveError('Google erişimi reddetti, yeniden bağlanman gerekebilir.');
  if (res.status === 403) {
    const j = await res.json().catch(() => ({}));
    const reason = j.error?.errors?.[0]?.reason || j.error?.status || '';
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason) || /has not been used|is disabled/i.test(j.error?.message || '')) throw new DriveError('Google Cloud projesinde "Google Drive API" etkin değil. Rehberdeki 2. adımı yap.');
    throw new DriveError(`Drive izin vermedi (${reason || 403}).`);
  }
  if (!res.ok) throw new DriveError(`Drive hata verdi (${res.status}).`);
  return as === 'json' ? res.json() : res.text();
}

const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const FIELDS = 'nextPageToken,files(id,name,mimeType,modifiedTime,version,size,webViewLink)';

async function listChildren(token, folderId) {
  const files = [];
  let pageToken;
  do {
    const r = await driveGet(token, '/files', {
      q: `${quote(folderId)} in parents and trashed = false`,
      fields: FIELDS,
      pageSize: '100',
      orderBy: 'modifiedTime desc',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      ...(pageToken ? { pageToken } : {}),
    });
    files.push(...(r.files || []));
    pageToken = r.nextPageToken;
  } while (pageToken && files.length < 300);
  return files;
}

async function findFolder(token, name) {
  const r = await driveGet(token, '/files', {
    q: `mimeType = '${FOLDER}' and name = ${quote(name)} and trashed = false`,
    fields: 'files(id,name)',
    pageSize: '5',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  return r.files?.[0]?.id || null;
}

async function readText(token, f) {
  if (EXPORTS[f.mimeType]) return driveGet(token, `/files/${encodeURIComponent(f.id)}/export`, { mimeType: EXPORTS[f.mimeType] }, 'text');
  if (TEXT_RE.test(f.mimeType) || /\.(md|txt|csv|json)$/i.test(f.name)) {
    if (Number(f.size) > 2_000_000) return null;
    return driveGet(token, `/files/${encodeURIComponent(f.id)}`, { alt: 'media', supportsAllDrives: 'true' }, 'text');
  }
  return null; // PDF, Word vb. simdilik okunmuyor
}

// ---- Fark ------------------------------------------------------------------

/** Iki metnin satir farki: eklenen ve cikan satirlar (bos satirlar ve bosluk farki sayilmaz). */
export function lineDiff(oldText, newText) {
  const lines = (t) => String(t || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const left = new Map();
  for (const l of lines(oldText)) left.set(l, (left.get(l) || 0) + 1);
  const added = [];
  for (const l of lines(newText)) {
    const c = left.get(l) || 0;
    if (c > 0) left.set(l, c - 1);
    else added.push(l);
  }
  const removed = [];
  for (const [l, c] of left) for (let i = 0; i < c; i++) removed.push(l);
  return { added, removed };
}

/** Durum ve gorev dosyalarinin alanlari dizinde de tutulur (her konusmada okunur). */
function parsed(kind, text) {
  if (kind === 'durum') { const d = parseDurum(text); return { meta: { updated: d.updated.slice(0, 40), ozet: d.ozet.slice(0, 1200), bekleyen: d.bekleyen.slice(0, 800) } }; }
  if (kind === 'gorev') { const g = parseGorev(text); return { meta: { title: g.title.slice(0, 160), proje: g.proje.slice(0, 60), durum: g.durum.slice(0, 40), sonuc: g.sonuc.slice(0, 1500) } }; }
  return { meta: null };
}

const projectOf = (name) => String(name).replace(/\.[a-z0-9]{1,5}$/i, '').trim();

function summaryPrompt(f, diff, isNew) {
  if (isNew) return `Adil'in "${f.project}" projesine ait "${f.name}" raporu Drive'a eklendi. İçeriğini sesli okunacak düz Türkçe ile en fazla üç cümlede özetle. Liste, başlık, yıldız kullanma.\n\nRAPOR:\n${f.text.slice(0, 12000)}`;
  const cut = (arr, n) => arr.join('\n').slice(0, n);
  return `Adil'in "${f.project}" projesine ait "${f.name}" raporu değişti. Aşağıda eklenen ve çıkan satırlar var. Neyin değiştiğini sesli okunacak düz Türkçe ile en fazla üç cümlede söyle. Liste, başlık, yıldız kullanma; satır sayısı sayma, anlamı söyle.\n\nEKLENEN SATIRLAR:\n${cut(diff.added, 8000) || '(yok)'}\n\nÇIKAN SATIRLAR:\n${cut(diff.removed, 4000) || '(yok)'}`;
}

function plainSummary(f, diff, isNew) {
  if (isNew) return `${f.name} raporu eklendi.`;
  return `${f.name} raporunda ${diff.added.length} satır eklendi, ${diff.removed.length} satır çıktı.`;
}

// ---- Tarama ----------------------------------------------------------------

/**
 * Klasoru tarar, degisen dosyalari indirir, eskisiyle karsilastirir ve kisa ozet yazar.
 * @param {(prompt:string)=>Promise<string>} summarize Claude (ya da yedek model) ile ozet
 * @returns {Promise<{changed:object[], skipped:string[]}>}
 */
export async function syncDrive(store, summarize, { force = false } = {}) {
  const d = (await store.get('drive')) || {};
  if (!d.refreshToken) throw new DriveError('Google Drive bağlı değil. Ayarlar ekranından bağlan.');
  if (!force && d.lastCheck && Date.now() - d.lastCheck < DRIVE.minGapMs) return { changed: [], skipped: [], fresh: true };
  const lock = await store.get('drive:lock');
  if (lock && Date.now() - lock < DRIVE.lockMs) return { changed: [], skipped: [], busy: true };
  await store.set('drive:lock', Date.now());
  try {
    const token = await accessToken(store, d);
    const folderName = folderOf(d);
    // Eski varsayilandan yeniye gecildiyse eski klasorun kimligi kullanilmaz
    let folderId = d.folderName === folderName ? d.folderId : null;
    if (!folderId) {
      folderId = await findFolder(token, folderName);
      if (!folderId) throw new DriveError(`Drive'da "${folderName}" adında klasör bulamadım.`);
    }
    // Nerv-Beyin: projeler/<proje>/*, gorevler/*. Diger alt klasorler: alt klasor adi = proje adi.
    const top = await listChildren(token, folderId);
    const files = [];
    for (const f of top) {
      if (f.mimeType === FOLDER && f.name === 'projeler') {
        for (const pf of await listChildren(token, f.id)) {
          if (pf.mimeType !== FOLDER) continue;
          for (const c of await listChildren(token, pf.id)) if (c.mimeType !== FOLDER) files.push({ ...c, project: pf.name, kind: /^durum(\.md|\.txt)?$/i.test(c.name) ? 'durum' : 'rapor' });
        }
      } else if (f.mimeType === FOLDER && f.name === 'gorevler') {
        for (const c of await listChildren(token, f.id)) if (c.mimeType !== FOLDER && /\.(md|txt)$/i.test(c.name)) files.push({ ...c, project: 'görevler', kind: 'gorev' });
      } else if (f.mimeType === FOLDER) {
        for (const c of await listChildren(token, f.id)) if (c.mimeType !== FOLDER) files.push({ ...c, project: f.name, kind: 'rapor' });
      } else if (!/^beni-oku\.md$/i.test(f.name)) {
        files.push({ ...f, project: projectOf(f.name), kind: 'rapor' });
      }
    }
    // Durum raporlari ve gorevler once: dosya siniri asilirsa eski raporlar dissa kalir
    const order = { durum: 0, gorev: 1, rapor: 2 };
    files.sort((a, b) => order[a.kind] - order[b.kind]);
    const tracked = files.slice(0, DRIVE.maxFiles);
    const changed = [];
    const skipped = [];
    for (const f of tracked) {
      const prev = await store.get(`drive:file:${f.id}`);
      if (prev && prev.version === f.version && prev.modifiedTime === f.modifiedTime) continue;
      const raw = await readText(token, f).catch((e) => { if (e instanceof DriveError) throw e; return null; });
      if (raw === null) {
        skipped.push(f.name);
        await store.set(`drive:file:${f.id}`, { id: f.id, name: f.name, project: f.project, kind: f.kind, mimeType: f.mimeType, modifiedTime: f.modifiedTime, version: f.version, link: f.webViewLink || null, text: '', unsupported: true, summary: `${f.name} okunamayan bir dosya türü (Google Dokümanlar, E-Tablolar ya da düz metin/Markdown olmalı).`, changedAt: Date.now() });
        continue;
      }
      const text = String(raw).replace(/\r\n/g, '\n').slice(0, DRIVE.maxChars);
      const isNew = !prev || prev.unsupported;
      const diff = isNew ? { added: [], removed: [] } : lineDiff(prev.text, text);
      if (!isNew && !diff.added.length && !diff.removed.length) {
        // Yalnizca bicim ya da bosluk degismis: ozet ayni kalir
        await store.set(`drive:file:${f.id}`, { ...prev, name: f.name, kind: f.kind, ...parsed(f.kind, text), modifiedTime: f.modifiedTime, version: f.version });
        continue;
      }
      const entry = { id: f.id, name: f.name, project: f.project, kind: f.kind, ...parsed(f.kind, text), mimeType: f.mimeType, modifiedTime: f.modifiedTime, version: f.version, link: f.webViewLink || null, text, diff: { added: diff.added.slice(0, 200), removed: diff.removed.slice(0, 200) }, isNew, changedAt: Date.now() };
      changed.push({ entry, diff });
    }
    // Ozetler ayni anda istenir ki sesli cevap beklemesin; fazlasi basit ozetle kalir
    await Promise.all(changed.map(async ({ entry, diff }, i) => {
      const summary = i < DRIVE.maxSummaries ? await summarize(summaryPrompt(entry, diff, entry.isNew)).catch(() => '') : '';
      entry.summary = String(summary || '').trim() || plainSummary(entry, diff, entry.isNew);
      await store.set(`drive:file:${entry.id}`, entry);
    }));
    const index = await Promise.all(tracked.map(async (f) => {
      const e = await store.get(`drive:file:${f.id}`);
      return e && { id: e.id, name: e.name, project: e.project, kind: e.kind || 'rapor', modifiedTime: e.modifiedTime, changedAt: e.changedAt, summary: e.summary, unsupported: !!e.unsupported, ...(e.meta || {}) };
    }));
    await store.set('drive:index', index.filter(Boolean));
    await trackTasks(store, index.filter(Boolean));
    await store.set('drive', { ...(await store.get('drive')), folderId, lastCheck: Date.now(), lastError: null });
    return { changed: changed.map((c) => c.entry), skipped };
  } catch (e) {
    const cur = (await store.get('drive')) || {};
    await store.set('drive', { ...cur, lastCheck: cur.lastCheck || null, lastError: String(e.message).slice(0, 300), ...(String(e.message).includes('klasör bulamadım') ? { folderId: null } : {}) });
    throw e;
  } finally {
    await store.set('drive:lock', null);
  }
}

// ---- Sesli cevaplar --------------------------------------------------------

const when = (ms) => new Date(ms).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/** "Projelerde ne degisti?": Adil'e en son soylenenden beri degisenler. */
export async function changesSpeech(store, summarize) {
  let note = '';
  try {
    await syncDrive(store, summarize);
  } catch (e) {
    if (!(e instanceof DriveError)) throw e;
    note = `Drive'a bakamadım: ${e.message}`;
    if (!((await store.get('drive:index')) || []).length) return { text: note };
  }
  const told = (await store.get('drive:told')) || 0;
  const index = (await store.get('drive:index')) || [];
  const fresh = index.filter((f) => f.changedAt > told && !f.unsupported && f.kind !== 'gorev').sort((a, b) => b.changedAt - a.changedAt);
  await store.set('drive:told', Date.now());
  if (!fresh.length) return { text: [note, told ? 'Son sorduğundan beri projelerde değişiklik yok.' : 'Projelerde değişiklik yok.'].filter(Boolean).join(' ') };
  const parts = fresh.slice(0, 5).map((f) => `${f.project}: ${f.summary}`);
  const more = fresh.length > 5 ? ` ${fresh.length - 5} rapor daha değişti, panelde görebilirsin.` : '';
  return { text: [note, `${fresh.length} raporda değişiklik var.`, ...parts].filter(Boolean).join(' ') + more };
}

/** Soylenen proje adina en uygun, en son degisen raporu bulur. */
export function matchReport(index, query) {
  const q = ascii(query);
  if (!q) return null;
  const score = (f) => {
    const p = ascii(f.project);
    const n = ascii(f.name);
    if (p === q || n === q) return 3;
    if (p.includes(q) || n.includes(q)) return 2;
    if (q.includes(p) && p.length >= 3) return 1;
    const words = q.split(' ').filter((w) => w.length >= 3);
    return words.length && words.every((w) => `${p} ${n}`.includes(w)) ? 1 : 0;
  };
  return index
    .filter((f) => !f.unsupported && f.kind !== 'gorev')
    .map((f) => ({ f, s: score(f) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (a.f.kind === 'durum' ? 0 : 1) - (b.f.kind === 'durum' ? 0 : 1) || String(b.f.modifiedTime).localeCompare(String(a.f.modifiedTime)))[0]?.f || null;
}

/** Markdown isaretlerini sesli okumaya uygun hale getirir. */
export function speakable(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^[\s>#*\-+|]+/gm, '')
    .replace(/[*_`#|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function readSpeech(store, summarize, project) {
  await syncDrive(store, summarize).catch((e) => { if (!(e instanceof DriveError)) throw e; });
  const index = (await store.get('drive:index')) || [];
  if (!index.length) return { text: 'Drive raporlarına henüz ulaşamadım. Ayarlardan Google Drive bağlantısına bak.' };
  const hit = matchReport(index, project);
  if (!hit) return { text: `"${project}" adında bir rapor bulamadım. Klasörde şunlar var: ${[...new Set(index.map((f) => f.project))].slice(0, 8).join(', ')}.` };
  const f = await store.get(`drive:file:${hit.id}`);
  const body = speakable(f.text);
  const cut = body.length > 1500 ? `${body.slice(0, 1500).replace(/\s\S*$/, '')}. Devamı ekranda.` : body;
  return { text: `${f.project} projesinin son raporu, ${when(new Date(f.modifiedTime).getTime())}. ${cut}`, id: f.id };
}

// ---- Nerv-Beyin: projeler ----------------------------------------------------

async function syncQuiet(store, summarize) {
  try { await syncDrive(store, summarize); return ''; } catch (e) {
    if (!(e instanceof DriveError)) throw e;
    return `Drive'a bakamadım: ${e.message}`;
  }
}

/** "Nerv, projelerde ne var": tum projelerin kisa durumu. */
export async function projectsSpeech(store, summarize) {
  const note = await syncQuiet(store, summarize);
  const index = (await store.get('drive:index')) || [];
  if (note && !index.length) return { text: note };
  return { text: [note, projectsOverview(index)].filter(Boolean).join(' ') };
}

/** "X projesinde benden ne bekleniyor" (proje bos ise tum projeler). */
export async function expectedFor(store, summarize, project) {
  const note = await syncQuiet(store, summarize);
  const index = (await store.get('drive:index')) || [];
  if (note && !index.length) return { text: note };
  return { text: [note, expectedSpeech(index, project)].filter(Boolean).join(' ') };
}

/** Duyuru yoklamasi: Drive bagliysa ve son tarama eskiyse yeniden tarar (degisiklikler izlenir). */
export async function syncIfStale(store, summarize, maxAgeMs) {
  const d = (await store.get('drive')) || {};
  if (!d.refreshToken || (d.lastCheck && Date.now() - d.lastCheck < maxAgeMs)) return false;
  await syncDrive(store, summarize).catch((e) => { if (!(e instanceof DriveError)) throw e; });
  return true;
}
