// Ana ekran panelleri: ustte iki buyuk (sol, sag), altta bes kucuk (a1..a5).
// Her panelin icerigini Adil secer (panel kosesindeki secim kutusu ya da sesle); secim bu cihazda saklanir.

export const SLOTS = ['sol', 'sag', 'a1', 'a2', 'a3', 'a4', 'a5'];

export const TYPES = {
  sohbet: 'Sohbet',
  gundem: 'Gündem',
  saat: 'Saat',
  hava: 'Hava',
  doviz: 'Döviz / altın',
  harcama: 'Harcama',
  bilgisayar: 'Bilgisayar',
  notlar: 'Notlar',
  arastirma: 'Araştırmalar',
  projeler: 'Projeler',
  raporlar: 'Raporlar',
  hafiza: 'Hafıza',
  trendyol: 'Trendyol',
  kopru: 'Claude köprüsü',
  gelistirme: 'Geliştirme',
  web: 'Web sayfası',
  bos: 'Boş',
};

export const DEFAULT_LAYOUT = {
  sol: { type: 'sohbet' },
  sag: { type: 'gundem' },
  a1: { type: 'saat' },
  a2: { type: 'hava' },
  a3: { type: 'harcama' },
  a4: { type: 'bilgisayar' },
  a5: { type: 'notlar' },
};

/** Sesle soylenen yuva adini (sol, sag, alt1..alt5, "ust sol" ...) yuva koduna cevirir. */
export function slotFrom(s) {
  const t = String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[^a-z0-9]/g, '');
  if (['sol', 'ustsol', 'solust', 'sola'].includes(t)) return 'sol';
  if (['sag', 'ustsag', 'sagust', 'saga'].includes(t)) return 'sag';
  const m = t.match(/^(?:alt|a)([1-5])$/) || t.match(/^([1-5])$/);
  return m ? `a${m[1]}` : null;
}

/** Bir yerlesim kaydini dogrular; bozuk kayitlar varsayilana doner. */
export function normalizeLayout(raw) {
  const out = {};
  for (const slot of SLOTS) {
    const p = raw?.[slot];
    out[slot] = p && TYPES[p.type] ? { type: p.type, ...(p.type === 'web' && /^https?:\/\//i.test(p.url || '') ? { url: p.url } : {}) } : { ...DEFAULT_LAYOUT[slot] };
  }
  return out;
}

const KEY = 'nerv.panels';
const NOTES = 'nerv.notes';
const CITY = 'nerv.city';
const WMO = { 0: 'Açık', 1: 'Az bulutlu', 2: 'Parçalı bulutlu', 3: 'Kapalı', 45: 'Sisli', 48: 'Kırağılı sis', 51: 'Hafif çisenti', 53: 'Çisenti', 55: 'Yoğun çisenti', 61: 'Hafif yağmur', 63: 'Yağmur', 65: 'Kuvvetli yağmur', 66: 'Dondurucu yağmur', 67: 'Dondurucu yağmur', 71: 'Hafif kar', 73: 'Kar', 75: 'Yoğun kar', 77: 'Kar taneleri', 80: 'Sağanak', 81: 'Sağanak', 82: 'Şiddetli sağanak', 85: 'Kar sağanağı', 86: 'Kar sağanağı', 95: 'Gök gürültülü', 96: 'Dolu', 99: 'Dolu' };

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * @param {{api:Function, logEl:HTMLElement, logHome:HTMLElement, openWindow:(url:string)=>void, speak:(t:string)=>any, openAgenda:()=>void}} ctx
 */
export function initPanels(ctx) {
  let layout;
  try { layout = normalizeLayout(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { layout = normalizeLayout(null); }
  const cleanups = {};

  const save = () => localStorage.setItem(KEY, JSON.stringify(layout));

  function render(slot) {
    const box = document.querySelector(`[data-slot="${slot}"]`);
    if (!box) return;
    cleanups[slot]?.();
    cleanups[slot] = null;
    const cfg = layout[slot];
    box.replaceChildren();
    box.dataset.type = cfg.type;
    const head = el('div', 'panel-head');
    const title = el('span', 'panel-title', TYPES[cfg.type]);
    const pick = el('select', 'panel-pick');
    pick.setAttribute('aria-label', 'Panel içeriğini seç');
    for (const [k, v] of Object.entries(TYPES)) {
      const o = el('option', '', v);
      o.value = k;
      if (k === cfg.type) o.selected = true;
      pick.append(o);
    }
    pick.addEventListener('change', () => {
      let url;
      if (pick.value === 'web') {
        url = prompt('Panelde açılacak adres (https://...)', cfg.url || 'https://www.google.com/webhp?igu=1');
        if (!url) { pick.value = cfg.type; return; }
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      }
      set(slot, pick.value, url);
    });
    head.append(title, pick);
    const body = el('div', 'panel-body');
    box.append(head, body);
    cleanups[slot] = mount(cfg, body, title) || null;
  }

  function mount(cfg, body, title) {
    switch (cfg.type) {
      case 'sohbet': {
        // Sohbet gecmisi tek bir listedir; ilk secilen panele tasinir
        if (ctx.logEl.parentElement !== ctx.logHome) {
          body.append(el('p', 'note', 'Sohbet başka bir panelde gösteriliyor.'));
          return null;
        }
        body.append(ctx.logEl);
        return () => ctx.logHome.append(ctx.logEl);
      }
      case 'gundem': return gundem(body, title);
      case 'saat': return saat(body);
      case 'hava': return hava(body, title);
      case 'doviz': return doviz(body);
      case 'harcama': return poll(body, 60000, harcama);
      case 'bilgisayar': return poll(body, 15000, bilgisayar);
      case 'notlar': return notlar(body);
      case 'arastirma': return poll(body, 10000, arastirma);
      case 'projeler': return poll(body, 30000, projeler);
      case 'raporlar': return poll(body, 60000, raporlar);
      case 'hafiza': return poll(body, 120000, hafiza);
      case 'trendyol': return poll(body, 60000, (b) => ctx.trendyolPanel(b));
      case 'kopru': return pollKeep(body, 20000, (b) => ctx.bridgePanel(b));
      case 'gelistirme': return pollKeep(body, 10000, gelistirme);
      case 'web': return web(body, cfg, title);
      default: body.append(el('p', 'note', 'Boş panel. Köşeden içerik seç.'));
        return null;
    }
  }

  function poll(body, ms, fn) {
    let alive = true;
    const tick = async () => {
      // Sayfa gorunmuyorken sorulmaz (Cloudflare ucretsiz gunluk istek siniri)
      if (!alive || document.hidden) return;
      try { await fn(body); } catch (e) { body.replaceChildren(el('p', 'note', e.message)); }
    };
    tick();
    const t = setInterval(tick, ms);
    return () => { alive = false; clearInterval(t); };
  }

  /** poll gibi; fn kendi temizligini dondurur, yazi kutusu odaktayken yenilemez. */
  function pollKeep(body, ms, fn) {
    let alive = true;
    let clean = null;
    const tick = async () => {
      if (!alive || document.hidden || body.contains(document.activeElement)) return;
      try {
        const next = await fn(body);
        clean?.();
        clean = next || null;
      } catch (e) { body.replaceChildren(el('p', 'note', e.message)); }
    };
    tick();
    const t = setInterval(tick, ms);
    return () => { alive = false; clearInterval(t); clean?.(); };
  }

  function gundem(body, title) {
    const all = el('button', 'link mini-btn', 'Tümü ›');
    all.addEventListener('click', () => ctx.openAgenda());
    title.after(all);
    return poll(body, 10 * 60000, async () => {
      const a = await ctx.api('/api/agenda');
      if (a.pending) { body.replaceChildren(el('p', 'note', 'Gündem hazırlanıyor...')); return; }
      const ol = el('ol', 'agenda');
      for (const it of a.items || []) ol.append(el('li', '', it.text));
      body.replaceChildren(ol);
    });
  }

  function saat(body) {
    const t = el('div', 'big-num');
    const d = el('div', 'note');
    body.append(t, d);
    const tick = () => {
      const now = new Date();
      t.textContent = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      d.textContent = now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    };
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }

  function hava(body, title) {
    const city = () => localStorage.getItem(CITY) || 'İstanbul';
    const change = el('button', 'link mini-btn', 'Şehir');
    change.addEventListener('click', () => {
      const c = prompt('Hava durumu için şehir', city());
      if (c) { localStorage.setItem(CITY, c.trim()); stop(); stop = poll(body, 15 * 60000, load); }
    });
    title.after(change);
    const load = async () => {
      const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city())}&count=1&language=tr`).then((r) => r.json());
      const p = g.results?.[0];
      if (!p) throw new Error(`"${city()}" bulunamadı.`);
      const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto`).then((r) => r.json());
      const c = w.current;
      body.replaceChildren(
        el('div', 'big-num', `${Math.round(c.temperature_2m)}°`),
        el('div', '', `${p.name} · ${WMO[c.weather_code] || ''}`),
        el('div', 'note', `En düşük ${Math.round(w.daily.temperature_2m_min[0])}° / en yüksek ${Math.round(w.daily.temperature_2m_max[0])}° · rüzgâr ${Math.round(c.wind_speed_10m)} km/sa`),
      );
    };
    let stop = poll(body, 15 * 60000, load);
    return () => stop();
  }

  function doviz(body) {
    return poll(body, 30 * 60000, async () => {
      const [fx, gold] = await Promise.all([
        fetch('https://open.er-api.com/v6/latest/USD').then((r) => r.json()),
        fetch('https://api.gold-api.com/price/XAU').then((r) => r.json()).catch(() => null),
      ]);
      const tl = fx.rates?.TRY;
      if (!tl) throw new Error('Kur verisi alınamadı.');
      const fmt = (n) => n.toLocaleString('tr-TR', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
      const rows = [['Dolar', tl], ['Euro', tl / fx.rates.EUR], ['Sterlin', tl / fx.rates.GBP]];
      if (gold?.price) rows.push(['Gram altın', (gold.price / 31.1035) * tl]);
      const dl = el('dl', 'kv');
      for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', '', `${fmt(v)} ₺`));
      body.replaceChildren(dl, el('div', 'note', 'Kur günde bir, altın anlık güncellenir.'));
    });
  }

  async function harcama(body) {
    const s = (await ctx.api('/api/status')).spend;
    if (!s) return;
    const pct = Math.min(100, (s.total / s.cap) * 100);
    const bar = el('div', 'bar');
    const fill = el('div');
    fill.style.width = `${pct}%`;
    bar.append(fill);
    body.replaceChildren(
      el('div', 'big-num', `${s.total.toFixed(2)} $`),
      bar,
      el('div', 'note', `Aylık tavan ${s.cap} $ · arama ${s.search.toFixed(2)} $${s.research ? ` · araştırma ${s.research.toFixed(2)} $` : ''}`),
    );
  }

  async function bilgisayar(body) {
    const s = await ctx.api('/api/pc');
    const ago = s.seenAt ? (Date.now() - s.seenAt) / 1000 : null;
    const on = s.paired && ago !== null && ago < 90;
    const ul = el('ul', 'plain');
    for (const l of s.log.slice(-4).reverse()) ul.append(el('li', l.ok ? '' : 'bad', `${l.t.slice(-5)} ${l.ok ? '✓' : '✗'} ${l.message}`));
    body.replaceChildren(el('div', on ? 'pill ok' : 'pill', !s.paired ? 'Bağlı değil' : on ? 'Bağlı' : 'Çevrimdışı'), ul);
  }

  // Nerv'in kendini gelistirmesi: durum, degisen dosyalar (guvenlik dosyalari kirmizi), testler, onay dugmeleri.
  const DEV_STATUS = {
    calisiyor: 'Çalışıyor', hazir: 'Yayına hazır', basarisiz: 'Başarısız', 'onay-bekliyor': 'Onay bekliyor',
    yayinlaniyor: 'Yayınlanıyor', yayinlandi: 'Yayında', 'geri-aliniyor': 'Geri alınıyor', 'geri-alindi': 'Geri alındı',
    iptal: 'İptal edildi', 'degisiklik-yok': 'Değişiklik yok',
  };
  async function gelistirme(body) {
    const { dev } = await ctx.api('/api/dev');
    if (!dev) { body.replaceChildren(el('p', 'note', 'Henüz geliştirme yok. "Nerv, kendini geliştir: …" de. Kurulum: GELISTIRME.md')); return null; }
    const out = [];
    const ok = ['hazir', 'yayinlandi', 'geri-alindi'].includes(dev.status);
    const head = el('div');
    head.append(el('span', `pill ${ok ? 'ok' : dev.status === 'basarisiz' ? 'bad' : ''}`, DEV_STATUS[dev.status] || dev.status));
    head.append(el('span', 'note', ` ${dev.pc || ''} · ${dev.branch || ''}${dev.phase && dev.status === 'calisiyor' ? ` · ${dev.phase}` : ''}`));
    out.push(head);
    for (const p of (dev.prompts || []).slice(-3)) out.push(el('div', 'note', `İstek: ${p}`));
    if (dev.error) out.push(el('div', 'bad', dev.error));
    const btn = (label, fn, cls = 'mini-btn') => {
      const b = el('button', cls, label);
      b.addEventListener('click', async () => {
        b.disabled = true;
        try { const r = await fn(); if (r?.say) { ctx.speak(r.say); } } catch (e) { ctx.speak(e.message); }
        render();
      });
      return b;
    };
    const post = (path, data = {}) => ctx.api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    if (dev.approval) {
      const a = dev.approval;
      const box = el('div', 'dev-approval');
      box.append(el('b', '', a.kind === 'yayin' ? 'Yayın onayı' : 'Geri alma onayı'));
      if (a.screenOnly) box.append(el('div', 'danger', 'Güvenlik dosyaları değişti: yalnızca bu düğmeyle onaylanır, sesle olmaz.'));
      if (a.kind === 'yayin' && dev.summary) box.append(el('div', 'note', `Notlar: ${dev.summary}`));
      box.append(btn('Onayla', () => post('/api/dev/decide', { id: a.id, ok: true }), a.screenOnly ? 'mini-btn danger' : 'mini-btn'), btn('Reddet', () => post('/api/dev/decide', { id: a.id, ok: false })));
      out.push(box);
    }
    if (dev.files?.length) {
      const sec = new Set(dev.security || []);
      if (sec.size) out.push(el('div', 'danger', `Güvenlik dosyaları değişti (${sec.size})`));
      const ul = el('ul', 'plain dev-files');
      for (const f of dev.files.slice(0, 40)) ul.append(el('li', sec.has(f) ? 'danger' : '', f));
      if (dev.files.length > 40) ul.append(el('li', 'note', `… ${dev.files.length - 40} dosya daha`));
      out.push(ul);
    }
    if (dev.tests || dev.build) {
      const t = el('div');
      t.append(el('span', `pill ${dev.tests?.ok ? 'ok' : 'bad'}`, dev.tests?.ok ? 'Testler geçti' : 'Testler geçmedi'), el('span', '', ' '), el('span', `pill ${dev.build?.ok ? 'ok' : 'bad'}`, dev.build?.ok ? 'Derleme tamam' : 'Derleme olmadı'));
      out.push(t);
      if (!dev.tests?.ok && dev.tests?.tail) out.push(el('pre', 'br-cmd', dev.tests.tail.slice(-800)));
      if (!dev.build?.ok && dev.build?.tail) out.push(el('pre', 'br-cmd', dev.build.tail.slice(-600)));
    }
    if (dev.summary && !dev.approval) out.push(el('div', 'note', dev.summary));
    if (dev.stat) out.push(el('pre', 'br-cmd', dev.stat.split('\n').slice(-6).join('\n')));
    if (dev.status === 'calisiyor' && dev.log) out.push(el('pre', 'br-live', dev.log.slice(-1200)));
    if (dev.published) out.push(el('div', 'note', `Son yayın: ${new Date(dev.published.at).toLocaleString('tr-TR')} · sürüm ${String(dev.published.newVersion || '?').slice(0, 8)} (önceki ${String(dev.published.prevVersion || '?').slice(0, 8)})`));
    const bar = el('div', 'dev-bar');
    if (dev.status === 'hazir') bar.append(btn('Yayınla', () => post('/api/dev/publish')));
    if (dev.published && !dev.approval && dev.status === 'yayinlandi') bar.append(btn('Geri al', () => post('/api/dev/rollback')));
    if (['calisiyor', 'hazir', 'basarisiz', 'onay-bekliyor', 'degisiklik-yok'].includes(dev.status)) bar.append(btn('İptal', () => post('/api/dev/cancel')));
    if (dev.files?.length) {
      const pre = el('pre', 'br-cmd dev-diff');
      pre.hidden = true;
      const b = el('button', 'link mini-btn', 'Farkı gör');
      b.addEventListener('click', async () => {
        if (!pre.hidden) { pre.hidden = true; return; }
        try { pre.textContent = (await ctx.api('/api/dev/diff')).diff || '(fark yok)'; } catch (e) { pre.textContent = e.message; }
        pre.hidden = false;
      });
      bar.append(b);
      out.push(bar, pre);
    } else out.push(bar);
    body.replaceChildren(...out);
    function render() { gelistirme(body).catch(() => {}); }
    return null;
  }

  function notlar(body) {
    const ta = el('textarea', 'notes');
    ta.placeholder = 'Notlar bu cihazda kalır...';
    ta.value = localStorage.getItem(NOTES) || '';
    ta.addEventListener('input', () => localStorage.setItem(NOTES, ta.value));
    body.append(ta);
    return null;
  }

  async function arastirma(body) {
    const { jobs = [] } = await ctx.api('/api/research');
    if (!jobs.length) { body.replaceChildren(el('p', 'note', 'Henüz araştırma yok. "Nerv, ... araştır" de.')); return; }
    const ul = el('ul', 'plain jobs');
    for (const j of jobs.slice(0, 8)) {
      const li = el('li');
      li.append(el('span', `pill ${j.status === 'bitti' ? 'ok' : j.status === 'hata' ? 'bad' : ''}`, j.status), el('span', '', ` ${j.topic}`));
      if (j.status === 'bitti') {
        const b = el('button', 'link mini-btn', 'Oku');
        b.addEventListener('click', () => ctx.openReport(j.id));
        li.append(b);
      }
      ul.append(li);
    }
    body.replaceChildren(ul);
  }

  async function projeler(body) {
    const { projects = [], beyin = [], tasks = [] } = await ctx.api('/api/projects');
    if (!projects.length && !beyin.length && !tasks.length) { body.replaceChildren(el('p', 'note', 'Proje yok. Projeler durumlarını Drive\'daki Nerv-Beyin klasörüne yazınca burada görünür. Not için: "Nerv, X projesine şunu not et".')); return; }
    const ul = el('ul', 'plain');
    // Nerv-Beyin: projelerin kendi durum raporlari
    for (const p of beyin) {
      const li = el('li');
      li.append(el('b', '', p.project), el('span', 'note', ` · ${String(p.updated || '').replace('T', ' ').slice(0, 16)}`));
      const b = el('button', 'link mini-btn', 'Oku');
      b.addEventListener('click', () => ctx.openReport(p.id, 'drive'));
      li.append(b);
      if (p.ozet) li.append(el('div', 'note', p.ozet));
      if (p.bekleyen) li.append(el('div', 'note', `Senden beklenen: ${p.bekleyen}`));
      ul.append(li);
    }
    const STATE = { bekliyor: 'Drive\'a yazılmayı bekliyor', gonderildi: 'yazılıyor', yazildi: '' };
    for (const t of tasks.slice(0, 5)) {
      const li = el('li');
      const state = STATE[t.state] || '';
      li.append(el('span', 'note', `Görev → ${t.proje}: `), el('span', '', t.baslik), el('span', 'note', ` · ${t.durum || 'yeni'}${state ? `, ${state}` : ''}${t.error ? ` (${t.error})` : ''}`));
      ul.append(li);
    }
    for (const p of projects) {
      const li = el('li');
      li.append(el('b', '', p.name), el('span', 'note', ` · ${p.notes} not${p.research ? `, ${p.research} araştırma` : ''}`));
      if (p.last) li.append(el('div', 'note', p.last));
      ul.append(li);
    }
    body.replaceChildren(ul);
  }

  async function raporlar(body) {
    const { reports = [], status = {} } = await ctx.api('/api/drive/reports');
    if (!status.connected && !reports.length) { body.replaceChildren(el('p', 'note', 'Google Drive bağlı değil. Ayarlar > Google Drive raporları.')); return; }
    if (!reports.length) { body.replaceChildren(el('p', 'note', status.lastError || `"${status.folderName}" klasöründe henüz rapor yok.`)); return; }
    const ul = el('ul', 'plain jobs');
    for (const r of [...reports].sort((a, b) => b.changedAt - a.changedAt).slice(0, 8)) {
      const li = el('li');
      li.append(el('b', '', r.project), el('span', 'note', ` · ${new Date(r.modifiedTime).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}`));
      if (!r.unsupported) {
        const b = el('button', 'link mini-btn', 'Oku');
        b.addEventListener('click', () => ctx.openReport(r.id, 'drive'));
        li.append(b);
      }
      li.append(el('div', 'note', r.summary));
      ul.append(li);
    }
    body.replaceChildren(ul);
  }

  async function hafiza(body) {
    const s = await ctx.api('/api/kb');
    const edit = el('button', 'link mini-btn', 'Düzenle');
    edit.addEventListener('click', () => ctx.openMemory?.());
    if (!s.items.length && !s.docs.length) {
      body.replaceChildren(el('p', 'note', 'Hafıza boş. Ayarlar > Hafıza bölümünden ekle ya da "Nerv, bunu hatırla: ..." de.'), edit);
      return;
    }
    const ul = el('ul', 'plain kb-list kb-panel');
    for (const [kind, label] of Object.entries(s.kinds)) {
      const items = s.items.filter((i) => i.kind === kind);
      if (!items.length) continue;
      ul.append(el('li', 'kb-kind', label));
      for (const i of items) { const li = el('li'); li.append(el('b', '', i.title), el('div', 'kb-text', i.text)); ul.append(li); }
    }
    if (s.docs.length) {
      ul.append(el('li', 'kb-kind', 'Belgeler'));
      for (const d of s.docs) { const li = el('li'); li.append(el('b', '', d.title), el('div', 'kb-text', d.summary)); ul.append(li); }
    }
    body.replaceChildren(edit, ul);
  }

  function web(body, cfg, title) {
    const open = el('button', 'link mini-btn', 'Pencerede aç');
    open.addEventListener('click', () => ctx.openWindow(cfg.url));
    title.textContent = (() => { try { return new URL(cfg.url).hostname.replace(/^www\./, ''); } catch { return 'Web'; } })();
    title.after(open);
    const note = el('p', 'note', 'Yükleniyor...');
    body.append(note);
    let alive = true;
    ctx.api(`/api/frameable?url=${encodeURIComponent(cfg.url)}`).then((r) => {
      if (!alive) return;
      if (!r.ok) {
        note.textContent = `${title.textContent} panel içinde açılmaya izin vermiyor. "Pencerede aç" ile ayrı pencerede açabilirsin.`;
        return;
      }
      const f = el('iframe', 'web-frame');
      f.src = cfg.url;
      f.referrerPolicy = 'no-referrer';
      f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
      body.replaceChildren(f);
    }).catch((e) => { note.textContent = e.message; });
    return () => { alive = false; };
  }

  function set(slot, type, url) {
    if (!SLOTS.includes(slot) || !TYPES[type]) return false;
    // Sohbet yalnizca bir panelde olabilir: once eskisini kaldir
    if (type === 'sohbet') for (const s of SLOTS) if (s !== slot && layout[s].type === 'sohbet') { layout[s] = { type: 'bos' }; render(s); }
    layout[slot] = type === 'web' ? { type, url } : { type };
    save();
    render(slot);
    return true;
  }

  // Once sohbet olmayanlar, sonra sohbet (liste tek)
  for (const slot of SLOTS) render(slot);

  return {
    set,
    layout: () => ({ ...layout }),
    refresh(type) { for (const s of SLOTS) if (!type || layout[s].type === type) render(s); },
  };
}
