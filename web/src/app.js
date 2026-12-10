// Nerv'in kulagi ve agzi. Tarayicida calisir.
// Akis: mikrofon -> konusma algilama (Silero VAD) -> ses izi (sadece Adil mi?) ->
//       Adil ise buluta gonder -> cevabi sesli oku.
// Baskasinin sesi bu cihazdan hic cikmaz, bellekte silinir.
import { MicVAD } from '@ricky0123/vad-web';

// onnxruntime tek kopya olsun diye VAD kutuphanesinin kullandigi ornek alinir
let ort = null;
import { embed, cosine, meanProfile, l2norm, SAMPLE_RATE } from './speaker.js';
import { encodeWav } from './wav.js';
import { isOwnVoice, bargeTracker, isLowRumble, endSilenceMs, splitTracker, trimTail, END_SILENCE, SAFE_END_MS, dropWatch } from './turns.js';
import { initPanels, slotFrom, TYPES } from './panels.js';
import { createMouth, splitSentences } from './voice.js';
import { initTrendyol } from './trendyol-ui.js';
import { initBridge, setBridgeLength } from './bridge-ui.js';
import { friendlyError, bootError } from './ux.js';
import { applyTheme, themeCards, createPrefs, initSettingsSearch, startStateLine, showVersion, showHelperUpdate, runOnboarding } from './shell.js';
import { voiceLimiter, voiceLimits, DETAIL_RE, ANSWER_LENGTHS, DEFAULT_ANSWER_LENGTH } from '../../brain/voicecut.mjs';
import { forVoice } from '../../brain/sesli.mjs';
import { initNotify } from './notify-ui.js';
import { createMicGuard } from './mic-guard.js';
import { initBrowserUi } from './browser-ui.js';
import { captureInstallPrompt } from './install.js';

captureInstallPrompt();

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(`nerv.${k}`); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(`nerv.${k}`, v); } catch { /* gizli sekme */ } },
  del: (k) => { try { localStorage.removeItem(`nerv.${k}`); } catch { /* yok */ } },
};
// Tema ilk boyamadan once uygulanir (index.html'deki satir da ayni isi yapar)
applyTheme(store.get('theme') || 'enerji');
document.body.classList.toggle('hide-empty', store.get('hideEmpty') !== '0');

const ENROLL_SECONDS = 20; // tanitma icin gereken toplam konusma
const QUICK_ENROLL_SECONDS = 15; // ana ekrandaki "konusarak kesebilmek icin" kisa tanitma
const MIN_VERIFY_SECONDS = 0.7; // bundan kisa parcalar guvenilir taninamaz
const API_TIMEOUT_MS = 35000; // web aramali cevaplar 10-20 sn surebilir
const STREAM_TIMEOUT_MS = 120000; // derin dusunme (en guclu model) daha uzun surebilir; cumleler geldikce okunur
// Konusma bitisi: sabit 900 ms yerine uyarlanan ~450-900 ms (bkz. turns.js endSilenceMs)
const THINK_SAY_MS = 3000; // cevabin ilk cumlesi bu kadar gecikirse "Dusunuyorum" denir
const FOLLOW_UP_MS = 30000; // cevaptan sonra "Nerv" demeden devam etme suresi
const DEFAULT_THRESHOLD = 0.7;
const MAX_AUTO_THRESHOLD = 0.75; // otomatik ayarlanan esik bundan yuksek olmasin (kisa komutlar tanitmadan zayif cikar)

// Eski surumun cok siki esigini bir kez yumusat
if (store.get('thrVer') !== '2') {
  const t = Number(store.get('threshold'));
  if (t > MAX_AUTO_THRESHOLD) store.set('threshold', String(MAX_AUTO_THRESHOLD));
  store.set('thrVer', '2');
}

const state = {
  password: store.get('pass') || '',
  profile: loadProfile(),
  threshold: Number(store.get('threshold')) || DEFAULT_THRESHOLD,
  journal: store.get('journal') !== '0',
  bargeIn: store.get('bargeIn') !== '0', // Adil konusunca Nerv sussun
  answerLength: ANSWER_LENGTHS.includes(store.get('answerLength')) ? store.get('answerLength') : DEFAULT_ANSWER_LENGTH, // tam | kisa
  lvl: 0,
  bargeLevel: store.get('bargeLevel') || 'orta', // kesme hassasiyeti: dusuk | orta | yuksek
  endPace: END_SILENCE[store.get('endPace')] ? store.get('endPace') : 'normal', // konusma bitisi: fast | normal | patient
  tone: store.get('tone') !== '0', // duyunca kisa ses
  segSpeechMs: 0, // su anki parcadaki konusma suresi
  redemption: END_SILENCE.normal, // su an uygulanan bitis sessizligi
  safe: store.get('safe') === '1', // guvenli mod: 1.0 oncesi algilama (900 ms, kirpma yok, eski yaziya cevirme)
  listenSince: 0, // dinlemenin basladigi an (algilama bekcisi icin)
  headphones: store.get('headphones') === '1', // kulaklik modu: okurken de dinler, ~0,4 sn konusmada keser (profil gerekmez)
  noWake: store.get('noWake') === '1', // "Nerv" demeden her soz komut (varsayilan kapali)
  bargeAt: 0, // kesme olcumu: konusmanin basladigi an
  barge: null, // Nerv okurken kareleri izleyen sayac
  ring: [], // Nerv okurken son ~1,3 sn'lik mikrofon kareleri (konusmaci kontrolu icin)
  bargeChecking: false,
  interrupted: null, // kesilen okumanin kalan cumleleri (yanlis alarmda devam etmek icin)
  speechParts: null,
  speechIdx: 0,
  segStart: 0, // su anki ses parcasinin basladigi an
  stream: null,
  barged: false,
  onlyMe: store.get('onlyMe') === '1', // kapaliyken herkesin sesi dinlenir (yine "Nerv" diye seslenmek gerekir)
  vad: null,
  speakerSession: null,
  running: false,
  mode: 'idle', // idle | enroll | listen
  speaking: false,
  speakingEndedAt: 0,
  lastFrameAt: 0, // VAD'a son ses karesinin geldigi an (dinleme bekcisi)
  activeUntil: 0,
  queue: Promise.resolve(),
  enroll: { embeds: [], seconds: 0 },
  wakeLock: null,
  orbSince: Date.now(),
  speakingSince: 0,
  lastRejected: null, // { e, audio, score } "Bu bendim" icin
  screens: null, // pencere yerlesimi icin ekran bilgisi
  windows: [], // Nerv'in actigi pencereler { win, screen }
};

function loadProfile() {
  const raw = store.get('profile');
  if (!raw) return null;
  try { return Float32Array.from(JSON.parse(raw)); } catch { return null; }
}

// ---- Ekranlar ------------------------------------------------------------

function show(view) {
  for (const v of ['auth', 'enroll', 'main', 'settings', 'agenda', 'report', 'tydraft', 'onay']) $(`view-${v}`).hidden = v !== view;
  document.body.dataset.view = view;
}

// Ust cubuktaki saat
setInterval(() => {
  const el = $('hud-clock');
  if (el && !$('view-main').hidden) el.textContent = new Date().toLocaleString('tr-TR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}, 1000);

let panels = null;
const trendyol = initTrendyol({
  $, api, show, log,
  speak: (t) => speak(t),
  refreshPanels: () => panels?.refresh('trendyol'),
  openSettings: () => { $('open-settings').click(); setTimeout(() => $('set-ty').scrollIntoView({ behavior: 'smooth' }), 50); },
});
const bridge = initBridge({
  $, api, log,
  // Kopru cevabi dakikalar sonra gelir; dinleme kapali olsa da kisa hali okunur (sohbet cevaplari gibi)
  speak: (t) => speak(t, { force: true }),
  refreshPanels: () => panels?.refresh('kopru'),
});
// Sunucudaki ekransiz tarayici: sonuc karti ve kisa sesli cumle
const browserUi = initBrowserUi({ api, auth: () => `Bearer ${state.password}`, logEl: () => $('log'), log, speak: (t) => speak(t, { force: true }) });
// Bildirimler, bildirimden acilan onay ekrani, "yeni surum hazir" seridi
const notifyUi = initNotify({ $, api, show: (v) => show(v), onClose: () => show('main') });
const CONTENT_ALIASES = { claude: 'kopru', koprusu: 'kopru', claudekoprusu: 'kopru', magaza: 'trendyol', siparis: 'trendyol', siparisler: 'trendyol', hafizam: 'hafiza', altin: 'doviz', kur: 'doviz', dolar: 'doviz', site: 'web', sayfa: 'web', chrome: 'web', arastirmalar: 'arastirma', proje: 'projeler', rapor: 'raporlar', drive: 'raporlar', gecmis: 'sohbet', konusma: 'sohbet', not: 'notlar', bilgisayarim: 'bilgisayar', butce: 'harcama', saat: 'saat' };
function contentFrom(s) {
  const t = String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[^a-z]/g, '');
  if (TYPES[t]) return t;
  return CONTENT_ALIASES[t] || null;
}

/** Arastirma raporunu ayri ekranda gosterir. */
let reportSummary = '';
async function openReport(id, source) {
  show('report');
  $('report-kind').textContent = source === 'drive' ? 'Drive raporu' : 'Araştırma';
  $('report-title').textContent = 'Yükleniyor...';
  $('report-body').textContent = '';
  try {
    if (source === 'drive') {
      const f = await api(`/api/drive/reports/${encodeURIComponent(id)}`);
      $('report-title').textContent = `${f.project} · ${f.name}`;
      $('report-meta').textContent = `Drive · son değişiklik: ${new Date(f.modifiedTime).toLocaleString('tr-TR')}${f.diff && !f.isNew ? ` · +${f.diff.added.length} / -${f.diff.removed.length} satır` : ''}`;
      $('report-body').textContent = `DEĞİŞİKLİK ÖZETİ: ${f.summary}\n\n${f.text || ''}`;
      reportSummary = f.summary || '';
      return;
    }
    const j = await api(`/api/research/${encodeURIComponent(id)}`);
    $('report-title').textContent = j.topic;
    $('report-meta').textContent = `${j.project ? `Proje: ${j.project} · ` : ''}${j.status} · ${j.cost ? `${j.cost.toFixed(2)} $` : ''}`;
    $('report-body').textContent = j.report || j.error || 'Rapor henüz hazır değil.';
    reportSummary = j.summary || '';
  } catch (err) {
    $('report-title').textContent = err.message;
  }
}

let micGuard = null; // dinleme bekcisi (asagida kurulur)
const diag = { mic: 'kapalı', heard: '-', sent: '-' };
const clock = () => new Date().toLocaleTimeString('tr-TR');
function setDiag(patch) {
  Object.assign(diag, patch);
  const el = $('diag');
  if (el) el.textContent = `Mikrofon: ${diag.mic} · Son konuşma algılama: ${diag.heard} · Son gönderim: ${diag.sent}`;
}

function setOrb(s, text) {
  // Ekran yalan soylemesin: mikrofon gercekte olmusken "Dinliyorum" yazilmaz
  if ((s === 'listening' || s === 'hearing') && micGuard?.state.down) {
    const g = micGuard.state;
    s = 'loading';
    text = g.needTap ? `Mikrofon kapandı (${g.why}). Aşağıdaki "Dinlemeyi aç"a dokun.` : `Mikrofon yeniden açılıyor (${g.why})…`;
  }
  if ($('orb').dataset.state !== s) state.orbSince = Date.now();
  $('orb').dataset.state = s;
  if (text !== undefined) $('status').textContent = text;
}

function log(kind, text) {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  if (kind === 'nerv') {
    // Dokunma aninda konusma iPhone'da her zaman calisir
    const b = document.createElement('button');
    b.className = 'ghost say';
    b.textContent = '🔊 Sesli oku';
    b.addEventListener('click', () => { unlockSpeech(); speak(text, { force: true }); });
    li.append(document.createElement('br'), b);
  }
  const list = $('log');
  list.prepend(li);
  while (list.children.length > 30) list.lastChild.remove();
}

// ---- Bulut beyni ---------------------------------------------------------

async function api(path, options = {}) {
  let res;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs || API_TIMEOUT_MS);
  try {
    res = await fetch(path, {
      ...options,
      signal: ctrl.signal,
      headers: { ...(options.headers || {}), authorization: `Bearer ${state.password}` },
    });
  } catch (e) {
    clearTimeout(timer);
    const err = new Error(e?.name === 'AbortError' ? 'Beyin zamanında cevap vermedi, tekrar söyle.' : 'Beyne ulaşılamadı. İnternet bağlantını kontrol et.');
    err.status = 0;
    throw err;
  }
  if (options.onEvent && res.ok && /ndjson/.test(res.headers.get('content-type') || '') && res.body) {
    try {
      return await readEvents(res, options.onEvent);
    } finally {
      clearTimeout(timer);
    }
  }
  const json = /json/.test(res.headers.get('content-type') || '');
  const data = await res.json().catch(() => null);
  clearTimeout(timer);
  if (!res.ok) {
    const msg = data?.error || `Sunucu hata verdi (${res.status}).`;
    const err = new Error(data?.code === 'kota' ? msg : data?.detail ? `${msg} Ayrıntı: ${data.detail}` : msg);
    err.status = res.status;
    err.code = data?.code || (data ? null : 'json-degil');
    throw err;
  }
  if (!json || data === null) {
    // /api istegine sayfa (HTML) geldiyse: eski surum onbellekte ya da yanlis adres
    const err = new Error('Sunucudan beklenmeyen bir cevap geldi; eski sürüm önbellekte olabilir. Sayfayı yenile.');
    err.status = res.status;
    err.code = 'json-degil';
    throw err;
  }
  return data;
}

/** Satir satir JSON olaylarini okur; "done" ile biten sonucu dondurur. */
async function readEvents(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let final = null;
  const handle = (line) => {
    if (!line.trim()) return;
    const ev = JSON.parse(line);
    if (ev.type === 'error') {
      const err = new Error(ev.detail ? `${ev.error} Ayrıntı: ${ev.detail}` : ev.error || 'Sunucu hatası.');
      err.status = ev.status || 500;
      throw err;
    }
    if (ev.type === 'done') final = ev;
    else onEvent(ev);
  };
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch (e) {
      const err = new Error(e?.name === 'AbortError' ? 'Beyin zamanında cevap vermedi, tekrar söyle.' : 'Bağlantı koptu, tekrar söyle.');
      err.status = 0;
      throw err;
    }
    if (chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  }
  handle(buf);
  if (!final) {
    const err = new Error('Cevap yarım kaldı, tekrar söyle.');
    err.status = 0;
    throw err;
  }
  return final;
}

// ---- Giris ve kurulum ----------------------------------------------------

async function boot() {
  let status;
  try {
    status = await api('/api/status');
  } catch (e) {
    show('auth');
    // Nedeni ayirt et: baglanti yok / sunucu hatasi (kod) / sinir doldu / beklenmeyen cevap
    $('auth-lead').textContent = bootError(e);
    $('auth-form').hidden = true;
    if (!$('auth-retry')) {
      const b = Object.assign(document.createElement('button'), { id: 'auth-retry', className: 'primary', textContent: 'Tekrar dene' });
      b.onclick = () => location.reload();
      $('auth-lead').after(b);
    }
    return;
  }
  if (!status.configured) return showAuth('setup');
  if (!status.authorized) return showAuth('login');
  afterAuth();
}

function showAuth(kind) {
  show('auth');
  $('auth-form').dataset.kind = kind;
  const setup = kind === 'setup';
  $('auth-lead').textContent = setup
    ? 'İlk kurulum. Bir şifre belirle, bundan sonra Nerv yalnızca bu şifreyle açılır.'
    : 'Devam etmek için şifreni gir.';
  $('auth-groq-wrap').hidden = !setup;
  $('auth-claude-wrap').hidden = !setup;
  $('auth-submit').textContent = setup ? 'Kur' : 'Giriş';
  $('auth-pass').autocomplete = setup ? 'new-password' : 'current-password';
}

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = e.currentTarget.dataset.kind;
  const btn = $('auth-submit');
  $('auth-error').textContent = '';
  btn.disabled = true;
  state.password = $('auth-pass').value;
  try {
    if (kind === 'setup') {
      await api('/api/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: state.password, groqKey: $('auth-groq').value, anthropicKey: $('auth-claude').value }),
      });
    } else {
      const s = await api('/api/status');
      if (!s.authorized) throw new Error(s.locked ? `Çok fazla yanlış şifre denendi. ${s.locked} dakika sonra tekrar dene.` : 'Şifre yanlış.');
    }
    store.set('pass', state.password);
    $('auth-pass').value = $('auth-groq').value = $('auth-claude').value = '';
    afterAuth();
  } catch (err) {
    $('auth-error').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

function afterAuth() {
  loadTts();
  applyCompact();
  if (state.onlyMe && !state.profile) return show('enroll');
  show('main');
  if (!panels) {
    panels = initPanels({
      api,
      logEl: $('log'),
      logHome: $('log-home'),
      openWindow: (url) => runActions([{ type: 'open', url, screen: 1, place: 'tam' }]),
      speak: (t) => speak(t, { force: true }),
      openAgenda: () => { show('agenda'); loadAgenda(); },
      openReport,
      trendyolPanel: (b) => trendyol.panel(b),
      bridgePanel: (b) => bridge.panel(b),
      openMemory: () => { $('open-settings').click(); setTimeout(() => $('set-kb').scrollIntoView({ behavior: 'smooth' }), 50); },
    });
  } else {
    panels.refresh();
  }
  autoKopruPanel();
  notifyUi.openFromUrl();
  notifyUi.checkUpdate();
  afterAuthShell();
}

/**
 * Yardimci ilk kez baglandiginda ust sag panel kendiliginden "Claude koprusu" olur (bir kez).
 * Kullanici ust sag paneli degistirdiyse dokunulmaz.
 */
let kopruTimer = null;
async function autoKopruPanel() {
  clearTimeout(kopruTimer);
  if (store.get('kopruAuto') || !panels) return;
  try {
    const s = await api('/api/pc');
    if ((s.devices || []).some((d) => d.seenAt)) {
      if (panels.layout().sag?.type === 'gundem') panels.set('sag', 'kopru');
      store.set('kopruAuto', '1');
      return;
    }
  } catch { /* sonra yeniden */ }
  kopruTimer = setTimeout(autoKopruPanel, 60_000);
}

/** Telefonda sade gorunum: yalnizca cekirdek ve sohbet; diger paneller tek dokunusla acilir. */
function applyCompact() {
  const phone = window.matchMedia('(max-width: 700px)').matches;
  const pref = store.get('compact');
  const compact = phone && pref !== '0';
  document.body.classList.toggle('compact', compact);
  $('toggle-panels').hidden = !phone;
  $('toggle-panels').textContent = compact ? 'Paneller' : 'Sade';
}
$('toggle-panels').addEventListener('click', () => {
  store.set('compact', document.body.classList.contains('compact') ? '0' : '1');
  applyCompact();
});
window.matchMedia('(max-width: 700px)').addEventListener?.('change', applyCompact);

// Indirilen modeller (yaklasik 23 MB) telefonda kalici onbellekte tutulsun; sonraki acilislar hizli
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// ---- Ses motoru ----------------------------------------------------------

async function openMic() {
  state.stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  // iOS izi bitirir ya da susturursa bekci hemen baksin
  const t = state.stream.getAudioTracks()[0];
  for (const ev of ['ended', 'mute', 'unmute']) t?.addEventListener?.(ev, () => guardSoon());
  state.lastFrameAt = Date.now();
  return state.stream;
}

/** Durum satiri icin mikrofonun gercek durumu; Nerv okurken bilerek dinlenmedigini da soyler. */
function micText() {
  if (!micLive()) return 'kapalı';
  if (state.speaking) return state.headphones ? 'açık (kulaklık modu: konuşunca keser)' : state.profile && state.bargeIn ? 'açık (Nerv konuşuyor, yalnızca sen kesebilirsin)' : 'Nerv konuşuyor, okuma bitince dinliyor';
  if (Date.now() - state.speakingEndedAt < 1000) return 'açık (yankı bekleniyor)';
  return 'açık';
}

async function ensureEngine() {
  if (state.vad) return;
  state.vad = await MicVAD.new({
    model: 'v5',
    baseAssetPath: '/vad/',
    onnxWASMBasePath: '/ort/',
    startOnLoad: false,
    positiveSpeechThreshold: 0.5,
    negativeSpeechThreshold: 0.35,
    redemptionMs: state.safe ? SAFE_END_MS : END_SILENCE[state.endPace],
    preSpeechPadMs: 300,
    minSpeechMs: 300,
    ortConfig: (o) => { ort = o; o.env.wasm.numThreads = 1; },
    getStream: openMic,
    // Durdur-baslat sonrasi da yeni akis state.stream'e yazilsin (yoksa durum "kapali" kalir)
    resumeStream: openMic,
    onSpeechStart: () => {
      state.segStart = Date.now();
      watch.speech(state.segStart);
      splits.start();
      state.segSpeechMs = 0;
      applyEndSilence();
      setDiag({ heard: clock() });
      if (state.mode === 'listen' && !state.speaking) setOrb('hearing', 'Dinliyorum');
    },
    // Soz kesme yalnizca ses profili varken ve yalnizca Adil'in sesiyle olur.
    // Nerv'in hoparlorden gelen kendi sesi VAD icin gercek konusmadir; profil olmadan ayirt edilemez.
    onFrameProcessed: (probs, frame) => {
      state.lastFrameAt = Date.now();
      // Uyarlanan bitis: uzun anlatimda dusunme duraklamalari sozu bolmesin
      if (probs.isSpeech >= 0.5) {
        const before = state.segSpeechMs;
        state.segSpeechMs += (frame.length / SAMPLE_RATE) * 1000;
        if (before <= 2500 && state.segSpeechMs > 2500) applyEndSilence();
      }
      // Cekirdegin parlakligi mikrofondaki ses duzeyine gore
      let s = 0;
      for (let i = 0; i < frame.length; i += 4) s += frame[i] * frame[i];
      const lvl = Math.min(1, Math.sqrt(s / (frame.length / 4)) * 12);
      state.lvl = state.lvl * 0.6 + lvl * 0.4;
      $('orb').style.setProperty('--lvl', state.speaking ? '0' : state.lvl.toFixed(2));
      // Kulaklik modu: yanki yok sayilir, profil gerekmez, kisa konusmada hemen kesilir
      const hp = state.headphones;
      if (!(state.mode === 'listen' && state.speaking && (hp || (state.bargeIn && state.profile && state.speakerSession)))) {
        if (state.ring.length) state.ring = [];
        if (state.barge?.level !== (hp ? 'kulaklik' : state.bargeLevel)) state.barge = null;
        state.bargeAt = 0;
        return;
      }
      state.ring.push(new Float32Array(frame));
      if (state.ring.length > 40) state.ring.shift();
      const level = hp ? 'kulaklik' : state.bargeLevel;
      if (!state.barge || state.barge.level !== level) state.barge = Object.assign(bargeTracker(level), { level });
      if (probs.isSpeech >= 0.5 && !state.bargeAt) state.bargeAt = performance.now();
      if (probs.isSpeech < 0.3) state.bargeAt = 0;
      if (!state.bargeChecking && state.barge.push(probs.isSpeech, (frame.length / SAMPLE_RATE) * 1000, isLowRumble(frame))) {
        if (hp) bargeNow('kulaklık');
        else checkBarge();
      }
    },
    onVADMisfire: () => {
      if (state.interrupted && !state.speaking) return resumeIfFalseAlarm();
      if (state.mode === 'listen' && !state.speaking) dropped('Ses çok kısa, gönderilmedi');
    },
    onSpeechEnd: (audio) => {
      splits.end();
      state.lastEndAt = performance.now();
      // Sirayla isle: parcalar birbirine karismasin
      const copy = new Float32Array(audio);
      state.queue = state.queue.then(() => onSegment(copy)).catch((e) => console.error(e));
    },
  });
  // Ses tanima modeli (5,7 MB) yalnizca gerekince yuklenir: ses profili varken ya da sesini tanitirken
  if (state.profile && (state.onlyMe || state.bargeIn)) await ensureSpeaker();
}

const splits = splitTracker();
/** Bitis sessizligini konusmanin uzunluguna ve son bolunmelere gore ayarlar. */
function applyEndSilence() {
  const ms = state.safe ? SAFE_END_MS : endSilenceMs({ speechMs: state.segSpeechMs, splits: splits.count, base: END_SILENCE[state.endPace] });
  if (ms === state.redemption || !state.vad) return;
  state.redemption = ms;
  state.vad.setOptions?.({ redemptionMs: ms });
}

/** "Duydum" sesi: 70 ms'lik yumusak tik (Ayarlar'dan kapatilabilir). */
let toneCtx = null;
function heardTone() {
  if (!state.tone) return;
  try {
    toneCtx ||= new AudioContext();
    const o = toneCtx.createOscillator();
    const g = toneCtx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, toneCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, toneCtx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, toneCtx.currentTime + 0.07);
    o.connect(g).connect(toneCtx.destination);
    o.start();
    o.stop(toneCtx.currentTime + 0.08);
  } catch { /* ses cihazi yok */ }
}

/** Duyulan metni cevaptan once ekranda gosterir. */
function caption(text, dim = false) {
  const c = $('heard-live');
  if (!c) return;
  c.textContent = text ? `“${text}”` : '';
  c.classList.toggle('dim', dim);
  c.hidden = !text;
}

let speakerLoading = null;
async function ensureSpeaker() {
  if (state.speakerSession) return state.speakerSession;
  speakerLoading ||= ort.InferenceSession.create('/speaker.onnx').then((s) => { state.speakerSession = s; return s; }).finally(() => { speakerLoading = null; });
  return speakerLoading;
}

/** Soz kesme: okuma aninda durur, konusma parcasi Adil'in sayilir ve bitince islenir. Gecikme olculur. */
function bargeNow(why) {
  if (!state.speaking) return;
  state.barged = true;
  state.interrupted = state.speechParts ? state.speechParts.slice(Math.max(0, state.speechIdx - 1)) : null;
  mouth.cancel();
  const ms = state.bargeAt ? Math.round(performance.now() - state.bargeAt) : null;
  $('score').textContent = `kesildi (${why})${ms !== null ? ` · ${ms} ms` : ''}`;
  state.bargeAt = 0;
  setOrb('hearing', 'Dinliyorum');
}

/** Okuma sirasinda yakalanan konusma Adil'in mi? Oyleyse Nerv susar, cumle bitince islenir. */
async function checkBarge() {
  state.bargeChecking = true;
  try {
    const n = state.ring.reduce((s, f) => s + f.length, 0);
    const audio = new Float32Array(n);
    let o = 0;
    for (const f of state.ring) { audio.set(f, o); o += f.length; }
    const score = cosine(await embed(ort, state.speakerSession, audio), state.profile);
    $('score').textContent = `kesme benzerliği ${score.toFixed(2)}`;
    if (score >= state.threshold - 0.03 && state.speaking) {
      bargeNow(`ses ${score.toFixed(2)}`);
    } else {
      state.barge?.reset(); // Adil degil (Nerv'in kendi sesi ya da gurultu): okumaya devam
    }
  } catch (e) {
    state.barge?.reset();
  } finally {
    state.bargeChecking = false;
  }
}

/** Kesme yanlis alarmsa (ardindan anlamli soz gelmediyse) kaldigi yerden okumaya devam. */
function resumeIfFalseAlarm() {
  const rest = state.interrupted;
  state.interrupted = null;
  if (rest?.length && state.mode === 'listen') return speak(rest.join(' ')).then(() => setOrb('listening', listeningText()));
}

/** Kullanici dokunarak ya da tusla susturur; devam edilmez. */
function hush() {
  state.interrupted = null;
  mouth.cancel();
}

async function onSegment(audio) {
  const seconds = audio.length / SAMPLE_RATE;
  if (state.mode === 'enroll') return onEnrollSegment(audio, seconds);
  if (state.mode !== 'listen') return;
  // Nerv konusurken ya da hemen sonra baslayan parca Nerv'in kendi sesidir: gonderilmez
  const own = isOwnVoice({ segStart: state.segStart, speaking: state.speaking, speakingEndedAt: state.speakingEndedAt, barged: state.barged });
  state.barged = false;
  if (own) return dropped(state.speaking ? 'Nerv konuşurken geldi, kendi sesim sanıldı' : 'Nerv sustuktan hemen sonra geldi, yankı sanıldı');
  // Claude is modunda "her seferinde sor" onayi bekliyorsa: ses kayitli profille karsilastirilir.
  // Yalnizca esigi gecen ses "spk=1" ile gider; Nerv'in kendi sesi yukarida zaten elendi.
  if (bridge.needsVoiceCheck() && state.profile && !state.onlyMe) {
    let spk = false;
    if (seconds >= MIN_VERIFY_SECONDS) {
      await ensureSpeaker();
      spk = cosine(await embed(ort, state.speakerSession, audio), state.profile) >= state.threshold;
    }
    return sendToBrain(audio, { spk });
  }
  if (!state.onlyMe || !state.profile) return sendToBrain(audio);
  if (seconds < MIN_VERIFY_SECONDS) return dropped('Ses, sesini tanımak için çok kısa ("Sadece benim sesim" açık)');

  await ensureSpeaker();
  const e = await embed(ort, state.speakerSession, audio);
  const score = cosine(e, state.profile);
  $('score').textContent = `benzerlik ${score.toFixed(2)} / eşik ${state.threshold.toFixed(2)}`;
  $('set-last-score').textContent = score.toFixed(2);
  window.__nervLast = { score, seconds };

  if (score < state.threshold) {
    // Baskasinin sesi: hicbir yere gonderilmez. Yalnizca "Bu bendim" denirse diye son parca bellekte tutulur.
    state.lastRejected = { e, audio, score };
    $('its-me').hidden = false;
    setOrb('other', 'Senin sesin değil, atlandı');
    setDiag({ sent: `${clock()} senin sesin değil (benzerlik ${score.toFixed(2)})` });
    noteDrop();
    resumeIfFalseAlarm();
    setTimeout(() => { if (state.mode === 'listen' && !state.speaking && $('orb').dataset.state === 'other') setOrb('listening', listeningText()); }, 1200);
    return;
  }
  state.lastRejected = null;
  $('its-me').hidden = true;
  const spkOk = true; // buraya gelen parca profil esigini gecti
  // Kabul edilen her parcayla profil biraz daha sana benzesin
  if (score < 0.9) {
    state.profile = l2norm(state.profile.map((v, i) => v * 0.95 + e[i] * 0.05));
    store.set('profile', JSON.stringify(Array.from(state.profile)));
  }
  await sendToBrain(audio, { spk: spkOk && bridge.needsVoiceCheck() });
}

/** Adil'in sesi oldugu kesinlesen parcayi buluta gonderir; cevabi geldikce cumle cumle okur. */
async function sendToBrain(audio, { spk = false } = {}) {
  // Aninda geri bildirim: cekirdek "duydum" der, kisa tik; cevap beklenirken "bakiyorum"
  setOrb('mine', 'Duydum');
  heardTone();
  caption('…', true);
  setDiag({ sent: `${clock()} gönderiliyor...` });
  const active = state.noWake || Date.now() < state.activeUntil;
  const t0 = performance.now();
  // end: konusmanin gercekten bittigi an (VAD bitis sessizligini bekledikten sonra haber verir)
  const lap = { detect: state.redemption, end: (state.lastEndAt || t0) - state.redemption };
  // Sondaki sessizlik gonderilmez (daha kucuk dosya, daha hizli yukleme ve yaziya cevirme)
  const clip = state.safe ? audio : trimTail(audio, SAMPLE_RATE);
  lap.trimmed = Math.round(((audio.length - clip.length) / SAMPLE_RATE) * 1000);
  setTimeout(() => { if ($('orb').dataset.state === 'mine') setOrb('thinking', 'Bakıyorum...'); }, 250);
  let talk = null;
  let heardEv = null;
  let logged = false;
  let thinkTimer = null;
  // Sesli cevap siniri Ayarlar'daki "Cevap uzunlugu"na gore: tam (varsayilan) ya da kisa; "detay ver" ya da "devam et" denince kalan okunur
  let limit = voiceLimiter(voiceLimits(state.answerLength));
  const rawSay = (text) => {
    if (!talk) {
      talk = startTalk({ onFirstAudio: () => { const now = performance.now(); lap.audio = now - (lap.firstAt || t0); lap.voice = now - lap.end; showLap(lap); } });
    }
    talk.add(text);
  };
  const speakPart = (text) => {
    const s = limit ? limit.add(text) : text;
    if (s) rawSay(s);
  };
  let result;
  try {
    result = await api(`/api/hear?active=${active ? 1 : 0}&journal=${state.journal ? 1 : 0}&screens=${screenList().length}${spk ? '&spk=1' : ''}${state.safe ? '&safe=1' : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', accept: 'application/x-ndjson' },
      body: encodeWav(clip, SAMPLE_RATE),
      timeoutMs: STREAM_TIMEOUT_MS,
      onEvent: (ev) => {
        if (ev.type === 'heard') {
          heardEv = ev;
          lap.upload = Math.max(0, performance.now() - t0 - (ev.timing?.stt || 0));
          lap.stt = ev.timing?.stt;
          lap.heardAt = performance.now();
          lap.text = lap.heardAt - lap.end; // konusma bitisinden yazinin ekranda gorunmesine
          caption(ev.text, !ev.addressed);
          if (DETAIL_RE.test(ev.text || '')) limit = null; // "detay ver": sinir yok
          if (ev.addressed) { log('me', ev.text); logged = true; }
          if (ev.addressed && ev.wake) {
            state.interrupted = null;
            // Cevap gecikirse sessiz kalma: kisa bir "dusunuyorum"
            thinkTimer = setTimeout(() => { if (!lap.firstAt) rawSay('Düşünüyorum.'); }, THINK_SAY_MS);
          }
        } else if (ev.type === 'tier') {
          lap.tier = ev.tier;
          if (ev.tier === 'derin' && heardEv?.wake) { clearTimeout(thinkTimer); rawSay('Derin düşünüyorum, biraz sürebilir.'); }
        } else if (ev.type === 'say') {
          if (!lap.firstAt) { lap.firstAt = performance.now(); lap.first = lap.firstAt - (lap.heardAt || t0); }
          clearTimeout(thinkTimer);
          speakPart(ev.text);
        }
      },
    });
  } catch (err) {
    clearTimeout(thinkTimer);
    talk?.end();
    log('err', err.message);
    setDiag({ sent: `${clock()} hata` });
    if (err.status === 401) { stop(); store.del('pass'); showAuth('login'); return; }
    caption('');
    resumeIfFalseAlarm();
    noteDrop();
    return flash(friendlyError(err));
  }
  clearTimeout(thinkTimer);
  lap.total = performance.now() - t0;
  lap.model = result.timing?.model;
  lap.tier = result.timing?.tier || lap.tier;
  if (lap.stt === undefined) lap.stt = result.timing?.stt;
  showLap(lap);
  if (!result.text) {
    caption('');
    talk?.end();
    if (state.interrupted) { setDiag({ sent: `${clock()} boş` }); return resumeIfFalseAlarm(); }
    return dropped(result.echo ? 'Duydum ama son cevabımın yankısı sanıldı' : 'Duydum ama yazıya çevrilemedi, tekrar söyle');
  }
  if (!result.addressed) {
    talk?.end();
    log('note', result.text);
    if (state.interrupted) { setDiag({ sent: `${clock()} "Nerv" geçmedi` }); return resumeIfFalseAlarm(); }
    return dropped(`Duydum ama "Nerv" geçmedi: “${result.text.slice(0, 60)}”`);
  }
  setDiag({ sent: `${clock()} cevaplandı` });
  watch.ok();
  hideSafeHint();
  state.interrupted = null;
  if (!logged) log('me', result.text);
  if (result.notice) log('note', result.notice);
  if (result.actions?.some((a) => a.type === 'speak' && a.all)) limit = null;
  if (result.actions?.length) runActions(result.actions);
  if (result.reply) {
    log('nerv', result.reply);
    const rest = result.rest ?? result.reply;
    if (rest) speakPart(rest);
  }
  if (talk) {
    talk.end();
    await talk.done;
    if (result.reply) state.activeUntil = Date.now() + FOLLOW_UP_MS;
  }
  setOrb('listening', listeningText());
}

/** Son cevabin asama sureleri (durum satirinda). */
function showLap(l) {
  const sec = (ms) => (ms === undefined || ms === null ? '-' : `${(ms / 1000).toFixed(1)} sn`);
  const tier = { hizli: 'hızlı', dusun: 'düşünen', derin: 'derin', ucretsiz: 'ücretsiz', aninda: 'anında', kopru: 'köprü', hafiza: 'hafıza' }[l.tier] || '';
  // Hissedilen hiz: konusma bittikten sonra yazinin ekranda ve ilk sesin hoparlorde olmasi
  const felt = $('lap-felt');
  if (felt) felt.textContent = `Sustuktan sonra: yazı ${sec(l.text)} · ilk ses ${sec(l.voice)}`;
  window.__nervLap = { ...l };
  $('lap').textContent = `Son cevap · bitiş bekleme ${sec(l.detect)}${l.trimmed ? ` (−${l.trimmed} ms sessizlik)` : ''} · algılama ${sec(l.detect)} · yükleme ${sec(l.upload)} · yazıya çevirme ${sec(l.stt)} · model ${l.first !== undefined ? `ilk cümle ${sec(l.first)}, ` : ''}${sec(l.model)}${tier ? ` (${tier})` : ''} · ses ${sec(l.audio)} · toplam ${sec(l.total)}`;
}

$('its-me').addEventListener('click', async () => {
  const r = state.lastRejected;
  $('its-me').hidden = true;
  if (!r) return;
  state.lastRejected = null;
  // Esigi bu parcayi kabul edecek kadar indir (cok da gevsetme) ve profile ekle
  state.threshold = Math.max(0.5, Math.min(state.threshold, r.score - 0.03));
  store.set('threshold', String(state.threshold));
  state.profile = l2norm(state.profile.map((v, i) => v * 0.8 + r.e[i] * 0.2));
  store.set('profile', JSON.stringify(Array.from(state.profile)));
  $('score').textContent = `öğrendim, yeni eşik ${state.threshold.toFixed(2)}`;
  state.queue = state.queue.then(() => sendToBrain(r.audio)).catch((err) => console.error(err));
});

/** Durumu birkac saniye gosterip dinleme yazisina doner. */
function flash(text) {
  setOrb('listening', text);
  setTimeout(() => { if (state.mode === 'listen' && !state.speaking && $('status').textContent === text) setOrb('listening', listeningText()); }, 4000);
}

// ---- Algilama bekcisi ve guvenli mod -------------------------------------
// Ses parcasi neden islenmedi: durum satirinda ve Ayrintilar'da yazar. Arka arkaya 3 bos/atlanan parca
// ya da dinlerken 20 sn hic konusma algilanmamasi guvenli modu onerir.
const watch = dropWatch();

function noteDrop() {
  const why = watch.drop(Date.now());
  if (why) suggestSafe(why);
}

/** Parca islenmedi: nedeni ekranda kalir (Son gonderim), durum satirinda birkac saniye gorunur. */
function dropped(reason) {
  setDiag({ sent: `${clock()} ${reason}` });
  noteDrop();
  if (state.mode === 'listen' && !state.speaking) flash(reason);
}

function suggestSafe(why) {
  if (state.safe || !$('safe-hint')) return;
  $('safe-hint-text').textContent = `${why} Konuşuyorsan ve seni algılamıyorsam Güvenli modu (eski algılama) dene.`;
  $('safe-hint').hidden = false;
}

function hideSafeHint() {
  if ($('safe-hint')) $('safe-hint').hidden = true;
}

function setSafe(on) {
  state.safe = !!on;
  store.set('safe', state.safe ? '1' : '0');
  if ($('set-safe')) $('set-safe').checked = state.safe;
  state.redemption = -1;
  applyEndSilence();
  hideSafeHint();
  watch.reset(Date.now());
  if (state.mode === 'listen' && !state.speaking) flash(state.safe ? 'Güvenli mod açık: eski algılama' : 'Güvenli mod kapalı');
}

setInterval(() => {
  if (state.mode !== 'listen' || state.speaking || !micLive()) return;
  const why = watch.tick(Date.now(), state.listenSince);
  if (why) suggestSafe(why);
}, 2000);

function micLive() {
  const t = state.stream?.getAudioTracks?.()[0];
  return !!(state.vad?.listening && t && t.readyState === 'live' && t.enabled);
}

// Dinleme bekcisi. Eski bekci yalnizca state.vad.start() cagiriyordu; vad-web 0.0.31'de start(),
// "listening" bayragi hala true ise hicbir sey yapmaz (iz bitse de). iOS izi bitirdiginde ya da
// ses baglamini kestiginde mikrofon boylece hic geri gelmiyordu. Simdi: olc, durdur + yeniden kur, gerekirse dokunus iste.
const vadCtx = () => state.vad?._audioContext || null;
let ctxWatched = null;
function watchCtx() {
  const c = vadCtx();
  if (!c || c === ctxWatched) return;
  ctxWatched = c;
  c.addEventListener?.('statechange', () => guardSoon());
}
micGuard = createMicGuard({
  active: () => state.mode === 'listen' && state.running && !!state.vad && !state.speaking && Date.now() - state.speakingEndedAt > 1500 && document.visibilityState === 'visible',
  probe: () => ({ listening: !!state.vad?.listening, track: state.stream?.getAudioTracks?.()[0] || null, ctxState: vadCtx()?.state, lastFrameAt: state.lastFrameAt }),
  resumeCtx: async () => { await vadCtx()?.resume(); },
  restart: async () => {
    await state.vad.pause().catch(() => {});
    await vadCtx()?.resume().catch(() => {});
    await state.vad.start();
    watchCtx();
    state.lastFrameAt = Date.now(); // kareler gelene kadar kisa pay
    if (!micLive()) throw new Error('mikrofon açılamadı');
  },
  onChange: (g) => {
    $('mic-revive').hidden = !g.needTap;
    if (state.mode !== 'listen' || state.speaking) return;
    if (g.down) setOrb('listening', listeningText()); // setOrb gercek durumu yazar
    else if ($('orb').dataset.state === 'loading') setOrb('listening', listeningText());
    showMicDiag();
  },
});
let guardTimer = null;
function guardSoon() {
  clearTimeout(guardTimer);
  guardTimer = setTimeout(() => micGuard.check().catch(() => {}), 300);
}
function showMicDiag() {
  const t = state.stream?.getAudioTracks?.()[0];
  const age = state.lastFrameAt ? ((Date.now() - state.lastFrameAt) / 1000).toFixed(1) : '-';
  const g = micGuard.state;
  const el = $('diag-mic');
  if (el) el.textContent = `Mikrofon izi: ${t ? t.readyState + (t.muted ? ' (susturuldu)' : '') : 'yok'} · Ses bağlamı: ${vadCtx()?.state || '-'} · Son ses karesi: ${age} sn önce · Bekçi yeniden kurdu: ${g.restarts}${g.down ? ` · Sorun: ${g.why}` : ''}`;
}
$('mic-revive').addEventListener('click', async () => {
  unlockSpeech(); // dokunus aninda: iOS ses ve mikrofon kilidi
  setOrb('loading', 'Mikrofon açılıyor…');
  const ok = await micGuard.tap();
  if (ok) { state.listenSince = Date.now(); setOrb('listening', listeningText()); }
});
setInterval(() => {
  if (state.mode !== 'listen' || !state.running) return;
  micGuard.check().catch(() => {});
  showMicDiag();
}, 1000);

// Bekci: hicbir durum takili kalmasin
setInterval(() => {
  if (state.mode !== 'listen') return;
  setDiag({ mic: micText() });
  const s = $('orb').dataset.state;
  const age = Date.now() - state.orbSince;
  if (state.speaking && Date.now() - state.speakingSince > 90000) {
    mouth.cancel();
    state.speaking = false;
    state.speakingEndedAt = Date.now();
    setOrb('listening', listeningText());
  } else if (!state.speaking && ['speaking', 'mine', 'hearing'].includes(s) && age > 20000) {
    setOrb('listening', listeningText());
  } else if (s === 'thinking' && age > API_TIMEOUT_MS + 5000) {
    setOrb('listening', listeningText());
  }
}, 3000);

// Biten arastirmalari haber ver: ozeti sesli oku (Nerv o an konusmuyorsa)
setInterval(async () => {
  if (state.mode !== 'listen' || state.speaking || !state.password) return;
  try {
    const { done = [] } = await api('/api/research/announce');
    if (done.length) panels?.refresh('arastirma');
    for (const j of done) {
      const text = `Araştırma bitti: ${j.topic}. ${j.summary || ''}`;
      log('nerv', text);
      await speak(text);
    }
    if (done.length || dev.length) setOrb('listening', listeningText());
  } catch { /* sonra tekrar denenir */ }
}, 20000);

// Nerv-Beyin: projeye iletilen gorev tamamlaninca haber ver (sunucu Drive'i 10 dakikada bir yeniden tarar)
setInterval(async () => {
  if (state.mode !== 'listen' || state.speaking || !state.password) return;
  try {
    const { done = [], dev = [] } = await api('/api/beyin/announce');
    if (done.length) panels?.refresh('projeler');
    if (dev.length) panels?.refresh('gelistirme');
    for (const text of dev) {
      log('nerv', text);
      await speak(text);
    }
    for (const t of done) {
      const text = `${t.proje} projesi görevi tamamladı: ${t.baslik}. ${t.sonuc || ''}`.trim();
      log('nerv', text);
      await speak(text);
    }
    if (done.length) setOrb('listening', listeningText());
  } catch { /* sonra tekrar denenir */ }
}, 60000);

// Trendyol: yeni siparis / soru / urun sonucu (ekranda; Ayarlar'da aciksa sesli)
setInterval(async () => {
  if (!state.password || $('view-main').hidden || document.hidden) return;
  try { await trendyol.poll({ canSpeak: state.mode === 'listen' && !state.speaking }); } catch { /* sonra tekrar */ }
}, 30000);

function listeningText() {
  if (state.safe) return state.noWake ? 'Dinliyorum (güvenli mod, her söz komut)' : 'Dinliyorum (güvenli mod). "Nerv" diye seslen';
  if (state.noWake) return 'Dinliyorum (her söz komut)';
  return Date.now() < state.activeUntil ? 'Dinliyorum, devam et' : 'Dinliyorum. "Nerv" diye seslen';
}

// ---- Ses tanitma ---------------------------------------------------------

async function onEnrollSegment(audio, seconds) {
  await ensureSpeaker();
  if (seconds < 1.2) return;
  // Uzun parcalari 5 saniyelik dilimlere bol: duraksamadan okuyan biri de yeterli ornek versin
  const CHUNK = 3 * SAMPLE_RATE; // komutlarin uzunluguna yakin dilimler
  const pieces = [];
  for (let start = 0; start < audio.length; start += CHUNK) {
    const piece = audio.subarray(start, Math.min(audio.length, start + CHUNK));
    if (piece.length >= 1.2 * SAMPLE_RATE) pieces.push(piece);
  }
  for (const piece of pieces) state.enroll.embeds.push(await embed(ort, state.speakerSession, piece));
  state.enroll.seconds += seconds;
  const target = state.enroll.target || ENROLL_SECONDS;
  const pct = Math.min(100, (state.enroll.seconds / target) * 100);
  $('enroll-bar').style.width = `${pct}%`;
  $('enroll-status').textContent = `Güzel, devam et. ${Math.round(pct)}%`;
  if (state.enroll.seconds >= target && state.enroll.embeds.length >= 2) finishEnroll();
}

function finishEnroll() {
  const embeds = state.enroll.embeds;
  state.profile = meanProfile(embeds);
  // Esigi kisiye gore ayarla: her parcayi, kendisi haric profille karsilastir
  let min = 1;
  for (let i = 0; i < embeds.length; i++) {
    const rest = meanProfile(embeds.filter((_, j) => j !== i));
    min = Math.min(min, cosine(embeds[i], rest));
  }
  state.threshold = Math.max(0.55, Math.min(MAX_AUTO_THRESHOLD, min - 0.1));
  state.quickEnroll = false;
  store.set('profile', JSON.stringify(Array.from(state.profile)));
  store.set('threshold', String(state.threshold));
  state.mode = 'idle';
  state.vad.pause();
  state.running = false;
  $('enroll-start').disabled = false;
  show('main');
  setOrb('off', 'Sesin kaydedildi. Başlatmak için dokun');
}

$('enroll-start').addEventListener('click', async () => {
  const btn = $('enroll-start');
  btn.disabled = true;
  $('enroll-status').textContent = 'Hazırlanıyor...';
  try {
    await ensureEngine();
    state.enroll = { embeds: [], seconds: 0, target: state.quickEnroll ? QUICK_ENROLL_SECONDS : ENROLL_SECONDS };
    $('enroll-bar').style.width = '0%';
    state.mode = 'enroll';
    await state.vad.start();
    state.running = true;
    $('enroll-status').textContent = 'Dinliyorum, metni oku.';
  } catch (err) {
    btn.disabled = false;
    $('enroll-status').textContent = micError(err);
  }
});

function micError(err) {
  if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) return 'Mikrofon izni verilmedi. Safari ayarlarından bu site için mikrofona izin ver.';
  if (err && err.name === 'NotFoundError') return 'Mikrofon bulunamadı.';
  return `Başlatılamadı: ${err?.message || err}`;
}

// ---- Dinleme -------------------------------------------------------------

async function start() {
  setOrb('loading', 'Hazırlanıyor...');
  unlockSpeech();
  loadScreens();
  try {
    await ensureEngine();
    state.mode = 'listen';
    await state.vad.start();
    watchCtx();
    state.lastFrameAt = Date.now();
    micGuard.reset();
    state.running = true;
    state.listenSince = Date.now();
    setDiag({ mic: micText() });
    await keepAwake();
    setOrb('listening', listeningText());
  } catch (err) {
    state.mode = 'idle';
    setOrb('off', micError(err));
  }
}

function stop() {
  state.mode = 'idle';
  state.running = false;
  state.activeUntil = 0;
  state.vad?.pause();
  micGuard.reset();
  setDiag({ mic: 'kapalı' });
  mouth.cancel();
  state.wakeLock?.release?.().catch(() => {});
  state.wakeLock = null;
  setOrb('off', 'Durduruldu. Başlatmak için dokun');
}

$('orb').addEventListener('click', () => {
  if (state.speaking) return hush(); // okurken dokunmak yalnizca susturur
  // Mikrofon olmusse dokunus dinlemeyi geri acar (durdurmaz)
  if (state.running && state.mode === 'listen' && micGuard.state.down) return $('mic-revive').click();
  return state.running && state.mode === 'listen' ? stop() : start();
});
document.addEventListener('keydown', (e) => {
  if (!state.speaking) return;
  if (e.key === 'Escape' || (e.key === ' ' && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target?.tagName || ''))) {
    e.preventDefault();
    hush();
  }
});

async function keepAwake() {
  try {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    if (state.wakeLock && !state.wakeLock.released) return;
    state.wakeLock = await navigator.wakeLock.request('screen');
    // Sistem kilidi birakirsa (pil tasarrufu, sekme degisimi) dinleme surerken yeniden iste
    state.wakeLock.addEventListener?.('release', () => { if (state.running) setTimeout(keepAwake, 1000); });
  } catch { /* desteklenmiyorsa ekran kendi kapanir */ }
}

/** iOS arka planda ya da kilit ekraninda mikrofonu keser; sayfa geri gelince dinlemeyi yeniden baslatir. */
function revive() {
  if (document.visibilityState !== 'visible' || !state.running || state.mode !== 'listen') return;
  keepAwake();
  guardSoon(); // dinleme bekcisi olcer; olduyse durdurup yeniden kurar (start() tek basina ise yaramaz)
}
document.addEventListener('visibilitychange', revive);
window.addEventListener('pageshow', revive);
window.addEventListener('focus', revive);

// ---- Pencereler ve ekranlar ---------------------------------------------

/** Birden cok ekrani okumak icin izin ister (Chrome/Edge masaustu). Dokunma aninda cagrilmali. */
async function loadScreens() {
  if (!('getScreenDetails' in window)) return;
  try {
    const details = await window.getScreenDetails();
    state.screens = details;
    details.addEventListener?.('screenschange', updateScreenInfo);
  } catch { /* izin verilmedi: tek ekran kullanilir */ }
  updateScreenInfo();
}

/** Ekranlar soldan saga 1, 2, 3 diye siralanir. */
function screenList() {
  const list = state.screens?.screens?.length ? [...state.screens.screens] : [window.screen];
  return list.sort((a, b) => (a.availLeft ?? a.left ?? 0) - (b.availLeft ?? b.left ?? 0));
}

function updateScreenInfo() {
  const n = screenList().length;
  const el = $('set-screens-info');
  if (el) el.textContent = state.screens ? `${n} ekran görüyorum.` : 'Ekran izni verilmedi, yalnızca bu ekranı görüyorum.';
}

function placeRect(s, place) {
  const L = s.availLeft ?? 0, T = s.availTop ?? 0, W = s.availWidth, H = s.availHeight;
  const hw = Math.floor(W / 2), hh = Math.floor(H / 2);
  const r = {
    tam: [L, T, W, H], sol: [L, T, hw, H], sag: [L + hw, T, W - hw, H], ust: [L, T, W, hh], alt: [L, T + hh, W, H - hh],
    'sol-ust': [L, T, hw, hh], 'sag-ust': [L + hw, T, W - hw, hh], 'sol-alt': [L, T + hh, hw, H - hh], 'sag-alt': [L + hw, T + hh, W - hw, H - hh],
  }[place] || [L, T, W, H];
  return { left: r[0], top: r[1], width: r[2], height: r[3] };
}

function runActions(actions) {
  const screens = screenList();
  for (const a of actions) {
    if (a.type === 'settings') { $('open-settings').click(); continue; }
    if (a.type === 'panel') {
      const slot = slotFrom(a.slot);
      const type = contentFrom(a.content);
      if (panels && slot && type) panels.set(slot, type, a.url);
      continue;
    }
    if (a.type === 'trendyol') {
      panels?.refresh('trendyol');
      continue;
    }
    if (a.type === 'dev') {
      panels?.refresh('gelistirme');
      continue;
    }
    if (a.type === 'speak') continue; // "detay ver": sinirsiz okuma isareti (sendToBrain'de)
    if (a.type === 'bridge') {
      bridge.onAction(a);
      continue;
    }
    if (a.type === 'browser') {
      browserUi.onAction(a);
      continue;
    }
    if (a.type === 'report') {
      openReport(a.id, a.source);
      continue;
    }
    if (a.type === 'close') {
      state.windows = state.windows.filter((w) => {
        if (a.screen !== 'all' && w.screen !== a.screen) return !w.win.closed;
        try { w.win.close(); } catch { /* zaten kapali */ }
        return false;
      });
      continue;
    }
    if (a.type !== 'open') continue;
    const idx = Math.min(screens.length, a.screen) - 1;
    const r = placeRect(screens[idx], a.place);
    const name = `nerv-${a.screen}-${a.place}`;
    // Ayni yere daha once acilan pencere varsa onun yerine gecsin
    state.windows = state.windows.filter((w) => {
      if (w.name !== name) return !w.win.closed;
      try { w.win.close(); } catch { /* yok */ }
      return false;
    });
    const win = window.open(a.url, name, `popup=yes,left=${r.left},top=${r.top},width=${r.width},height=${r.height}`);
    if (!win) {
      log('err', 'Pencere açılamadı: tarayıcı açılır pencereleri engelledi. Adres çubuğundaki simgeden bu site için "her zaman izin ver" seç.');
      continue;
    }
    state.windows.push({ win, name, screen: a.screen });
    log('note', `Açıldı: ${new URL(a.url).hostname} (ekran ${idx + 1}, ${a.place})`);
  }
}

$('set-screens').addEventListener('click', () => loadScreens());

// ---- Konusma (agiz) ------------------------------------------------------

const mouth = createMouth({
  fetchTts: (text, voice) => fetch('/api/tts', {
    method: 'POST',
    headers: { authorization: `Bearer ${state.password}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text, voice }),
  }),
  log,
  onBlocked: () => showSpeakBar(),
  onStarted: () => { const b = $('speak-bar'); if (b) b.hidden = true; },
  onFallback: (msg) => { $('set-tts-info') && ($('set-tts-info').textContent = `Doğal ses kullanılamadı, cihaz sesine geçildi: ${msg}`); },
});
mouth.configure({ rate: Number(store.get('rate')) || 1, deviceVoice: store.get('deviceVoice') || '' });

/** Sunucudaki dogal ses ayarini okur. */
let ttsInfo = null;
let ttsLoadError = '';
async function loadTts() {
  try {
    ttsInfo = await api('/api/tts');
    ttsLoadError = '';
    mouth.configure({ cloud: ttsInfo.provider !== 'cihaz' && ttsInfo.hasKey, voice: ttsInfo.voice });
  } catch (err) { ttsLoadError = err?.message || 'bağlantı yok'; /* cihaz sesi kalir */ }
}

/** iPhone: mikrofon acikken de sesin hoparlorden cikmasi icin ses oturumunu ayarla. */
let audioSessionSet = false;
function setAudioSession() {
  if (audioSessionSet || state.vad) return; // mikrofon acildiktan sonra degistirme
  audioSessionSet = true;
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* desteklenmiyor */ }
}

/** iOS sesi yalnizca dokunus aninda acar: audio ogesinin ve konusma motorunun kilidini ac. */
function unlockSpeech() {
  setAudioSession();
  mouth.unlock();
}

let talkGen = 0;
/**
 * Bir konusma baslatir: cumleler geldikce eklenir (akis), sirayla okunur.
 * Yeni konusma, susturma ya da Adil'in sozu kesmesi eskisini durdurur.
 */
function startTalk({ force = false, onFirstAudio = null } = {}) {
  mouth.cancel();
  const my = ++talkGen;
  const parts = [];
  state.speechParts = parts;
  state.speechIdx = 0;
  state.barge?.reset();
  state.speaking = true;
  state.speakingSince = Date.now();
  setDiag({ mic: micText() });
  setOrb('speaking', 'Konuşuyorum');
  let ended = false;
  let wake = null;
  const done = (async () => {
    let i = 0;
    for (;;) {
      if (my !== talkGen) return;
      if (i >= parts.length) {
        if (ended) break;
        await new Promise((r) => { wake = r; });
        continue;
      }
      if (!force && state.mode !== 'listen') break;
      state.speechIdx = i + 1;
      mouth.prefetch(parts[i + 1]); // sonraki cumle bu okunurken hazirlansin
      if (i === 0 && onFirstAudio) mouth.onStart(onFirstAudio);
      const started = mouth.say(parts[i++]);
      const r = await started;
      // iOS sesi engelledi: kalan cumleleri bekleyip sagir kalma; "Sesli oku" cubugu cikti
      if (r === 'cancelled' || r === 'blocked') break;
    }
    if (my !== talkGen) return;
    state.speaking = false;
    state.speakingEndedAt = Date.now();
    setDiag({ mic: micText() });
    setTimeout(() => setDiag({ mic: micText() }), 1100);
  })();
  return {
    add(text) {
      // Yol, dosya adi, komut, kimlik, adres sesli okunmaz; tarihler dogal okunur
      for (const p of splitSentences(forVoice(text))) if (/[\p{L}\d]/u.test(p)) parts.push(p);
      mouth.prefetch(parts[0]);
      wake?.();
    },
    end() { ended = true; wake?.(); },
    done,
  };
}

let lastSpoken = '';
/** iOS sesi engelledi: gorunur "Sesli oku" dugmesi; bir dokunus hem bu cevabi okur hem sonrakiler icin sesi acar. */
function showSpeakBar() {
  const bar = $('speak-bar');
  if (!bar || !lastSpoken) return;
  bar.hidden = false;
}
$('speak-bar-play')?.addEventListener('click', () => {
  $('speak-bar').hidden = true;
  unlockSpeech();
  if (lastSpoken) speak(lastSpoken, { force: true });
});
$('speak-bar-x')?.addEventListener('click', () => { $('speak-bar').hidden = true; });

function speak(text, { force = false } = {}) {
  lastSpoken = String(text || '').slice(0, 1500);
  const t = startTalk({ force });
  t.add(text);
  t.end();
  return t.done;
}

/** Ayarlar: ses kaynagi, ses secimi ve hiz. */
function fillVoices() {
  const prov = $('set-tts-provider').value;
  const sel = $('set-tts-voice');
  const add = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; sel.append(o); };
  sel.replaceChildren();
  $('set-tts-key-wrap').hidden = prov === 'cihaz';
  $('set-tts-region-wrap').hidden = prov !== 'azure';
  $('set-edge-hint').hidden = true;
  if (prov === 'cihaz') {
    const list = mouth.deviceVoices();
    if (!list.length) add('', 'Türkçe ses bulunamadı (varsayılan)');
    for (const v of list) add(v.name, v.name);
    sel.value = mouth.deviceVoice?.name || '';
    // Dogal cihaz sesi yoksa (Chrome vb.) masaustunde Edge oner; iPhone icin aciklama yukarida
    const natural = list.some((v) => /natural|premium|enhanced|geli[sş]mi[sş]/i.test(v.name));
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    $('set-edge-hint').hidden = natural || ios || /Edg\//.test(navigator.userAgent);
    return;
  }
  const p = ttsInfo?.providers?.[prov];
  if (!p) {
    // Ses listesi sunucudan gelir; gelmediyse bir kez daha iste, yine yoksa nedenini yaz (sessizce bos kalmasin)
    add('', 'Ses listesi yükleniyor…');
    if (!fillVoices.retrying) {
      fillVoices.retrying = true;
      loadTts().then(() => {
        fillVoices.retrying = false;
        if ($('set-tts-provider').value !== prov) return;
        if (ttsInfo?.providers?.[prov]) return fillVoices();
        sel.replaceChildren();
        add('', 'Ses listesi gelmedi');
        $('set-tts-info').textContent = ttsInfo
          ? 'Sunucu bu sağlayıcıyı tanımıyor; sayfayı tamamen kapatıp yeniden aç (eski sürüm açık kalmış olabilir).'
          : `Ses listesi sunucudan alınamadı (${ttsLoadError || 'bağlantı yok'}). Sayfayı yenileyip tekrar dene.`;
      });
    }
    return;
  }
  for (const v of p.voices) add(v.id, v.label);
  if (ttsInfo?.provider === prov) sel.value = ttsInfo.voice;
  $('set-tts-key').placeholder = ttsInfo?.provider === prov && ttsInfo.hasKey ? 'Kayıtlı (değiştirmek için yenisini yaz)' : 'Anahtarı yapıştır';
}
async function showTts(msg) {
  await loadTts();
  if (ttsInfo) {
    $('set-tts-provider').value = ttsInfo.provider;
    $('set-tts-region').value = ttsInfo.region || '';
  }
  fillVoices();
  $('set-rate').value = String(mouth.config.rate);
  $('set-rate-val').textContent = `${mouth.config.rate.toFixed(2)}×`;
  const u = ttsInfo?.usage;
  const line = !ttsInfo ? '' : ttsInfo.provider === 'cihaz'
    ? `Şu an cihaz sesi: ${mouth.deviceVoice?.name || 'varsayılan'}.`
    : `${ttsInfo.providers[ttsInfo.provider].name} · bu ay ${u.chars.toLocaleString('tr-TR')} / ${ttsInfo.cap.toLocaleString('tr-TR')} karakter (önbellekten ${u.cached}).${ttsInfo.hasKey ? '' : ' Anahtar girilmedi.'}`;
  $('set-tts-info').textContent = [msg, line, ttsInfo?.lastError ? `Son hata: ${ttsInfo.lastError}` : ''].filter(Boolean).join(' ');
}
async function saveTts() {
  const provider = $('set-tts-provider').value;
  if (provider === 'cihaz') {
    store.set('deviceVoice', $('set-tts-voice').value);
    mouth.configure({ deviceVoice: $('set-tts-voice').value });
  }
  await api('/api/tts/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider, key: $('set-tts-key').value, region: $('set-tts-region').value, voice: $('set-tts-voice').value }) });
  $('set-tts-key').value = '';
  mouth.resetBackoff();
}
$('set-tts-provider').addEventListener('change', fillVoices);
$('set-rate').addEventListener('input', (e) => {
  const rate = Number(e.target.value);
  prefs.set('rate', rate);
  $('set-rate-val').textContent = `${rate.toFixed(2)}×`;
});
if ($('set-answer-length')) {
  $('set-answer-length').value = state.answerLength;
  $('set-answer-length').addEventListener('change', (e) => prefs.set('answerLength', e.target.value));
}
$('set-tts-save').addEventListener('click', async () => {
  try { await saveTts(); await showTts('Kaydedildi.'); } catch (err) { $('set-tts-info').textContent = err.message; }
});
$('set-voice-test').addEventListener('click', async () => {
  unlockSpeech(); // dokunus aninda: iPhone ses kilidi
  try { await saveTts(); await showTts(); } catch (err) { $('set-tts-info').textContent = err.message; return; }
  speak('Merhaba Adil, ben Nerv. Sesim artık böyle; beğenmezsen başka bir ses seçebilirsin.', { force: true });
});

// ---- Ayarlar -------------------------------------------------------------

// ---- Gundem --------------------------------------------------------------

let agendaItems = [];
async function loadAgenda() {
  $('agenda-status').textContent = 'Gündem yükleniyor...';
  $('agenda-list').replaceChildren();
  $('agenda-read').disabled = true;
  try {
    const a = await api('/api/agenda');
    if (a.pending) {
      $('agenda-status').textContent = 'Gündem hazırlanıyor, birkaç saniye sonra tekrar bakıyorum...';
      setTimeout(() => { if (!$('view-agenda').hidden) loadAgenda(); }, 15000);
      return;
    }
    agendaItems = a.items || [];
    $('agenda-status').textContent = `${a.day} · ${new Date(a.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} itibarıyla`;
    for (const it of agendaItems) {
      const li = document.createElement('li');
      li.textContent = it.text;
      if (it.source) {
        const s = document.createElement('small');
        s.textContent = ` ${it.source}`;
        li.append(s);
      }
      $('agenda-list').append(li);
    }
    $('agenda-read').disabled = !agendaItems.length;
  } catch (err) {
    $('agenda-status').textContent = err.message;
  }
}

$('close-agenda').addEventListener('click', () => { mouth.cancel(); show('main'); });
$('close-report').addEventListener('click', () => { mouth.cancel(); show('main'); });
$('report-read').addEventListener('click', () => {
  unlockSpeech();
  speak(reportSummary || $('report-body').textContent.slice(0, 1500), { force: true });
});
$('agenda-read').addEventListener('click', () => {
  unlockSpeech();
  speak(`Bugünün gündemi. ${agendaItems.map((it, i) => `${i + 1}. ${it.text}`).join(' ')}`, { force: true });
});

async function showSpend() {
  try {
    const s = (await api('/api/status')).spend;
    if (s) $('set-spend').textContent = `Bu ay (${s.month}) tahmini Claude harcaması: ${s.total.toFixed(2)} $ / ${s.cap} $ · web araması: ${s.search.toFixed(2)} $ / ${s.searchCap} $ (${s.searches} arama)`;
  } catch { /* gosterilemedi */ }
}

/** Ayarlar: Google Drive raporlari. Sirlar yalnizca gonderilir, hicbir zaman geri okunmaz. */
async function showDrive(msg) {
  try {
    const s = await api('/api/drive');
    const when = s.lastCheck ? ` Son kontrol: ${new Date(s.lastCheck).toLocaleString('tr-TR')}, ${s.files} dosya.` : '';
    const line = !s.hasClient ? 'Ayarlanmadı.' : !s.connected ? 'İstemci kayıtlı, Google ile bağlanılmadı.' : `Bağlı · klasör: ${s.folderName}.${when}`;
    $('set-drive-info').textContent = [msg, line, s.lastError ? `Son hata: ${s.lastError}` : ''].filter(Boolean).join(' ');
    $('set-drive-folder').value = s.folderName;
    $('set-drive-id').placeholder = s.hasClient ? 'Kayıtlı (değiştirmek için yeni kimliği yaz)' : '....apps.googleusercontent.com';
    $('set-drive-connect').hidden = !s.hasClient;
    $('set-drive-connect').textContent = s.connected ? 'Google ile yeniden bağlan' : 'Google ile bağlan';
    $('set-drive-check').hidden = !s.connected;
    $('set-drive-off').hidden = !s.hasClient;
  } catch (err) {
    $('set-drive-info').textContent = err.message;
  }
}
$('set-drive-save').addEventListener('click', async () => {
  try {
    await api('/api/drive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientId: $('set-drive-id').value, clientSecret: $('set-drive-secret').value, folderName: $('set-drive-folder').value, refreshToken: $('set-drive-refresh').value }) });
    for (const id of ['set-drive-id', 'set-drive-secret', 'set-drive-refresh']) $(id).value = '';
    showDrive('Kaydedildi.');
  } catch (err) {
    $('set-drive-info').textContent = err.message;
  }
});
$('set-drive-connect').addEventListener('click', async () => {
  // Pencereyi tiklamayla hemen ac (tarayici engellemesin), adresi sonra ver
  const win = window.open('about:blank', 'nerv-google');
  try {
    const { url } = await api('/api/drive/connect', { method: 'POST' });
    if (win) win.location.href = url;
    else location.href = url;
    $('set-drive-info').textContent = 'Google penceresinde hesabını seç ve izin ver, sonra buraya dön.';
  } catch (err) {
    win?.close();
    $('set-drive-info').textContent = err.message;
  }
});
$('set-drive-check').addEventListener('click', async () => {
  $('set-drive-info').textContent = 'Kontrol ediliyor...';
  try {
    const r = await api('/api/drive/check', { method: 'POST', timeoutMs: 120000 });
    showDrive(r.busy ? 'Başka bir kontrol sürüyor.' : r.changed.length ? `${r.changed.length} rapor değişmiş.` : 'Değişiklik yok.');
    panels?.refresh('raporlar');
  } catch (err) {
    showDrive(err.message);
  }
});
$('set-drive-off').addEventListener('click', async () => {
  if (!confirm('Drive bağlantısı ve kayıtlı Google bilgileri silinsin mi? Google tarafındaki izin de geri alınır.')) return;
  try {
    await api('/api/drive', { method: 'DELETE' });
    showDrive('Kaldırıldı.');
  } catch (err) {
    $('set-drive-info').textContent = err.message;
  }
});
window.addEventListener('focus', () => { if (!$('view-settings').hidden) showDrive(); });

/** Ayarlar: kalici hafiza ("Adil hakkinda"). Icerik yalnizca Adil'in girdigi bilgilerdir. */
const kbUi = { editing: null, kinds: {} };
const jsonBody = (o) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
function kbEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function kbResetForm() {
  kbUi.editing = null;
  $('set-kb-title').value = '';
  $('set-kb-text').value = '';
  $('set-kb-add').textContent = 'Ekle';
  $('set-kb-cancel').hidden = true;
}
async function showKb(msg) {
  try {
    const s = await api('/api/kb');
    kbUi.kinds = s.kinds;
    const sel = $('set-kb-kind');
    if (!sel.options.length) for (const [k, v] of Object.entries(s.kinds)) { const o = kbEl('option', '', v); o.value = k; sel.append(o); }
    $('set-kb-drive').checked = s.settings.useDrive;
    if ($('set-kb-groq')) $('set-kb-groq').checked = s.settings.toGroq;
    const size = s.items.length || s.docs.length ? `${s.items.length} kayıt, ${s.docs.length} belge · yaklaşık ${s.stats.approxTokens.toLocaleString('tr-TR')} token${s.stats.retrieval ? ' (uzun belgelerin yalnızca ilgili kısımları gönderilir)' : ''}.` : 'Henüz bilgi yok.';
    $('set-kb-info').textContent = [msg, size].filter(Boolean).join(' ');
    const list = [];
    for (const [kind, label] of Object.entries(s.kinds)) {
      const items = s.items.filter((i) => i.kind === kind);
      if (!items.length) continue;
      list.push(kbEl('li', 'kb-kind', label));
      for (const i of items) list.push(kbRow(i.title, i.text, () => {
        kbUi.editing = i.id;
        $('set-kb-kind').value = i.kind;
        $('set-kb-title').value = i.title;
        $('set-kb-text').value = i.text;
        $('set-kb-add').textContent = 'Kaydet';
        $('set-kb-cancel').hidden = false;
        $('set-kb-title').focus();
      }, i.id));
    }
    if (s.docs.length) {
      list.push(kbEl('li', 'kb-kind', 'Belgeler'));
      for (const d of s.docs) list.push(kbRow(`${d.title} (${d.chars.toLocaleString('tr-TR')} karakter)`, d.summary, async () => {
        const full = await api(`/api/kb/doc/${d.id}`);
        $('set-kb-doc-box').open = true;
        $('set-kb-doc-title').value = full.title;
        $('set-kb-doc-text').value = full.text;
        $('set-kb-doc-add').textContent = 'Belgeyi kaydet';
        kbUi.editingDoc = d.id;
      }, d.id));
    }
    $('set-kb-list').replaceChildren(...list);
  } catch (err) {
    $('set-kb-info').textContent = err.message;
  }
}
function kbRow(title, text, onEdit, id) {
  const li = kbEl('li');
  const edit = kbEl('button', 'link mini-btn', 'Düzenle');
  edit.addEventListener('click', () => Promise.resolve().then(onEdit).catch((e) => { $('set-kb-info').textContent = e.message; }));
  const del = kbEl('button', 'link mini-btn', 'Sil');
  del.addEventListener('click', async () => {
    if (!confirm(`"${title}" silinsin mi?`)) return;
    try { await api(`/api/kb/${id}`, { method: 'DELETE' }); showKb('Silindi.'); panels?.refresh('hafiza'); } catch (e) { $('set-kb-info').textContent = e.message; }
  });
  li.append(kbEl('b', '', title), edit, del, kbEl('div', 'kb-text', text));
  return li;
}
$('set-kb-add').addEventListener('click', async () => {
  const body = { kind: $('set-kb-kind').value, title: $('set-kb-title').value, text: $('set-kb-text').value };
  try {
    if (kbUi.editing) await api(`/api/kb/${kbUi.editing}`, { method: 'PUT', ...jsonBody(body) });
    else await api('/api/kb', { method: 'POST', ...jsonBody(body) });
    const was = kbUi.editing;
    kbResetForm();
    showKb(was ? 'Kaydedildi.' : 'Eklendi.');
    panels?.refresh('hafiza');
  } catch (err) {
    $('set-kb-info').textContent = err.message;
  }
});
$('set-kb-cancel').addEventListener('click', kbResetForm);
$('set-kb-doc-add').addEventListener('click', async () => {
  const btn = $('set-kb-doc-add');
  const body = { title: $('set-kb-doc-title').value, text: $('set-kb-doc-text').value };
  btn.disabled = true;
  $('set-kb-info').textContent = 'Belge ekleniyor, uzunsa özetleniyor...';
  try {
    if (kbUi.editingDoc) await api(`/api/kb/${kbUi.editingDoc}`, { method: 'PUT', timeoutMs: 120000, ...jsonBody(body) });
    else await api('/api/kb/doc', { method: 'POST', timeoutMs: 120000, ...jsonBody(body) });
    const was = kbUi.editingDoc;
    kbUi.editingDoc = null;
    $('set-kb-doc-title').value = '';
    $('set-kb-doc-text').value = '';
    btn.textContent = 'Belgeyi ekle';
    $('set-kb-doc-box').open = false;
    showKb(was ? 'Belge kaydedildi.' : 'Belge eklendi.');
    panels?.refresh('hafiza');
  } catch (err) {
    $('set-kb-info').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});
$('set-kb-drive').addEventListener('change', async (e) => {
  try { await api('/api/kb/settings', { method: 'POST', ...jsonBody({ useDrive: e.target.checked }) }); showKb('Kaydedildi.'); } catch (err) { $('set-kb-info').textContent = err.message; }
});
$('set-kb-groq').addEventListener('change', async (e) => {
  if (e.target.checked && !confirm('Claude bütçesi dolduğunda hafızadaki kişisel bilgiler ücretsiz modele (Groq) de gönderilsin mi?')) { e.target.checked = false; return; }
  try { await api('/api/kb/settings', { method: 'POST', ...jsonBody({ toGroq: e.target.checked }) }); showKb('Kaydedildi.'); } catch (err) { $('set-kb-info').textContent = err.message; }
});
$('set-kb-export').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/kb/export', { headers: { authorization: `Bearer ${state.password}` } });
    if (!res.ok) throw new Error('Dışa aktarılamadı.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'nerv-hafiza.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (err) {
    $('set-kb-info').textContent = err.message;
  }
});
$('set-kb-clear').addEventListener('click', async () => {
  if (!confirm('Hafızadaki bütün kayıtlar ve belgeler kalıcı olarak silinsin mi? Önce "Hepsini dışa aktar" ile yedek alabilirsin.')) return;
  if (!confirm('Bu geri alınamaz. Emin misin?')) return;
  try {
    await api('/api/kb?onay=hepsi', { method: 'DELETE' });
    kbResetForm();
    showKb('Hafıza boşaltıldı.');
    panels?.refresh('hafiza');
  } catch (err) {
    $('set-kb-info').textContent = err.message;
  }
});


/** Ayarlar: eslesen makineler (ev bilgisayari, bulut sunucu...) ve etkin olan. */
async function showPc() {
  try {
    const s = await api('/api/pc');
    $('set-pc-info').textContent = !s.paired ? 'Bağlı makine yok.' : s.devices.length > 1 ? 'Komutlar ve Claude köprüsü "etkin" seçilen makineye gider.' : '';
    $('set-pc-unpair').hidden = !s.paired;
    $('set-pc-devices').replaceChildren(...s.devices.map((d) => {
      const li = document.createElement('li');
      const pick = document.createElement('input');
      pick.type = 'radio';
      pick.name = 'pc-active';
      pick.checked = !!d.active;
      pick.title = 'Etkin makine';
      pick.addEventListener('change', async () => { try { await api('/api/pc/active', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.id }) }); } catch (err) { $('set-pc-info').textContent = err.message; } showPc(); bridge.showSettings(); panels?.refresh('kopru'); panels?.refresh('bilgisayar'); });
      const name = document.createElement('span');
      const state = d.seenAt === null ? 'henüz bağlanmadı' : d.online ? 'bağlı' : `son görülme ${new Date(d.seenAt).toLocaleString('tr-TR')}`;
      name.textContent = ` ${d.name} · ${state}${d.bridge?.ready ? ` · köprü klasörü: ${d.bridge.dir}` : ''}${d.active ? ' · etkin' : ''} `;
      const del = document.createElement('button');
      del.className = 'link mini-btn';
      del.textContent = 'Kaldır';
      del.addEventListener('click', async () => {
        if (!confirm(`"${d.name}" bağlantısı kaldırılsın mı? O makine artık komut almaz.`)) return;
        try { await api(`/api/pc?id=${encodeURIComponent(d.id)}`, { method: 'DELETE' }); } catch (err) { $('set-pc-info').textContent = err.message; }
        showPc();
      });
      li.append(pick, name, del);
      // Is modu (yazma + onayli komut): makine basina, sifre yeniden girilerek
      const work = document.createElement('div');
      work.className = 'pcwork';
      const wbtn = document.createElement('button');
      wbtn.className = 'link mini-btn';
      wbtn.textContent = d.workMode ? 'İş modunu kapat' : 'İş modunu aç…';
      const wtxt = document.createElement('span');
      wtxt.textContent = d.workMode ? (d.bridge?.work ? ' İŞ MODU AÇIK' : ' İş modu Nerv’de açık, makinede kapalı (node nerv-pc.mjs is-modu ac)') : ' Salt okunur';
      wbtn.addEventListener('click', async () => {
        const setMode = (work, password) => api('/api/pc/mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.id, work, password }) });
        try {
          if (d.workMode) { await setMode(false); return showPc(); }
          if (!confirm(`"${d.name}" için İŞ MODU açılsın mı?

Claude bu makinede çalışma klasörlerinde dosya oluşturup düzenleyebilir. Komut çalıştırma, klasör dışına yazma her seferinde onayına gelir; silme, üzerine yazma, gönderme, yayınlama, ödeme ve sistem işlemleri hatırlanmaz, her seferinde ekrandan onay ister.

Makinede de ayrıca açılmalıdır.`)) return;
          const pw = document.createElement('input');
          pw.type = 'password';
          pw.placeholder = 'Nerv şifren';
          pw.autocomplete = 'current-password';
          const ok = document.createElement('button');
          ok.textContent = 'İş modunu aç';
          ok.addEventListener('click', async () => {
            try { await setMode(true, pw.value); showPc(); } catch (err) { $('set-pc-info').textContent = err.message; }
            pw.value = '';
          });
          work.append(pw, ok);
          pw.focus();
        } catch (err) { $('set-pc-info').textContent = err.message; }
      });
      work.append(wbtn, wtxt);
      // Guven duzeyi: yalnizca burada, "Rahat" icin sifreyle. Ses ya da model degistiremez.
      if (d.workMode) {
        const trust = document.createElement('div');
        trust.className = 'note';
        const relaxed = d.trust === 'rahat';
        trust.textContent = relaxed ? 'Güven düzeyi: RAHAT (komutlar sorulmadan çalışır; silme, gönderme, sistem işleri yine sorulur) ' : 'Güven düzeyi: Dikkatli (komut çalıştırma sorulur) ';
        const tbtn = document.createElement('button');
        tbtn.className = 'link mini-btn';
        tbtn.textContent = relaxed ? 'Dikkatli’ye al' : 'Rahat’a al…';
        const setTrust = (level, password) => api('/api/pc/trust', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.id, level, password }) });
        tbtn.addEventListener('click', async () => {
          try {
            if (relaxed) { await setTrust('dikkatli'); return showPc(); }
            if (!confirm(`"${d.name}" RAHAT güven düzeyine alınsın mı?

Rahat düzeyde Claude komut çalıştırma, paket kurma ve çalışma klasörü dışına yeni dosya yazma işlerini SORMADAN yapar. Onayladığın bir isteği yanlış anlarsa ya da okuduğu bir dosya/web sayfası onu yanıltırsa, bu makinedeki kullanıcının yapabildiği her şeyi yapan bir komut sen görmeden çalışabilir (ör. bozuk paket kurmak, klasörü karıştırmak). Silme ve üzerine yazma, sistem/kayıt defteri/servis/kullanıcı/güvenlik duvarı, ödeme ve sipariş, e-posta ve gönderi, dışarıya yükleme, git push ve yayın, kimlik bilgisi işleri bu düzeyde de HER SEFERİNDE sorulur; kesin yasaklar yasak kalır. İstediğin an Dikkatli'ye dönebilirsin.`)) return;
            const pw = document.createElement('input');
            pw.type = 'password';
            pw.placeholder = 'Nerv şifren';
            pw.autocomplete = 'current-password';
            const ok = document.createElement('button');
            ok.textContent = 'Rahat’a al';
            ok.addEventListener('click', async () => {
              try { await setTrust('rahat', pw.value); showPc(); } catch (err) { $('set-pc-info').textContent = err.message; }
              pw.value = '';
            });
            trust.append(pw, ok);
            pw.focus();
          } catch (err) { $('set-pc-info').textContent = err.message; }
        });
        trust.append(tbtn);
        work.append(trust);
      }
      for (const r of d.rules || []) {
        const rule = document.createElement('div');
        rule.className = 'note';
        rule.textContent = `Hep izinli: ${r} `;
        const x = document.createElement('button');
        x.className = 'link mini-btn';
        x.textContent = 'Sil';
        x.addEventListener('click', async () => { await api(`/api/pc/rules?id=${encodeURIComponent(d.id)}&key=${encodeURIComponent(r)}`, { method: 'DELETE' }).catch((err) => { $('set-pc-info').textContent = err.message; }); showPc(); });
        rule.append(x);
        work.append(rule);
      }
      li.append(work);
      return li;
    }));
    $('set-pc-log').replaceChildren(...s.log.slice().reverse().map((l) => {
      const li = document.createElement('li');
      li.textContent = `${l.t} ${l.pc ? `[${l.pc}] ` : ''}${l.ok ? '✓' : '✗'} ${l.message}`;
      return li;
    }));
  } catch (err) {
    $('set-pc-info').textContent = err.message;
  }
}
$('set-pc-pair').addEventListener('click', async () => {
  try {
    const name = $('set-pc-name').value.trim();
    const { key, device } = await api('/api/pc/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    $('set-pc-key').textContent = key;
    $('set-pc-key').hidden = false;
    await showPc();
    $('set-pc-info').textContent = `"${device.name}" için anahtar: kur.bat sorduğunda yapıştır. Bir daha gösterilmez. Aynı adla yeniden oluşturursan o makinenin eski anahtarı geçersiz olur.`;
  } catch (err) {
    $('set-pc-info').textContent = err.message;
  }
});
$('set-pc-unpair').addEventListener('click', async () => {
  if (!confirm('Tüm makinelerin bağlantısı kaldırılsın mı? Hiçbiri artık komut almaz.')) return;
  try {
    await api('/api/pc', { method: 'DELETE' });
    $('set-pc-key').hidden = true;
  } catch (err) {
    $('set-pc-info').textContent = err.message;
  }
  showPc();
});

$('open-settings').addEventListener('click', () => {
  notifyUi.renderSettings().catch(() => {});
  showSpend();
  showPc();
  bridge.showSettings();
  showDrive();
  showTts();
  showKb();
  trendyol.showSettings();
  $('set-journal').checked = state.journal;
  $('set-barge').checked = state.bargeIn;
  $('set-barge-level').value = state.bargeLevel;
  showBargeInfo();
  $('set-headphones').checked = state.headphones;
  $('set-nowake').checked = state.noWake;
  suggestHeadphones();
  $('set-onlyme').checked = state.onlyMe;
  $('set-threshold').value = String(state.threshold);
  $('set-threshold-val').textContent = state.threshold.toFixed(2);
  show('settings');
});
$('close-settings').addEventListener('click', () => show('main'));
$('set-journal').addEventListener('change', (e) => {
  prefs.set('journal', e.target.checked);
});
function showBargeInfo() {
  $('set-barge-enroll').hidden = !!state.profile;
  $('set-barge-info').textContent = state.profile
    ? "Sesin tanıtılmış: Nerv'i yalnızca senin sesin keser."
    : 'Sesin tanıtılmadığı için Nerv okurken mikrofonu dinlemez; susturmak için küreye dokun ya da Esc/boşluk tuşuna bas.';
}
$('set-barge-level').addEventListener('change', (e) => {
  prefs.set('bargeLevel', e.target.value);
});
$('set-barge-enroll').addEventListener('click', () => $('set-reenroll').click());
$('set-barge').addEventListener('change', (e) => {
  prefs.set('bargeIn', e.target.checked);
});
$('set-onlyme').addEventListener('change', (e) => {
  state.onlyMe = e.target.checked;
  store.set('onlyMe', state.onlyMe ? '1' : '0');
  $('its-me').hidden = true;
  $('score').textContent = '';
  if (state.onlyMe && !state.profile) {
    if (state.running) stop();
    $('enroll-bar').style.width = '0%';
    $('enroll-status').textContent = 'Hazır olduğunda başlat.';
    show('enroll');
  }
});
$('set-threshold').addEventListener('input', (e) => {
  state.threshold = Number(e.target.value);
  $('set-threshold-val').textContent = state.threshold.toFixed(2);
  store.set('threshold', String(state.threshold));
});
$('set-reenroll').addEventListener('click', () => {
  if (state.running) stop();
  $('enroll-bar').style.width = '0%';
  $('enroll-status').textContent = 'Hazır olduğunda başlat.';
  show('enroll');
});
$('set-clear').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1';
    btn.textContent = 'Emin misin? Silmek için tekrar dokun';
    setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Sohbet geçmişini sil'; }, 4000);
    return;
  }
  btn.dataset.armed = '';
  try {
    await api('/api/memory', { method: 'DELETE' });
    $('log').replaceChildren();
    btn.textContent = 'Sohbet geçmişi silindi';
  } catch (err) {
    btn.textContent = err.message;
  }
  setTimeout(() => { btn.textContent = 'Sohbet geçmişini sil'; }, 2500);
});
$('set-logout').addEventListener('click', () => {
  if (state.running) stop();
  store.del('pass');
  state.password = '';
  showAuth('login');
});

// ---- Nerv 1.0: tercihler (cihazlar arasi), tema, arama, rehber, durum satiri ----------------

/** Esitlenen bir tercihi sayfaya uygular (yerelde de saklar). Cihaza ozel olanlar burada yok. */
function applyPref(key, v) {
  const b = (x) => (x ? '1' : '0');
  if (key === 'theme') store.set('theme', applyTheme(v));
  else if (key === 'journal') { state.journal = !!v; store.set('journal', b(v)); }
  else if (key === 'bargeIn') { state.bargeIn = !!v; store.set('bargeIn', b(v)); }
  else if (key === 'bargeLevel') { state.bargeLevel = v; state.barge = null; store.set('bargeLevel', v); }
  else if (key === 'noWake') { state.noWake = !!v; store.set('noWake', b(v)); if (state.running && !state.speaking) setOrb('listening', listeningText()); }
  else if (key === 'endPace') { state.endPace = v; store.set('endPace', v); state.redemption = -1; applyEndSilence(); }
  else if (key === 'tone') { state.tone = !!v; store.set('tone', b(v)); }
  else if (key === 'hideEmpty') { document.body.classList.toggle('hide-empty', !!v); store.set('hideEmpty', b(v)); }
  else if (key === 'rate') { store.set('rate', String(v)); mouth.configure({ rate: v }); }
  else if (key === 'answerLength') { state.answerLength = v; store.set('answerLength', v); if ($('set-answer-length')) $('set-answer-length').value = v; setBridgeLength(v); }
}
const prefs = createPrefs({ api, apply: applyPref });
const search = initSettingsSearch($);
showVersion($, store);
let stateLine = null;

/** Giristen sonra bir kez: diger cihazlardaki secimler, durum satiri, ilk acilis rehberi. */
async function afterAuthShell() {
  await prefs.pull();
  stateLine ||= startStateLine($, api);
  runOnboarding({
    $, api, store, prefs,
    theme: () => document.documentElement.dataset.theme,
    voiceOptions: (sel) => {
      const list = mouth.deviceVoices();
      if (!list.length) sel.append(Object.assign(document.createElement('option'), { value: '', textContent: 'Cihazın varsayılan sesi' }));
      for (const v of list) sel.append(Object.assign(document.createElement('option'), { value: v.name, textContent: v.name }));
      sel.value = mouth.deviceVoice?.name || '';
    },
    saveVoice: (name) => { store.set('deviceVoice', name); mouth.configure({ deviceVoice: name }); },
    voiceTest: () => { unlockSpeech(); speak('Merhaba, ben Nerv. Sesim böyle; istersen başka bir ses seç.', { force: true }); },
  });
}

$('set-end-pace').addEventListener('change', (e) => prefs.set('endPace', e.target.value));
$('set-safe').addEventListener('change', (e) => setSafe(e.target.checked));
$('safe-hint-on').addEventListener('click', () => setSafe(true));
$('safe-hint-x').addEventListener('click', hideSafeHint);
$('set-tone').addEventListener('change', (e) => { prefs.set('tone', e.target.checked); if (e.target.checked) heardTone(); });
$('set-hide-empty').addEventListener('change', (e) => prefs.set('hideEmpty', e.target.checked));
$('open-settings').addEventListener('click', () => {
  search.reset();
  $('set-end-pace').value = state.endPace;
  $('set-safe').checked = state.safe;
  $('set-tone').checked = state.tone;
  $('set-hide-empty').checked = document.body.classList.contains('hide-empty');
  themeCards($('set-themes'), document.documentElement.dataset.theme, (id) => prefs.set('theme', id));
  showHelperUpdate($, api);
});

boot();

// ---- Araya girme ve uyandirma ayarlari ----------------------------------------

/** Ana ekran: ses profili yoksa ve kulaklik modu kapaliysa tek dokunusluk kisa ses tanitma onerisi. */
function showQuickEnroll() {
  $('quick-enroll').hidden = !!state.profile || state.headphones || state.onlyMe;
}
$('quick-enroll').addEventListener('click', () => {
  if (state.running) stop();
  state.quickEnroll = true;
  $('enroll-bar').style.width = '0%';
  $('enroll-status').textContent = '15 saniye kadar doğal konuş ya da metni oku; bitince Nerv seni konuşarak kesebilmen için tanır.';
  show('enroll');
});
setInterval(showQuickEnroll, 2000);
showQuickEnroll();

/** Cikis aygiti kulaklik gibi gorunuyorsa kulaklik modunu oner (etiketler mikrofon izninden sonra gelir). */
async function suggestHeadphones() {
  const hint = $('set-headphones-hint');
  hint.textContent = '';
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const hp = list.find((d) => (d.kind === 'audiooutput' || d.kind === 'audioinput') && /kulakl|headphone|headset|earbud|earphone|airpods|buds|hands-?free/i.test(d.label));
    if (hp && !state.headphones) hint.textContent = `Kulaklık algılandı (${hp.label}): bu modu açabilirsin.`;
  } catch { /* desteklenmiyor */ }
}
$('set-headphones').addEventListener('change', (e) => {
  state.headphones = e.target.checked;
  state.barge = null;
  store.set('headphones', state.headphones ? '1' : '0');
  showQuickEnroll();
  suggestHeadphones();
});
$('set-nowake').addEventListener('change', (e) => {
  if (e.target.checked && !confirm('"Nerv" demeden her söz komut sayılsın mı?\n\nAçıkken odadaki başka konuşmalar, televizyon ya da telefon sesi de komut sayılabilir; köprü açıksa bu sözler sunucudaki Claude\'a gidebilir ve iş modunda onay kartı doğurabilir. Anlamsız ya da sana yöneltilmemiş görünen cümleler atlanmaya çalışılır ama garanti değildir. Kapatmak için bu kutuyu kaldır.')) {
    e.target.checked = false;
    return;
  }
  prefs.set('noWake', e.target.checked);
});

// Telefonda buyuk dokunma alani: Nerv okurken ana ekranda bos bir yere dokunmak da hemen susturur
document.addEventListener('pointerdown', (e) => {
  if (!state.speaking || $('view-main').hidden) return;
  if (e.target.closest?.('button, a, input, select, textarea, label, summary, details, .panel, .br-overlay, header')) return;
  hush();
}, { capture: true });

// Yerel gelistirmede mikrofonsuz deneme icin (yalnizca localhost)
if (location.hostname === 'localhost') window.__nerv = { sendToBrain, speak, mouth, state };
