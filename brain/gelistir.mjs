// Nerv'i konusarak gelistirme: sunucu tarafi.
//   "Nerv, kendini gelistir: ..."  -> etkin makinede, Nerv reposunun ayri dalinda Claude Code isi
//   "Nerv, yayinla"                -> on kosullar (bu commit icin testler ve build gecti mi) -> onay karti -> deploy + push
//   "Nerv, geri al"                -> onay -> onceki surume wrangler rollback + git revert
//   "Nerv, degisikligi iptal et"   -> yayinlanmamis degisiklik dali birakilir (silinmez)
// Guvenlik dosyalarina dokunan degisikligin yayini YALNIZCA ekrandaki dugmeyle onaylanir (ses/yazi kabul edilmez).
import { randomBytes } from 'node:crypto';
import { devices, isOnline, queueTo } from './devices.mjs';
import { notify } from './push.mjs';

export const DEV = {
  approvalTtlMs: 15 * 60 * 1000,
  logChars: 6000,
  history: 10,
};

/** Degisirse yayini yalnizca ekran dugmesiyle onaylanabilen dosyalar (izin, guven, kimlik, guncelleme, yayin). */
export const SECURITY_PATTERNS = [
  /^desktop\/(izin|izin-mcp|kopru|nerv-pc|guncelle|gelistir)\.mjs$/,
  /^desktop\/.*\.(bat|cmd|ps1)$/,
  /^brain\/(devices|bridge|gelistir|prefs)\.mjs$/,
  /^scripts\//,
  /^cloudflare\//,
  /^(package|package-lock)\.json$/,
  /^wrangler\.(jsonc?|toml)$/,
  /^\.github\//,
  /(^|\/)\.(env|dev\.vars)/,
];
/** core.mjs icinde kimlik dogrulama / cihaz anahtari / gelistirme yolunu degistiren satirlar. */
const CORE_AUTH_RE = /checkPassword|passHash|pbkdf2|lockedError|authorization|x-nerv-device|deviceFromRequest|timingSafeEqual|\/api\/pc\/|\/api\/dev|gelistir|setWorkMode|setTrust|answerApproval|decideApproval/;

/** Degisen dosyalardan guvenlik dosyalarini secer. diff: birlesik git farki (core.mjs icin satir kontrolu). */
export function securityChanges(files = [], diff = '') {
  const out = files.filter((f) => SECURITY_PATTERNS.some((re) => re.test(f)));
  if (files.includes('brain/core.mjs') && !out.includes('brain/core.mjs')) {
    const part = String(diff).split(/^diff --git /m).find((p) => p.startsWith('a/brain/core.mjs ')) || '';
    const changed = part.split('\n').filter((l) => /^[+-](?![+-])/.test(l));
    if (changed.some((l) => CORE_AUTH_RE.test(l)) || (!part && diff.length >= 150_000)) out.push('brain/core.mjs');
  }
  return out;
}

// ---- Sesli komutlar ------------------------------------------------------------

const N = String.raw`^\W*(?:hey\s+)?(?:n[eö]r[vf]\w*\W+)?`;
// Yalnizca emir kipi: "kendini gelistir: ..." ("kendini gelistirmek istiyorum" tetiklemez)
const DEVELOP_RE = new RegExp(String.raw`(?:^|[^\p{L}])kendini\s+(?:geli[şs]tir|d[üu]zelt)(?![\p{L}])\W*(.*)$`, 'isu');
const PUBLISH_RE = new RegExp(`${N}(?:de[ğg]i[şs]ikli[ğg]i\\s+)?yay[ıi]nla\\W*$`, 'iu');
const ROLLBACK_RE = new RegExp(`${N}(?:son\\s+)?(?:yay[ıi]n[ıi]\\s+|g[üu]ncellemeyi\\s+|de[ğg]i[şs]ikli[ğg]i\\s+)?geri\\s+al\\W*$`, 'iu');
const CANCEL_RE = new RegExp(`${N}(?:bu\\s+)?(?:de[ğg]i[şs]ikli[ğg]i|geli[şs]tirmeyi)\\s+(?:iptal\\s+et|b[ıi]rak|vazge[çc])\\W*$`, 'iu');
const YES_RE = new RegExp(`${N}(?:evet|onayl[ıi]yorum|onayla|tamam\\s+yay[ıi]nla|yay[ıi]nla|evet\\s+yay[ıi]nla|evet\\s+geri\\s+al)\\W*$`, 'iu');
const NO_RE = new RegExp(`${N}(?:hay[ıi]r|reddet|vazge[çc]tim|yay[ıi]nlama|iptal)\\W*$`, 'iu');

/** @returns {{op:'develop', prompt:string}|{op:'publish'}|{op:'rollback'}|{op:'cancel'}|null} */
export function devIntent(text) {
  const t = String(text || '').trim();
  const d = DEVELOP_RE.exec(t);
  if (d) return { op: 'develop', prompt: d[1].trim() };
  if (CANCEL_RE.test(t)) return { op: 'cancel' };
  if (PUBLISH_RE.test(t)) return { op: 'publish' };
  if (ROLLBACK_RE.test(t)) return { op: 'rollback' };
  return null;
}

// ---- Durum ----------------------------------------------------------------------

export async function getDev(store) {
  return (await store.get('dev')) || null;
}
async function setDev(store, dev) {
  await store.set('dev', dev);
}
async function announce(store, text) {
  await store.set('dev:announce', [...((await store.get('dev:announce')) || []), text].slice(-5));
  await notify(store, { kind: 'is', title: 'Nerv geliştirme', body: 'Geliştirme işinde yeni durum var. Bakar mısın?', url: '/', tag: 'gelistirme' });
}
export async function takeDevAnnouncements(store) {
  const list = (await store.get('dev:announce')) || [];
  if (list.length) await store.set('dev:announce', []);
  return list;
}

/** Gelistirme yapabilen makine: etkin makine; bagli, repo kurulu, sunucuda is modu acik. */
async function devDevice(store) {
  const list = await devices(store);
  const act = await store.get('pc:active');
  const dev = list.find((d) => d.id === act) || list[0];
  if (!dev) return { error: 'Bilgisayar yardımcısı eşleşmemiş.' };
  if (!isOnline(dev)) return { error: `${dev.name} şu an bağlı değil.` };
  if (!dev.bridge?.dev) return { error: `${dev.name} makinesinde Nerv reposu kurulu değil (gelistirme-kur.bat).` };
  if (!dev.workMode) return { error: `${dev.name} için Ayarlar'da iş modu kapalı; geliştirme iş modu ister.` };
  return { dev };
}

const OPEN = new Set(['calisiyor', 'hazir', 'basarisiz', 'onay-bekliyor', 'yayinlaniyor']);
const short = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n).replace(/\s\S*$/, '')}…` : t; };

/** "Kendini gelistir": yeni is ya da yayinlanmamis degisikligin ustune devam. */
export async function startDev(store, prompt, now = Date.now()) {
  const p = String(prompt || '').trim();
  if (p.length < 4) return 'Neyi geliştireyim? "Nerv, kendini geliştir:" dedikten sonra isteğini söyle.';
  const cur = await getDev(store);
  if (cur && ['calisiyor', 'yayinlaniyor', 'geri-aliniyor'].includes(cur.status)) return 'Şu an bir geliştirme işi sürüyor; bitince söylerim.';
  if (cur?.status === 'onay-bekliyor') return 'Yayın onayı bekleyen bir değişiklik var. Önce onayla ya da "değişikliği iptal et" de.';
  const { dev, error } = await devDevice(store);
  if (error) return error;
  const job = `g${now.toString(36)}${randomBytes(2).toString('hex')}`;
  // Yayinlanmamis degisiklik varsa ayni dalda devam edilir
  const cont = cur && ['hazir', 'basarisiz'].includes(cur.status) && cur.branch;
  const branch = cont ? cur.branch : `nerv/gelistir-${job.slice(1)}`.slice(0, 38);
  await queueTo(store, dev.id, [{ do: 'gelistir', job, prompt: p.slice(0, 8000), branch }]);
  await setDev(store, { job, status: 'calisiyor', phase: 'kuyrukta', pc: dev.name, pcId: dev.id, branch, base: cont ? cur.base : null, prompts: [...(cont ? cur.prompts || [] : []), p.slice(0, 500)].slice(-10), log: '', startedAt: now, published: cur?.published || null, history: cur?.history || [] });
  return `${cont ? 'Bekleyen değişikliğin üstüne çalışıyorum' : 'Geliştirmeye başladım'}: "${short(p, 80)}". Bitince testlerle birlikte söylerim; ilerleme Geliştirme panelinde.`;
}

/** Yardimcidan gelen ilerleme ve sonuclar. Donus: {cancel} (Adil iptal ettiyse Claude durdurulur). */
export async function devPart(store, body, pcId, now = Date.now()) {
  const dev = await getDev(store);
  if (!dev || String(body.job || '') !== dev.job || pcId !== dev.pcId) return { ok: false };
  if (!body.done) {
    if (body.phase) dev.phase = String(body.phase).slice(0, 20);
    if (body.text) dev.log = `${dev.log || ''}${String(body.text)}`.slice(-DEV.logChars);
    await setDev(store, dev);
    return { ok: true, cancel: !!dev.cancelRequested };
  }
  const phase = String(body.phase || 'gelistir');
  if (phase === 'gelistir' || phase === 'claude' || !body.phase) {
    dev.phase = 'bitti';
    if (body.cancelled) {
      dev.status = 'iptal';
      await announce(store, 'Geliştirme iptal edildi; yarım değişiklik ayrı dalda duruyor.');
    } else if (!body.commit) {
      dev.status = 'basarisiz';
      dev.error = String(body.error || 'Bilinmeyen hata').slice(0, 300);
      await announce(store, `Geliştirme olmadı: ${short(dev.error, 160)}`);
    } else {
      const files = (Array.isArray(body.files) ? body.files : []).map((f) => String(f).slice(0, 200)).slice(0, 300);
      const diff = String(body.diff || '').slice(0, 150_000);
      Object.assign(dev, {
        branch: String(body.branch || dev.branch),
        base: String(body.base || dev.base || ''),
        commit: String(body.commit),
        files,
        security: securityChanges(files, diff),
        stat: String(body.stat || '').slice(-3000),
        summary: String(body.summary || '').slice(-1500),
        tests: { ok: !!body.tests?.ok, tail: String(body.tests?.tail || '').slice(-3000) },
        build: { ok: !!body.build?.ok, tail: String(body.build?.tail || '').slice(-2000) },
        testedCommit: String(body.commit),
        claudeOk: !!body.ok,
        error: body.ok ? null : String(body.error || '').slice(0, 300),
        doneAt: now,
      });
      await store.set('dev:diff', diff);
      const changed = files.length > 0;
      dev.status = changed ? 'hazir' : 'degisiklik-yok';
      const verdict = !changed ? 'Değişiklik çıkmadı.'
        : dev.tests.ok && dev.build.ok ? `Testler geçti, build tamam. ${files.length} dosya değişti${dev.security.length ? `, ${dev.security.length} tanesi güvenlik dosyası` : ''}. Yayınlamak için "Nerv, yayınla" de.`
          : `${dev.tests.ok ? '' : 'Testler geçmedi. '}${dev.build.ok ? '' : 'Build olmadı. '}Yayınlanamaz; düzeltmesi için yeniden "kendini geliştir" diyebilirsin.`;
      await announce(store, `Geliştirme bitti. ${short(dev.summary, 220)} ${verdict}`.replace(/\s+/g, ' ').trim());
    }
  } else if (phase === 'yayin') {
    if (body.ok) {
      dev.status = 'yayinlandi';
      dev.published = { at: now, commit: dev.commit, branch: dev.branch, base: dev.base, prevVersion: String(body.prevVersion || ''), newVersion: String(body.newVersion || ''), baseBefore: String(body.baseBefore || ''), pushed: !!body.pushed };
      dev.history = [...(dev.history || []), { at: now, kind: 'yayin', commit: dev.commit, prevVersion: dev.published.prevVersion, newVersion: dev.published.newVersion, prompts: dev.prompts }].slice(-DEV.history);
      await announce(store, `Yayınlandı.${body.pushed ? ' GitHub\'a da gönderildi.' : ` Ama GitHub'a gönderilemedi: ${short(body.pushError, 120)}`} Sorun olursa "Nerv, geri al" de.`);
    } else {
      dev.status = 'hazir';
      dev.error = String(body.error || '').slice(0, 300);
      await announce(store, `Yayınlanamadı: ${short(dev.error, 200)}`);
    }
  } else if (phase === 'geri') {
    if (body.ok) {
      dev.status = 'geri-alindi';
      dev.history = [...(dev.history || []), { at: now, kind: 'geri', to: String(body.prevVersion || '') }].slice(-DEV.history);
      dev.published = null;
      await announce(store, `Önceki sürüme döndüm.${body.reverted ? ` Git'te geri alma commit'i${body.pushed ? ' gönderildi' : ' yapıldı ama gönderilemedi'}.` : ' Git\'te geri alma yapılamadı, elle bakmak gerekiyor.'}`);
    } else {
      dev.status = 'yayinlandi';
      dev.error = String(body.error || '').slice(0, 300);
      await announce(store, `Geri alınamadı: ${short(dev.error, 200)}`);
    }
  } else if (phase === 'iptal') {
    dev.status = 'iptal';
  }
  dev.approval = null;
  await setDev(store, dev);
  return { ok: true };
}

/** "Yayinla": on kosullar sunucuda; gecerse onay karti. */
export async function requestPublish(store, now = Date.now()) {
  const dev = await getDev(store);
  if (!dev || !OPEN.has(dev.status) || !dev.commit) return 'Yayınlanacak yeni bir değişiklik yok.';
  if (dev.status === 'calisiyor') return 'Geliştirme işi hâlâ sürüyor.';
  if (dev.status === 'onay-bekliyor') return dev.approval?.screenOnly ? 'Yayın onayı ekranda bekliyor; güvenlik dosyaları değiştiği için yalnızca ekrandaki düğmeyle onaylanır.' : 'Yayın onayı bekliyor: "evet" de ya da ekrandan onayla.';
  if (!(dev.tests?.ok && dev.build?.ok && dev.testedCommit === dev.commit)) return 'Bu değişiklik yayınlanamaz: bu commit için testler ve build geçmedi.';
  const { error } = await devDevice(store);
  if (error) return error;
  const screenOnly = (dev.security || []).length > 0;
  dev.approval = { id: randomBytes(6).toString('hex'), kind: 'yayin', screenOnly, at: now };
  dev.status = 'onay-bekliyor';
  await setDev(store, dev);
  await notify(store, { kind: 'yayin', title: 'Nerv', body: screenOnly ? 'Yeni sürüm hazır; güvenlik dosyaları değişti. Bakar mısın?' : 'Yeni sürümü yayınlayayım mı?', url: `/?onay=${dev.approval.id}`, tag: 'gelistirme' });
  return screenOnly
    ? 'Güvenlik dosyaları değişti. Yayını yalnızca ekrandaki Geliştirme kartından onaylayabilirsin.'
    : `Yayına hazır: ${dev.files.length} dosya. Onaylıyor musun? "Evet" de ya da ekrandan onayla.`;
}

/** "Geri al": son yayin varsa onay karti (sesle de onaylanabilir). */
export async function requestRollback(store, now = Date.now()) {
  const dev = await getDev(store);
  const pub = dev?.published;
  if (!pub?.prevVersion) return 'Geri alınacak bir Nerv yayını yok.';
  if (['calisiyor', 'yayinlaniyor', 'geri-aliniyor'].includes(dev.status)) return 'Şu an bir iş sürüyor; bitince tekrar söyle.';
  if (dev.status === 'onay-bekliyor') return 'Önce bekleyen yayın onayını cevapla.';
  dev.approval = { id: randomBytes(6).toString('hex'), kind: 'geri', screenOnly: false, at: now };
  await setDev(store, dev);
  await notify(store, { kind: 'yayin', title: 'Nerv', body: 'Önceki sürüme döneyim mi?', url: `/?onay=${dev.approval.id}`, tag: 'gelistirme' });
  return 'Son yayını geri alıp önceki sürüme döneyim mi? "Evet" de ya da ekrandan onayla.';
}

/**
 * Onay karari. via: 'ekran' (dugme) | 'ses' | 'yazi'. Guvenlik dosyasi degistiyse yalnizca 'ekran' kabul edilir.
 * @returns {Promise<string>} soylenecek cevap
 */
export async function decideDev(store, { id, ok, via }, now = Date.now()) {
  const dev = await getDev(store);
  const a = dev?.approval;
  if (!a || (id && id !== a.id)) return 'Bekleyen bir geliştirme onayı yok.';
  if (now - a.at > DEV.approvalTtlMs) {
    dev.approval = null;
    if (dev.status === 'onay-bekliyor') dev.status = 'hazir';
    await setDev(store, dev);
    return 'Onayın süresi doldu; yeniden "yayınla" de.';
  }
  if (ok && a.screenOnly && via !== 'ekran') return 'Güvenlik dosyaları değişti; bu yayın sesle onaylanmaz. Ekrandaki Geliştirme kartındaki düğmeyle onayla.';
  if (!ok) {
    dev.approval = null;
    if (dev.status === 'onay-bekliyor') dev.status = 'hazir';
    await setDev(store, dev);
    return a.kind === 'yayin' ? 'Yayınlamadım. Değişiklik ayrı dalda bekliyor.' : 'Geri almadım.';
  }
  const { dev: pc, error } = await devDevice(store);
  if (error) return error;
  if (a.kind === 'yayin') {
    if (!(dev.tests?.ok && dev.build?.ok && dev.testedCommit === dev.commit)) return 'Bu commit için testler ve build geçmedi; yayınlanmaz.';
    await queueTo(store, pc.id, [{ do: 'yayinla', job: dev.job, commit: dev.commit, branch: dev.branch, base: dev.base }]);
    dev.status = 'yayinlaniyor';
  } else {
    const p = dev.published;
    await queueTo(store, pc.id, [{ do: 'geri_al', job: dev.job, prevVersion: p.prevVersion, baseBefore: p.baseBefore, commit: p.commit, base: p.base }]);
    dev.status = 'geri-aliniyor';
  }
  dev.approval = null;
  dev.decidedVia = via;
  await setDev(store, dev);
  return a.kind === 'yayin' ? 'Onaylandı, yayınlıyorum.' : 'Onaylandı, önceki sürüme dönüyorum.';
}

/** "Degisikligi iptal et": yayinlanmamis degisiklik birakilir (dal silinmez). */
export async function cancelDev(store) {
  const dev = await getDev(store);
  if (!dev || !['calisiyor', 'hazir', 'basarisiz', 'onay-bekliyor', 'degisiklik-yok'].includes(dev.status)) return 'İptal edilecek bir değişiklik yok.';
  const pc = (await devices(store)).find((d) => d.id === dev.pcId);
  if (pc) await queueTo(store, pc.id, [{ do: 'gelistir_iptal', job: dev.job, branch: dev.branch, base: dev.base }]);
  if (dev.status === 'calisiyor') { dev.cancelRequested = true; } else dev.status = 'iptal';
  dev.approval = null;
  await setDev(store, dev);
  return dev.status === 'calisiyor' ? 'Geliştirmeyi durduruyorum; yarım kalan değişiklik ayrı dalda kalır.' : 'Değişikliği bıraktım; dal silinmedi, ana dala dönüldü.';
}

/** Konusmada gelistirme komutlari ve bekleyen onaya kisa evet/hayir. null: bu bir gelistirme komutu degil. */
export async function devTurn(store, text, { via = 'yazi' } = {}) {
  const dev = await getDev(store);
  if (dev?.approval && String(text).trim().split(/\s+/).length <= 5) {
    if (YES_RE.test(text)) return decideDev(store, { id: dev.approval.id, ok: true, via });
    if (NO_RE.test(text)) return decideDev(store, { id: dev.approval.id, ok: false, via });
  }
  const i = devIntent(text);
  if (!i) return null;
  if (i.op === 'develop') return startDev(store, i.prompt);
  if (i.op === 'publish') return requestPublish(store);
  if (i.op === 'rollback') return requestRollback(store);
  return cancelDev(store);
}

/** Panel icin durum (fark ayri istenir). */
export async function devStatus(store) {
  const dev = await getDev(store);
  if (!dev) return { dev: null };
  const { log, ...rest } = dev;
  return { dev: { ...rest, log: String(log || '').slice(-2500), approval: dev.approval ? { ...dev.approval, expiresAt: dev.approval.at + DEV.approvalTtlMs } : null } };
}
