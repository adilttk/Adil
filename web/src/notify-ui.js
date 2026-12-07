// Bildirimler (sayfa tarafi): abonelik, Ayarlar › Bildirimler, bildirimden acilan onay ekrani,
// "sayfa acik" sinyali (acikken bildirim gitmez) ve "Yeni surum hazir" seridi.
import { installGuide, isStandalone, platform } from './install.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const b64uToBytes = (s) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

export function pushSupport() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return platform().startsWith('ios') && !isStandalone()
      ? { ok: false, why: 'iPhone\'da bildirimler için önce Nerv\'i ana ekrana ekle (aşağıdaki rehber), sonra oradan açıp burada aç.' }
      : { ok: false, why: 'Bu tarayıcı bildirimleri desteklemiyor.' };
  }
  return { ok: true };
}

const TIER = { sor: 'Onay gerekiyor', hepsor: 'Her seferinde onay (hatırlanmaz)' };

export function initNotify({ $, api, show, onClose }) {
  const post = (path, data = {}) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

  // ---- Sayfa acik sinyali: gorunur ve odakliyken bildirim gonderilmez ----
  // Bildirim alan cihaz yoksa 10 dakika sorulmaz (gereksiz istek olmasin)
  let lastHere = 0;
  let quietUntil = 0;
  const here = () => {
    if (document.visibilityState !== 'visible' || !document.hasFocus() || Date.now() - lastHere < 20_000 || Date.now() < quietUntil) return;
    lastHere = Date.now();
    post('/api/push/here').then((r) => { if (r && r.subs === 0) quietUntil = Date.now() + 10 * 60_000; }).catch(() => {});
  };
  setInterval(here, 30_000);
  window.addEventListener('focus', here);
  document.addEventListener('visibilitychange', here);

  // ---- Yeni surum seridi ----
  const myBuild = typeof __NERV_BUILD__ === 'string' ? __NERV_BUILD__ : null;
  let lastCheck = 0;
  const checkUpdate = async () => {
    if (!myBuild || Date.now() - lastCheck < 60_000) return;
    lastCheck = Date.now();
    try {
      const r = await fetch('/surum.json', { cache: 'no-store' }).then((x) => x.json());
      if (r.build && r.build !== myBuild) $('update-bar').hidden = false;
    } catch { /* cevrimdisi */ }
  };
  $('update-reload').addEventListener('click', () => location.reload());
  setInterval(checkUpdate, 30 * 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });

  // ---- Bildirimden gelen "ac" istegi (sayfa acikken) ----
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type !== 'nerv-open') return;
    const u = new URL(e.data.url, location.origin);
    const id = u.searchParams.get('onay');
    if (id) openApproval(id);
  });

  // ---- Abonelik ----
  async function currentSub() {
    if (!pushSupport().ok) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function enable(name) {
    // Izin yalnizca dokunusla istenebilir: ilk is bu (oncesinde await yok)
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Bildirim izni verilmedi. Telefonun Ayarlar › Bildirimler › Nerv kısmından açabilirsin.' : 'Bildirim izni verilmedi.');
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await api('/api/push');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
    const r = await post('/api/push/subscribe', { subscription: sub.toJSON(), name });
    localStorage.setItem('nerv.pushId', r.id);
    return r;
  }
  async function disable() {
    const sub = await currentSub();
    if (sub) await sub.unsubscribe().catch(() => {});
    const id = localStorage.getItem('nerv.pushId');
    localStorage.removeItem('nerv.pushId');
    if (id) await post('/api/push/remove', { id });
  }

  // ---- Ayarlar › Bildirimler ----
  const guessName = () => ({ 'ios-safari': 'iPhone', 'ios-other': 'iPhone', android: 'Android telefon' }[platform()] || 'Bilgisayar');
  async function renderSettings() {
    const info = $('set-push-info');
    $('set-kur-url').textContent = `${location.origin}/kur`;
    installGuide($('set-kur-box'), { compact: false });
    if (!$('set-push-name').value) $('set-push-name').value = guessName();
    const sup = pushSupport();
    let st;
    try { st = await api('/api/push'); } catch (e) { info.textContent = e.message; return; }
    const mine = localStorage.getItem('nerv.pushId');
    const sub = sup.ok ? await currentSub().catch(() => null) : null;
    const on = !!(sub && mine && st.devices.some((d) => d.id === mine));
    info.textContent = !sup.ok ? sup.why : on ? 'Bu cihazda açık.' : Notification.permission === 'denied' ? 'Bu cihazda bildirim izni kapalı; telefonun ya da tarayıcının ayarlarından açman gerekir.' : 'Bu cihazda kapalı.';
    $('set-push-on').hidden = !sup.ok || on;
    $('set-push-off').hidden = !on;
    $('set-push-test').hidden = !st.devices.length;
    const ul = $('set-push-devices');
    ul.replaceChildren();
    for (const d of st.devices) {
      const li = el('li');
      li.append(el('b', '', d.name), el('span', 'note', ` · ${d.id === mine ? 'bu cihaz' : `eklendi ${new Date(d.at).toLocaleDateString('tr-TR')}`}${d.failAt && (!d.okAt || d.failAt > d.okAt) ? ' · son gönderim olmadı' : ''}`));
      const rm = el('button', 'link mini-btn', 'Kaldır');
      rm.onclick = async () => { await post('/api/push/remove', { id: d.id }); if (d.id === mine) await disable().catch(() => {}); renderSettings(); };
      li.append(rm);
      ul.append(li);
    }
    const p = st.prefs;
    $('set-push-sor').checked = p.sorApprovals;
    $('set-push-isler').checked = p.info.isler;
    $('set-push-gorevler').checked = p.info.gorevler;
    $('set-push-trendyol').checked = p.info.trendyol;
    $('set-push-quiet').checked = p.quiet.on;
    $('set-push-from').value = p.quiet.from;
    $('set-push-to').value = p.quiet.to;
  }
  $('set-push-on').addEventListener('click', async () => {
    const info = $('set-push-info');
    try { await enable($('set-push-name').value.trim() || guessName()); info.textContent = 'Açıldı. Deneme bildirimi gönderebilirsin.'; } catch (e) { info.textContent = e.message; }
    renderSettings();
  });
  $('set-push-off').addEventListener('click', async () => { await disable().catch(() => {}); renderSettings(); });
  $('set-push-test').addEventListener('click', async () => {
    const info = $('set-push-info');
    try { const r = await post('/api/push/test'); info.textContent = r.sent ? `Gönderildi (${r.sent} cihaz). Gelmezse telefonun bildirim ayarına bak.` : `Gönderilemedi${r.skipped ? `: ${r.skipped}` : ''}.`; } catch (e) { info.textContent = e.message; }
    renderSettings();
  });
  const savePrefs = () => post('/api/push/prefs', {
    sorApprovals: $('set-push-sor').checked,
    info: { isler: $('set-push-isler').checked, gorevler: $('set-push-gorevler').checked, trendyol: $('set-push-trendyol').checked },
    quiet: { on: $('set-push-quiet').checked, from: $('set-push-from').value, to: $('set-push-to').value },
  }).catch(() => {});
  for (const id of ['set-push-sor', 'set-push-isler', 'set-push-gorevler', 'set-push-trendyol', 'set-push-quiet', 'set-push-from', 'set-push-to']) $(id).addEventListener('change', savePrefs);

  // ---- Onay ekrani: tam teknik ayrinti + buyuk Onayla/Reddet ----
  async function openApproval(id) {
    const box = $('onay-box');
    show('onay');
    box.replaceChildren(el('p', 'note', 'Yükleniyor...'));
    let bridge = {};
    let dev = null;
    try { [bridge, { dev }] = await Promise.all([api('/api/bridge'), api('/api/dev')]); } catch (e) { box.replaceChildren(el('p', 'error', e.message)); return; }
    const a = (bridge.approvals || []).find((x) => x.id === id);
    const d = dev?.approval?.id === id ? dev : null;
    if (!a && !d) {
      box.replaceChildren(el('h2', '', 'Bu onay artık geçerli değil'), el('p', '', 'Süresi dolmuş ya da zaten cevaplanmış. Gerekirse işi yeniden başlat.'));
      return;
    }
    const out = [];
    const result = el('p', 'note');
    const decideBtns = (yes, no) => {
      const row = el('div', 'onay-btns');
      const ok = el('button', 'primary big-btn', 'Onayla');
      const ret = el('button', 'big-btn', 'Reddet');
      const go = async (allow) => {
        ok.disabled = true; ret.disabled = true;
        try { result.textContent = await (allow ? yes() : no()); result.className = 'ob-ok'; } catch (e) { result.textContent = e.message; result.className = 'error'; ok.disabled = false; ret.disabled = false; return; }
        row.hidden = true;
      };
      ok.onclick = () => go(true);
      ret.onclick = () => go(false);
      row.append(ok, ret);
      return row;
    };
    if (a) {
      out.push(el('h2', '', 'Claude izin istiyor'), el('p', '', `${a.summary}${a.reason ? ` · ${a.reason}` : ''}`), el('p', 'note', TIER[a.tier] || ''));
      out.push(el('pre', 'br-cmd onay-detail', a.detail || ''));
      const left = Math.max(0, Math.round((a.at + 5 * 60_000 - Date.now()) / 60_000));
      out.push(el('p', 'note', `Bu istek yaklaşık ${left} dakika geçerli.`));
      out.push(decideBtns(
        async () => { await post('/api/bridge/approve', { id, allow: true }); return 'Onaylandı.'; },
        async () => { await post('/api/bridge/approve', { id, allow: false }); return 'Reddedildi.'; },
      ));
    } else {
      const ap = d.approval;
      out.push(el('h2', '', ap.kind === 'yayin' ? 'Yeni sürümü yayınlayayım mı?' : 'Önceki sürüme döneyim mi?'));
      if (ap.kind === 'yayin') {
        if (d.summary) out.push(el('p', '', d.summary));
        if (ap.screenOnly) out.push(el('p', 'danger', 'Güvenlik dosyaları değişti; yalnızca bu düğmeyle onaylanır.'));
        const sec = new Set(d.security || []);
        const ul = el('ul', 'plain dev-files');
        for (const f of (d.files || []).slice(0, 60)) ul.append(el('li', sec.has(f) ? 'danger' : '', f));
        out.push(ul);
      }
      const left = Math.max(0, Math.round(((ap.expiresAt || ap.at + 15 * 60_000) - Date.now()) / 60_000));
      out.push(el('p', 'note', `Bu onay yaklaşık ${left} dakika geçerli.`));
      out.push(decideBtns(
        async () => (await post('/api/dev/decide', { id, ok: true })).say,
        async () => (await post('/api/dev/decide', { id, ok: false })).say,
      ));
    }
    out.push(result);
    box.replaceChildren(...out);
  }
  $('close-onay').addEventListener('click', () => { history.replaceState(null, '', '/'); onClose(); });

  /** Sayfa ?onay=<id> ile acildiysa (bildirime dokunuldu) giristen sonra onay ekranini acar. */
  function openFromUrl() {
    const id = new URLSearchParams(location.search).get('onay');
    if (!id || !/^[\w-]{1,40}$/.test(id)) return false;
    history.replaceState(null, '', '/');
    openApproval(id);
    return true;
  }

  return { renderSettings, openFromUrl, openApproval, checkUpdate };
}
