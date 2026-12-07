// Telefona/bilgisayara "uygulama gibi" kurulum rehberi: /kur sayfasi ve ilk acilis rehberi kullanir.
// iPhone Safari: Paylas → Ana Ekrana Ekle (cizimli 2 adim). iPhone'da baska tarayici: "Safari ile ac".
// Android/masaustu Chromium: beforeinstallprompt ile tek "Yukle" dugmesi. Masaustunde telefon icin QR (yalnizca site adresi).
import { qrSvg } from './qr.js';

let deferred = null;
let onPrompt = null;
/** Sayfa acilir acilmaz cagrilir: tarayicinin kurulum istegini saklar (yalnizca Chromium tabanlilar gonderir). */
export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    onPrompt?.();
  });
  window.addEventListener('appinstalled', () => { deferred = null; });
}

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

/** Cihaz/tarayici: ios-safari | ios-other | android | desktop */
export function platform(ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|YaBrowser|DuckDuckGo|Instagram|FBAN|FBAV|Line\/|Twitter|Snapchat/.test(ua) ? 'ios-other' : 'ios-safari';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const svgBox = (svg) => { const d = el('div', 'kur-pic'); d.innerHTML = svg; return d; };

// Kendi cizimlerimiz (Apple gorseli degil): alt cubuktaki Paylas simgesi ve menudeki "Ana Ekrana Ekle"
const SHARE_SVG = `<svg viewBox="0 0 240 150" width="240" height="150" role="img" aria-label="Alttaki Paylaş simgesi">
<rect x="10" y="6" width="220" height="138" rx="16" fill="#1c2130" stroke="#3a4256"/>
<rect x="24" y="20" width="192" height="70" rx="6" fill="#262c3d"/>
<rect x="10" y="100" width="220" height="44" rx="0" fill="#141824"/>
<g stroke="#8b93a7" stroke-width="3" fill="none" stroke-linecap="round"><path d="M40 122 l-8 -0 m0 0 l6 -6 m-6 6 l6 6"/><path d="M76 122 l8 0 m0 0 l-6 -6 m6 6 l-6 6"/><rect x="168" y="112" width="18" height="18" rx="3"/><path d="M200 114 h14 v16 h-14z"/></g>
<circle cx="120" cy="122" r="19" fill="none" stroke="#ffb020" stroke-width="3"/>
<g stroke="#4da3ff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M112 118 v12 h16 v-12"/><path d="M120 126 v-17"/><path d="M114 114 l6 -6 l6 6"/></g>
</svg>`;
const ADD_SVG = `<svg viewBox="0 0 240 150" width="240" height="150" role="img" aria-label="Menüde Ana Ekrana Ekle satırı">
<rect x="10" y="6" width="220" height="138" rx="16" fill="#1c2130" stroke="#3a4256"/>
<g fill="#262c3d"><rect x="22" y="18" width="196" height="28" rx="6"/><rect x="22" y="106" width="196" height="28" rx="6"/></g>
<rect x="22" y="58" width="196" height="36" rx="8" fill="#262c3d" stroke="#ffb020" stroke-width="3"/>
<text x="34" y="81" font-family="system-ui,sans-serif" font-size="14" fill="#e9edf5">Ana Ekrana Ekle</text>
<g stroke="#e9edf5" stroke-width="2.5" fill="none" stroke-linecap="round"><rect x="186" y="66" width="20" height="20" rx="4"/><path d="M196 71 v10 M191 76 h10"/></g>
</svg>`;

/**
 * Kurulum rehberini kutuya cizer.
 * @param {HTMLElement} box
 * @param {{url?:string, compact?:boolean}} opts url: QR'da gosterilecek adres (yalnizca site adresi)
 */
export function installGuide(box, { url = `${location.origin}/kur`, compact = false } = {}) {
  box.replaceChildren();
  if (isStandalone()) {
    box.append(el('p', 'ob-ok', 'Nerv zaten uygulama olarak açık.'));
    return 'kurulu';
  }
  const p = platform();
  if (p === 'ios-safari') {
    box.append(el('p', '', 'iPhone\'da Nerv\'i uygulama gibi kurmak için iki adım:'));
    const steps = el('ol', 'kur-steps');
    const s1 = el('li');
    s1.append(el('b', '', 'Paylaş simgesine dokun'), el('span', 'note', ' (alttaki kare ve yukarı ok; göremezsen ··· menüsünde)'), svgBox(SHARE_SVG));
    const s2 = el('li');
    s2.append(el('b', '', '"Ana Ekrana Ekle"yi seç, sonra "Ekle"'), el('span', 'note', ' (listede yoksa biraz aşağı kaydır)'), svgBox(ADD_SVG));
    steps.append(s1, s2);
    box.append(steps, el('p', 'note', 'Sonra ana ekrandaki Nerv simgesinden aç. Uygulamada bir kez şifreni girmen gerekir; bildirimler de yalnızca bu şekilde açılan Nerv\'de çalışır.'));
    return p;
  }
  if (p === 'ios-other') {
    box.append(el('p', '', 'iPhone\'da kurulum yalnızca Safari ile olur. Bu sayfayı Safari ile aç:'));
    const b = el('button', 'primary', 'Adresi kopyala');
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(url); b.textContent = 'Kopyalandı. Safari\'ye yapıştır.'; } catch { b.textContent = url; }
    };
    box.append(b, el('p', 'note', `Adres: ${url}`));
    return p;
  }
  // Android / masaustu
  const btn = el('button', 'primary', 'Yükle');
  const hint = el('p', 'note', p === 'android'
    ? 'Düğme çıkmazsa: tarayıcı menüsü (⋮) › "Uygulamayı yükle" ya da "Ana ekrana ekle".'
    : 'Düğme çıkmazsa: adres çubuğunun sağındaki yükle simgesi ya da tarayıcı menüsü › "Uygulama olarak yükle".');
  const showBtn = () => { btn.hidden = !deferred; };
  btn.onclick = async () => {
    if (!deferred) return;
    deferred.prompt();
    const r = await deferred.userChoice.catch(() => null);
    deferred = null;
    showBtn();
    if (r?.outcome === 'accepted') box.append(el('p', 'ob-ok', 'Kuruldu. Nerv simgesinden açabilirsin.'));
  };
  onPrompt = showBtn;
  showBtn();
  box.append(btn, hint);
  if (p === 'desktop' && !compact) {
    box.append(el('p', '', 'Telefona kurmak için telefonun kamerasıyla bu kodu okut:'));
    try { box.append(svgBox(qrSvg(url, { px: 5 }))); } catch { /* adres cok uzunsa QR yok */ }
    box.append(el('p', 'note', `Adres: ${url}`));
  }
  return p;
}
