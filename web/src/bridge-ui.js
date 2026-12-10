// Claude koprusu (sayfa): canli cevabi kisa araliklarla okur, ilk cumleyi hemen seslendirir,
// tam cevabi "Claude koprusu" panelinde gosterir. Ayarlar'daki kopru bolumu de burada.

import { voiceCut, voiceLimits, speakable, DEFAULT_ANSWER_LENGTH } from '../../brain/voicecut.mjs';
let lengthMode = DEFAULT_ANSWER_LENGTH;
try { lengthMode = localStorage.getItem('nerv.answerLength') || DEFAULT_ANSWER_LENGTH; } catch { /* gizli sekme */ }
/** Ayarlar > Cevap uzunlugu: kopru cevabi da ayni sinirla okunur. */
export function setBridgeLength(mode) { lengthMode = mode; }
import { approvalsSpeech } from '../../brain/sesli.mjs';
const READ_MS = 600;
// Bu kadar suredir ne yazi ne yardimci sinyali geldiyse durum bir kez yeniden sorulur, yoksa "cevap gelmedi"
export const NO_ANSWER_MS = 90_000;
export const NO_ANSWER_TEXT = 'Cevap gelmedi. Bilgisayardaki yardımcı bağlantıyı kaybetmiş olabilir; sonuç sonradan gelirse Geçmiş\'te görünür.';
const SPOKEN_MAX = 260; // sesli okunacak en uzun kisim; gerisi panelde

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/** Metnin ilk tam cumlesi (ya da iki kisa cumlesi). Cumle bitmediyse null. */
export function firstSpoken(text, done = false) {
  // Sesli okunacak kisim: kod, liste, yol ve adresler atlanir; en cok 2 kisa cumle (~30 kelime)
  const t = speakable(text);
  const cut = voiceCut(t, voiceLimits(lengthMode));
  // Iki cumle (ya da kelime siniri) dolduysa ya da cevap bittiyse hemen; yoksa ilk tam cumle beklenir
  if (done || cut.more) return cut.say || null;
  return firstSentenceOld(t);
}

function firstSentenceOld(t) {
  const re = /[.!?…](?=\s|$)/g;
  let end = -1;
  let m;
  while ((m = re.exec(t))) {
    if (m.index + 1 >= 25) { end = m.index + 1; break; }
  }
  if (end < 0) return null;
  let s = t.slice(0, end);
  // ilk cumle cok kisaysa ikincisini de al
  if (s.length < 60) {
    const next = t.slice(end).match(/^\s*[^.!?…]+[.!?…](?=\s|$)/);
    if (next && s.length + next[0].length <= SPOKEN_MAX) s += next[0];
  }
  return voiceCut(s, voiceLimits(lengthMode)).say;
}

export function initBridge({ $, api, log, speak, refreshPanels: refreshOuter }) {
  // ---- Kendiliginden acilan katman ----
  // Hicbir panel "Claude koprusu" degilse (ya da telefonda paneller gorunmuyorsa) cevap ve onay kartlari
  // ekranin ustunde acilan bir katmanda gosterilir.
  let ov = null; // { box, body, cleanup, seq }
  let dismissed = null; // kapatilan isin kimligi: ayni is icin bir daha acilmaz
  const panelVisible = () => [...document.querySelectorAll('.br-live')].some((e) => !e.closest('.br-overlay') && e.offsetParent);
  async function mountOverlay() {
    if (!ov) return;
    const seq = ++ov.seq;
    const cur = ov;
    try {
      const done = await panel(cur.body);
      if (ov !== cur || seq !== cur.seq) { done(); return; }
      cur.cleanup?.();
      cur.cleanup = done;
    } catch (err) { cur.body.textContent = err.message; }
  }
  // Telefonda tam ekran katman: geri hareketi/Escape katmani kapatir (uygulamadan cikarmaz)
  function closeOverlay({ fromHistory = false } = {}) {
    if (!ov) return;
    const cur = ov;
    ov = null;
    cur.cleanup?.();
    cur.box.remove();
    document.documentElement.classList.remove('ov-open');
    document.removeEventListener('keydown', onKey);
    dismissed = live.id;
    if (!fromHistory && history.state?.nervOverlay) history.back();
  }
  function onKey(e) { if (e.key === 'Escape') closeOverlay(); }
  function onPop() { if (ov) closeOverlay({ fromHistory: true }); }
  window.addEventListener('popstate', onPop);
  function openOverlay() {
    if (ov) return;
    const box = el('div', 'br-overlay');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Claude köprüsü');
    const top = el('div', 'br-ov-top');
    const x = el('button', 'br-ov-x', 'Kapat ✕');
    x.type = 'button';
    x.title = 'Kapat';
    x.setAttribute('aria-label', 'Claude köprüsünü kapat');
    x.addEventListener('click', () => closeOverlay());
    top.append(el('b', '', 'Claude köprüsü'), x);
    // Ust cubuktan asagi cekince kapanir (icerik kaydirmasini etkilemez)
    let y0 = null;
    top.addEventListener('touchstart', (e) => { y0 = e.touches[0]?.clientY ?? null; }, { passive: true });
    top.addEventListener('touchend', (e) => { const y = e.changedTouches[0]?.clientY; if (y0 != null && y != null && y - y0 > 70) closeOverlay(); y0 = null; }, { passive: true });
    const body = el('div', 'br-ov-body');
    box.append(top, body);
    document.body.append(box);
    document.documentElement.classList.add('ov-open');
    document.addEventListener('keydown', onKey);
    if (!history.state?.nervOverlay) history.pushState({ ...(history.state || {}), nervOverlay: true }, '');
    ov = { box, body, cleanup: null, seq: 0 };
    mountOverlay();
  }
  /** Panel yoksa katmani acar. force: sesli "kopru panelini ac" ya da yeni onay. */
  function maybeOverlay(force = false) {
    setTimeout(() => {
      if (ov || panelVisible()) return;
      if (!force && live.id && dismissed === live.id) return;
      openOverlay();
    }, 400);
  }
  function refreshPanels() {
    refreshOuter();
    if (ov) mountOverlay();
  }

  const live = { id: null, q: '', text: '', status: null, error: null, spoken: false };
  let approvals = []; // bekleyen is modu onaylari
  const announced = new Set();
  const TIER = { sor: 'Onay gerekiyor', hepsor: 'Her seferinde onay (hatırlanmaz)' };

  /** Yeni onay istegini ekrana ve kisaca sese verir. */
  function setApprovals(list) {
    approvals = list || [];
    const fresh = [];
    for (const a of approvals) {
      if (announced.has(a.id)) continue;
      announced.add(a.id);
      fresh.push(a);
      // Teknik ayrinti (yol, komut) yalnizca yazida ve kartta; seste tek kisa dogal soru
      log('err', `Claude izin istiyor (${TIER[a.tier]}): ${a.summary} — ${a.detail}`);
    }
    if (fresh.length) {
      speak(approvalsSpeech(fresh, approvals.length));
      refreshPanels();
      maybeOverlay(true);
    }
  }

  async function decide(id, allow, remember = false) {
    await api('/api/bridge/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, allow, remember }) });
    approvals = approvals.filter((a) => a.id !== id);
    notify();
    refreshPanels();
  }
  let timer = null;
  let status = null;
  const listeners = new Set();
  const notify = () => { for (const f of listeners) f(); };

  /** Uzun suredir hareket yok: durumu bir kez yeniden sor; is bitmisse goster, degilse "cevap gelmedi". */
  async function recheck() {
    live.rechecked = true;
    let s = null;
    try { s = await api('/api/bridge'); } catch { /* asagida "cevap gelmedi" */ }
    const j = s?.job;
    if (j && j.id === live.id && j.status !== 'running' && j.status !== 'queued') {
      if ((j.text || '').length > live.text.length) live.text = j.text;
      return { status: j.status, error: j.error || null, text: '' };
    }
    const h = (s?.history || []).find((x) => x.id === live.id);
    if (h) { if ((h.a || '').length > live.text.length) live.text = h.a; return { status: h.status, error: h.error || null, text: '' }; }
    if (j && j.id === live.id) { live.changedAt = Date.now(); return null; } // sunucu hala calisiyor diyor: biraz daha bekle
    return { status: 'error', error: NO_ANSWER_TEXT, text: '', noAnswer: true };
  }

  async function tick() {
    if (!live.id) return;
    try {
      let r = null;
      try { r = await api(`/api/bridge/read?id=${live.id}&from=${live.text.length}`); } catch { /* ag/sunucu hatasi: asagida sure dolarsa yeniden sorulur */ }
      if (r && r.status !== 'missing' && ((r.text || '').length || r.status !== live.status || (r.lastAt && r.lastAt !== live.lastAt))) live.changedAt = Date.now();
      if (r?.lastAt) live.lastAt = r.lastAt;
      if (!r || r.status === 'missing') {
        if (Date.now() - (live.changedAt || 0) < NO_ANSWER_MS && r?.status !== 'missing') { timer = setTimeout(tick, READ_MS); return; }
        r = live.rechecked ? { status: 'error', error: NO_ANSWER_TEXT, text: '', noAnswer: true } : await recheck();
        if (!r) { timer = setTimeout(tick, READ_MS); return; }
      } else if ((r.status === 'running' || r.status === 'queued') && Date.now() - (live.changedAt || 0) > NO_ANSWER_MS && !live.rechecked) {
        r = (await recheck()) || r;
      }
      live.text += r.text || '';
      live.status = r.status;
      live.error = r.error || null;
      if (r.approvals) setApprovals(r.approvals);
      const done = r.status !== 'running' && r.status !== 'queued';
      // Yalnizca sonuc okunur: is bitince Claude'un son cevabi (arac oncesi "yapiyorum" cumleleri degil), en cok 2 kisa cumle
      if (done && !live.spoken && (r.result || live.text) && r.status === 'done') {
        const s = firstSpoken(r.result || live.text, true);
        if (s) { live.spoken = true; speak(s); }
      }
      notify();
      if (done) {
        stopPolling();
        if (r.status === 'done') log('nerv', `Claude: ${live.text}`);
        else if (r.noAnswer) { log('err', `Claude köprüsü: ${live.error}`); if (!live.spoken) { live.spoken = true; speak('Claude\'dan cevap gelmedi.'); } }
        else if (r.status === 'error') { log('err', `Claude köprüsü: ${live.error}`); if (!live.spoken) speak(`Claude cevap veremedi: ${live.error}`); }
        status = null;
        refreshPanels();
        return;
      }
    } catch { /* beklenmeyen: sonra tekrar */ }
    timer = setTimeout(tick, READ_MS);
  }

  // Sayfa arka plandan one gelince takip suruyorsa hemen yeniden sor (telefon kilitliyken zamanlayici durabilir)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !live.id || (live.status !== 'running' && live.status !== 'queued')) return;
    stopPolling();
    tick();
  });

  function stopPolling() { clearTimeout(timer); timer = null; }

  function follow(id, q = '') {
    stopPolling();
    Object.assign(live, { id, q, text: '', status: 'queued', error: null, spoken: false, changedAt: Date.now(), lastAt: 0, rechecked: false });
    notify();
    refreshPanels();
    timer = setTimeout(tick, 300);
    maybeOverlay();
  }

  async function ask(text, fresh = false) {
    const { job } = await api('/api/bridge/ask', { method: 'POST', body: JSON.stringify({ text, fresh }), headers: { 'content-type': 'application/json' } });
    log('me', `Claude'a: ${text}`);
    follow(job.id, job.q);
  }

  async function cancel() {
    await api('/api/bridge/cancel', { method: 'POST' });
    if (live.id) live.status = 'cancelled';
    stopPolling();
    notify();
    refreshPanels();
  }

  async function newTopic() {
    await api('/api/bridge/new', { method: 'POST' });
    Object.assign(live, { id: null, q: '', text: '', status: null, error: null, spoken: false });
    status = null;
    refreshPanels();
  }

  /** Nerv cevabindaki {type:'bridge'} eylemi. */
  function onAction(a) {
    if (a.overlay) { maybeOverlay(true); return; }
    if (a.id) follow(a.id);
    else { if (a.stop) { live.status = 'cancelled'; stopPolling(); } status = null; refreshPanels(); }
  }

  const LABEL = { queued: 'sıraya alındı', running: 'yazıyor…', done: 'bitti', error: 'hata', cancelled: 'durduruldu' };

  async function panel(body) {
    status = await api('/api/bridge');
    setApprovals(status.approvals);
    // Sayfa yenilendiyse calisan isi yakala
    if (status.job && !live.id && (status.job.status === 'running' || status.job.status === 'queued')) follow(status.job.id, status.job.q);
    const s = status;
    const head = el('div', 'br-head');
    head.append(
      el('span', s.online ? 'pill ok' : 'pill bad', !s.paired ? 'Yardımcı yok' : s.online ? `Bağlı · ${s.device || ''}` : `Çevrimdışı · ${s.device || ''}`),
      el('span', 'pill', s.ready ? `Klasör: ${s.dir}` : 'Klasör seçilmedi'),
      ...(s.settings.mode ? [el('span', 'pill ok', 'Köprü modu')] : []),
      ...(s.work ? [el('span', s.workLocal ? 'pill warn' : 'pill bad', s.workLocal ? 'İŞ MODU' : 'İş modu: makinede kapalı')] : []),
    );
    // Claude'un son calismada gordugu araclar: eksik komut araci gibi sorunlar hemen gorunsun
    const toolsBox = el('div', 'br-tools');
    if (s.tools?.list) {
      const shell = s.tools.list.filter((t) => t === 'Bash' || t === 'PowerShell');
      if (s.tools.warning) toolsBox.append(el('div', 'br-warn', `⚠ ${s.tools.warning}`));
      const d = el('details', 'note');
      d.append(el('summary', '', `Claude'un araçları (${s.tools.list.length})${s.tools.work ? ` · komut: ${shell.join(', ') || 'YOK'}` : ''}`), el('div', '', s.tools.list.join(', ')));
      toolsBox.append(d);
    }
    if (s.work && s.gitBash === false) toolsBox.append(el('div', 'note', 'Sunucuda Git for Windows yok: Claude komutları PowerShell ile çalıştırır.'));
    // Bekleyen onaylar: tam olarak ne yapilacagi (komutun kendisi, hedef yol)
    const apBox = el('div', 'br-approvals');
    const renderApprovals = () => {
      apBox.replaceChildren(...approvals.map((a) => {
        const card = el('div', `br-approval ${a.tier}`);
        card.append(el('b', '', `${TIER[a.tier]}: ${a.summary}`), el('div', 'note', a.reason), el('pre', 'br-cmd', a.detail));
        const yes = el('button', 'primary', 'Onayla');
        const no = el('button', '', 'Reddet');
        yes.addEventListener('click', () => { if (a.tier !== 'hepsor' || confirm(`Bu işlem geri alınamayabilir:

${a.detail}

Onaylıyor musun?`)) decide(a.id, true).catch((e) => log('err', e.message)); });
        no.addEventListener('click', () => decide(a.id, false).catch((e) => log('err', e.message)));
        const row = el('div', 'br-ask');
        row.append(yes, no);
        if (a.rememberable) {
          const always = el('button', '', 'Bunu hep yap');
          always.title = 'Bu komut kalıbı bu makinede bir daha sorulmaz (Ayarlar’dan silinebilir)';
          always.addEventListener('click', () => decide(a.id, true, true).catch((e) => log('err', e.message)));
          row.append(always);
        }
        card.append(row);
        return card;
      }));
    };
    renderApprovals();
    listeners.add(renderApprovals);
    const out = el('div', 'br-live');
    const meta = el('div', 'note');
    const render = () => {
      if (!live.id) { out.textContent = s.job?.text || 'Henüz soru yok. "Nerv, Claude\'a sor: ..." de ya da aşağıya yaz.'; meta.textContent = s.job ? `${s.job.q} · ${LABEL[s.job.status] || ''}` : ''; return; }
      out.textContent = live.text || (live.status === 'queued' ? 'Bilgisayardaki Claude\'a iletiliyor…' : '');
      meta.textContent = `${live.q || s.job?.q || ''} · ${LABEL[live.status] || ''}${live.error && live.error !== 'durduruldu' ? `: ${live.error}` : ''}`;
      out.scrollTop = out.scrollHeight;
    };
    render();
    listeners.add(render);

    const form = el('form', 'br-ask');
    const input = el('input');
    input.placeholder = 'Claude\'a yaz…';
    input.maxLength = 4000;
    const send = el('button', 'primary', 'Sor');
    const stop = el('button', '', 'Durdur');
    stop.type = 'button';
    const fresh = el('button', '', 'Yeni konu');
    fresh.type = 'button';
    form.append(input, send, stop, fresh);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = input.value.trim();
      if (!t) return;
      try { await ask(t); input.value = ''; } catch (err) { meta.textContent = err.message; }
    });
    stop.addEventListener('click', () => cancel().catch((err) => { meta.textContent = err.message; }));
    fresh.addEventListener('click', () => newTopic().catch((err) => { meta.textContent = err.message; }));

    const hist = el('details', 'note br-hist');
    hist.append(el('summary', '', `Geçmiş (${s.history.length})`));
    for (const h of s.history) {
      const d = el('details');
      d.append(el('summary', '', `${new Date(h.at).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${h.q.slice(0, 80)}`), el('div', 'br-ans', h.a || h.error || ''));
      hist.append(d);
    }
    const audit = el('details', 'note br-hist');
    audit.append(el('summary', '', `İzin günlüğü (${(s.audit || []).length})`));
    const ul = el('ul', 'plain');
    for (const e of s.audit || []) ul.append(el('li', e.karar === 'ret' || e.ok === false ? 'bad' : '', `${(e.t || '').slice(11, 19)} ${e.olay}${e.tool ? ` ${e.tool}` : ''}${e.kademe ? ` [${e.kademe}]` : ''}${e.karar ? ` → ${e.karar}` : ''}${e.via ? ` (${e.via})` : ''} ${e.detail || ''}`));
    audit.append(ul);
    body.replaceChildren(head, toolsBox, apBox, meta, out, form, hist, ...(s.work || (s.audit || []).length ? [audit] : []), el('p', 'note', `Claude aboneliğinle çalışır; Nerv'in aylık bütçesinden düşmez.${s.session ? ' Konuşma sürüyor.' : ''}`));
    return () => { listeners.delete(render); listeners.delete(renderApprovals); };
  }

  // ---- Ayarlar ----
  async function showSettings() {
    try {
      const s = await api('/api/bridge');
      $('set-br-mode').checked = s.settings.mode;
      $('set-br-auto').textContent = s.settings.auto ? `Şu an otomatik: ${s.settings.mode ? 'açık' : 'kapalı'}.` : 'Elle seçildi.';
      $('set-br-memory').checked = s.settings.memory;
      $('set-br-info').textContent = !s.paired ? 'Önce bilgisayar yardımcısını eşleştir.' : !s.online ? `Etkin makine (${s.device}) şu an bağlı değil.` : s.ready ? `Etkin makine: ${s.device}, klasör: ${s.dir}.` : `Etkin makine (${s.device}) bağlı ama köprü klasörü seçilmemiş; KOPRU-KURULUM.md.`;
    } catch (err) {
      $('set-br-info').textContent = err.message;
    }
  }
  const save = async () => {
    try {
      await api('/api/bridge/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: $('set-br-mode').checked, memory: $('set-br-memory').checked }) });
      refreshPanels();
    } catch (err) { $('set-br-info').textContent = err.message; }
  };
  $('set-br-mode').addEventListener('change', save);
  $('set-br-memory').addEventListener('change', save);

  // Onay beklerken, canli is olmasa da (sayfa yenilendi vb.) 3 sn'de bir bak
  setInterval(async () => {
    if (timer || !approvals.length) return;
    try { setApprovals((await api('/api/bridge')).approvals); notify(); } catch { /* sonra */ }
  }, 3000);

  return {
    panel, onAction, ask, cancel, showSettings, openOverlay, closeOverlay,
    busy: () => !!timer,
    /** "Her seferinde sor" onayi bekleniyor mu (sesli onay icin konusmaci dogrulamasi gerekir) */
    needsVoiceCheck: () => approvals.some((a) => a.tier === 'hepsor'),
  };
}
