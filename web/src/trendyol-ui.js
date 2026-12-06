// Trendyol: Ayarlar bolumu, panel ve urun taslagi ekrani.
// Anahtarlar yalnizca gonderilir, geri okunmaz. Taslak Trendyol'a yalnizca bu ekrandaki
// "Trendyol'a gonder" dugmesi ve ardindan gelen onay penceresiyle (ya da Nerv'e sesli "onayla") gider.

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const money = (n) => `${Number(n || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} TL`;
const STATUS = { taslak: 'taslak', gönderildi: 'gönderildi', 'onaya gitti': 'onaya gitti', reddedildi: 'reddedildi', hata: 'hata' };

/** 1200x1800 beyaz zeminli JPEG (Trendyol'un istedigi boyut). */
async function toTrendyolJpeg(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 1800;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  const s = Math.min(c.width / bmp.width, c.height / bmp.height);
  const w = bmp.width * s;
  const h = bmp.height * s;
  g.drawImage(bmp, (c.width - w) / 2, (c.height - h) / 2, w, h);
  for (const q of [0.88, 0.8, 0.7, 0.6]) {
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
    if (blob.size < 1_400_000) return blob;
  }
  throw new Error('Görsel küçültülemedi.');
}

/**
 * @param {{$:(id:string)=>HTMLElement, api:Function, show:(v:string)=>void, log:Function, speak:Function, refreshPanels:()=>void, openSettings:()=>void}} ctx
 */
export function initTrendyol(ctx) {
  const { $, api } = ctx;
  const json = (o) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
  let draft = null; // acik taslak

  // ---- Ayarlar -------------------------------------------------------------
  async function showSettings(msg) {
    try {
      const { status: s } = await api('/api/trendyol');
      $('set-ty-seller').value = s.sellerId;
      $('set-ty-env').value = s.env;
      $('set-ty-low').value = String(s.lowStock);
      $('set-ty-screen').checked = s.notifyScreen;
      $('set-ty-voice').checked = s.notifyVoice;
      $('set-ty-key').placeholder = s.configured ? 'Kayıtlı (değiştirmek için yeni anahtarı yaz)' : 'API Key';
      $('set-ty-secret').placeholder = s.configured ? 'Kayıtlı (boş bırak)' : 'API Secret';
      $('set-ty-off').hidden = !s.configured;
      $('set-ty-test').hidden = !s.configured;
      const line = !s.configured ? 'Bağlı değil.' : s.lastError ? `Son hata: ${s.lastError}` : s.lastOk ? `Bağlı · son başarılı okuma ${new Date(s.lastOk).toLocaleString('tr-TR')}.` : 'Kayıtlı, henüz denenmedi.';
      $('set-ty-info').textContent = [msg, line].filter(Boolean).join(' ');
    } catch (e) {
      $('set-ty-info').textContent = e.message;
    }
  }
  async function saveSettings(extra = {}) {
    await api('/api/trendyol/settings', { method: 'POST', ...json({ sellerId: $('set-ty-seller').value, apiKey: $('set-ty-key').value, apiSecret: $('set-ty-secret').value, env: $('set-ty-env').value, lowStock: $('set-ty-low').value, notifyScreen: $('set-ty-screen').checked, notifyVoice: $('set-ty-voice').checked, ...extra }) });
    $('set-ty-key').value = '';
    $('set-ty-secret').value = '';
  }
  $('set-ty-save').addEventListener('click', async () => {
    try { await saveSettings(); const r = await api('/api/trendyol/test', { method: 'POST' }); showSettings(r.ok ? 'Kaydedildi, bağlantı çalışıyor.' : `Kaydedildi ama: ${r.message}`); ctx.refreshPanels(); } catch (e) { $('set-ty-info').textContent = e.message; }
  });
  $('set-ty-test').addEventListener('click', async () => {
    $('set-ty-info').textContent = 'Deneniyor...';
    try { const r = await api('/api/trendyol/test', { method: 'POST' }); showSettings(r.message); } catch (e) { $('set-ty-info').textContent = e.message; }
  });
  $('set-ty-off').addEventListener('click', async () => {
    if (!confirm('Trendyol bağlantısı kaldırılsın mı? Kayıtlı API anahtarları silinir (taslaklar ve günlük kalır).')) return;
    try { await api('/api/trendyol', { method: 'DELETE' }); showSettings('Kaldırıldı.'); ctx.refreshPanels(); } catch (e) { $('set-ty-info').textContent = e.message; }
  });
  for (const id of ['set-ty-screen', 'set-ty-voice', 'set-ty-low']) $(id).addEventListener('change', async () => { try { await saveSettings(); showSettings('Kaydedildi.'); } catch (e) { $('set-ty-info').textContent = e.message; } });

  // ---- Panel ---------------------------------------------------------------
  async function panel(body) {
    const r = await api('/api/trendyol');
    if (!r.status.configured) {
      const b = el('button', 'link mini-btn', 'Ayarlar › Trendyol');
      b.addEventListener('click', () => ctx.openSettings());
      body.replaceChildren(el('p', 'note', 'Trendyol bağlı değil.'), b);
      return;
    }
    const s = r.snapshot || {};
    const o = s.orders;
    const boxes = el('div', 'ty-boxes');
    const box = (label, value, sub, bad) => { const d = el('div', `ty-box${bad ? ' bad' : ''}`); d.append(el('b', '', value), el('span', '', label)); if (sub) d.append(el('small', '', sub)); boxes.append(d); };
    if (o) {
      box('bugün', String(o.today.count), money(o.today.revenue));
      box('dün', String(o.yesterday.count), money(o.yesterday.revenue));
      box('hazırlanacak', String((o.byStatus.Created || 0) + (o.byStatus.Picking || 0) + (o.byStatus.Invoiced || 0)), o.urgent.length ? `${o.urgent.length} acil` : '', o.urgent.length > 0);
    }
    if (s.questions) box('cevapsız soru', String(s.questions.length), '', s.questions.length > 0);
    if (s.products) { box('stoku az', String(s.products.low.length), '', s.products.low.length > 0); box('reddedilen', String(s.products.rejected.length), s.products.pending.length ? `${s.products.pending.length} onay bekliyor` : '', s.products.rejected.length > 0); }
    if (s.claims) box('iade talebi', String(s.claims.length), '', s.claims.length > 0);
    const parts = [boxes];
    const list = (title, items) => { if (!items.length) return; const ul = el('ul', 'plain'); ul.append(el('li', 'kb-kind', title)); for (const t of items) ul.append(el('li', '', t)); parts.push(ul); };
    if (o) list('Teslim süresi dolmak üzere', o.urgent.slice(0, 5).map((x) => `${x.orderNumber} · ${x.lines.map((l) => l.productName).join(', ').slice(0, 60)} · ${new Date(x.deadline).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`));
    if (s.questions) list('Cevap bekleyen sorular', s.questions.slice(0, 5).map((q) => `${q.productName.slice(0, 40)}: "${q.text.slice(0, 120)}"`));
    if (s.products) list('Stoku azalan', s.products.low.slice(0, 5).map((p) => `${p.title.slice(0, 60)} · ${p.quantity} adet`));
    if (s.products) list('Reddedilen', s.products.rejected.slice(0, 3).map((p) => `${p.title.slice(0, 60)}${p.reasons.length ? ` · ${p.reasons[0]}` : ''}`));
    const errs = Object.entries(s.errors || {});
    if (errs.length) parts.push(el('p', 'note', `Okunamadı: ${errs.map(([k, v]) => `${k} (${v})`).join('; ')}`));
    // Taslaklar
    const dl = el('ul', 'plain');
    dl.append(el('li', 'kb-kind', 'Ürün taslakları'));
    const neu = el('button', 'link mini-btn', '+ Yeni ürün');
    neu.addEventListener('click', async () => { try { const x = await api('/api/trendyol/drafts', { method: 'POST', ...json({}) }); openDraft(x.draft.id); } catch (e) { ctx.log('err', e.message); } });
    dl.append(neu);
    for (const d of r.drafts.slice(0, 6)) {
      const li = el('li');
      const open = el('button', 'link mini-btn', 'Aç');
      open.addEventListener('click', () => openDraft(d.id));
      li.append(el('span', `pill ${d.status === 'onaya gitti' ? 'ok' : d.status === 'reddedildi' || d.status === 'hata' ? 'bad' : ''}`, STATUS[d.status] || d.status), el('span', '', ` ${d.title}${d.status === 'taslak' && d.missing ? ` · ${d.missing} eksik` : ''}`), open);
      dl.append(li);
    }
    parts.push(dl);
    if (r.log.length) list('Gönderim günlüğü', r.log.slice(0, 4).map((e) => `${new Date(e.at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${e.title} · ${e.status}${e.error ? ` (${e.error})` : ''}${e.result?.reasons?.length ? ` (${e.result.reasons[0]})` : ''}`));
    parts.push(el('p', 'note', `Güncelleme: ${s.at ? new Date(s.at).toLocaleTimeString('tr-TR') : '-'}`));
    body.replaceChildren(...parts);
  }

  // ---- Taslak ekrani ----------------------------------------------------------
  const F = ['title', 'description', 'barcode', 'stockCode', 'productMainId', 'listPrice', 'salePrice', 'vatRate', 'quantity', 'dimensionalWeight', 'deliveryDuration'];

  function render(r) {
    draft = r.draft;
    const f = draft.fields;
    for (const k of F) $(`ty-${k}`).value = f[k] ?? '';
    $('ty-brand').value = f.brandName || '';
    $('ty-brand-pick').replaceChildren(...(f.brandId ? [Object.assign(el('option', '', f.brandName || String(f.brandId)), { value: f.brandId })] : []));
    $('ty-category').value = '';
    const cats = draft.categories?.length ? draft.categories : f.categoryId ? [{ id: f.categoryId, path: f.categoryName || String(f.categoryId) }] : [];
    $('ty-category-pick').replaceChildren(...cats.map((c) => Object.assign(el('option', '', c.path), { value: c.id, selected: c.id === f.categoryId })));
    // Ozellikler
    const box = $('ty-attrs');
    box.replaceChildren(...draft.attributes.map((a) => {
      const lab = el('label', '', `${a.name}${a.required ? ' *' : ''}${a.varianter ? ' (varyant)' : ''}`);
      let input;
      if (a.values?.length) {
        input = el('select');
        input.append(Object.assign(el('option', '', '—'), { value: '' }));
        for (const v of a.values) input.append(Object.assign(el('option', '', v.name), { value: v.id, selected: v.id === a.valueId }));
        if (a.allowCustom && !a.valueId && a.value) input.append(Object.assign(el('option', '', a.value), { value: `x:${a.value}`, selected: true }));
      } else {
        input = Object.assign(el('input'), { type: 'text', value: a.value || '', placeholder: a.allowCustom ? 'Değer yaz' : '' });
      }
      input.dataset.attr = a.attributeId;
      lab.append(input);
      return lab;
    }));
    if (!draft.attributes.length) box.append(el('p', 'note', f.categoryId ? 'Bu kategoride özellik yok ya da okunamadı.' : 'Kategori seçince özellikler gelir.'));
    renderImages();
    $('ty-variants').value = (draft.variants || []).map((v) => [v.barcode, v.stockCode, v.quantity, v.salePrice ?? '', Object.entries(v.attrs || {}).map(([k, x]) => `${k}=${x}`).join('; ')].join(' | ')).join('\n');
    const miss = r.missing || [];
    const errs = r.errors || [];
    $('ty-state').textContent = `Durum: ${STATUS[draft.status] || draft.status}.${miss.length ? ` Eksik: ${miss.join(', ')}.` : ''}${errs.length ? ` ${errs.join(' ')}` : ''}${draft.result?.reasons?.length ? ` Trendyol: ${draft.result.reasons.join('; ')}` : draft.result?.message ? ` ${draft.result.message}` : ''}`;
    const locked = draft.status === 'gönderildi' || draft.status === 'onaya gitti';
    $('ty-send').disabled = locked || miss.length > 0 || errs.length > 0;
    $('ty-save').disabled = locked;
  }

  function renderImages() {
    const ul = $('ty-images');
    ul.replaceChildren(...(draft.fields.images || []).map((u, i) => {
      const li = el('li');
      const img = Object.assign(el('img', 'ty-thumb'), { src: u, alt: '' });
      const rm = el('button', 'link mini-btn', 'Kaldır');
      rm.addEventListener('click', () => { draft.fields.images.splice(i, 1); renderImages(); });
      li.append(img, el('span', 'note', u.replace(/^https:\/\//, '').slice(0, 60)), rm);
      return li;
    }));
  }

  function collect() {
    const b = {};
    for (const k of F) b[k] = $(`ty-${k}`).value;
    b.brandId = $('ty-brand-pick').value || undefined;
    b.brandName = $('ty-brand-pick').selectedOptions[0]?.textContent || $('ty-brand').value;
    const cat = $('ty-category-pick');
    if (cat.value) { b.categoryId = cat.value; b.categoryName = cat.selectedOptions[0]?.textContent; }
    b.images = draft.fields.images || [];
    b.attributes = [...$('ty-attrs').querySelectorAll('[data-attr]')].map((i) => {
      const v = i.value || '';
      if (i.tagName === 'SELECT') return v.startsWith('x:') ? { attributeId: i.dataset.attr, value: v.slice(2) } : { attributeId: i.dataset.attr, valueId: v || null, value: '' };
      return { attributeId: i.dataset.attr, value: v };
    });
    b.variants = $('ty-variants').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [barcode, stockCode, quantity, salePrice, attrs] = l.split('|').map((x) => (x || '').trim());
      return { barcode, stockCode, quantity, salePrice, attrs: Object.fromEntries((attrs || '').split(';').map((p) => p.split('=').map((x) => x.trim())).filter((p) => p[0] && p[1])) };
    });
    return b;
  }

  async function openDraft(id) {
    ctx.show('tydraft');
    $('ty-state').textContent = 'Yükleniyor...';
    try { render(await api(`/api/trendyol/drafts/${id}`)); } catch (e) { $('ty-state').textContent = e.message; }
  }

  async function save() {
    const r = await api(`/api/trendyol/drafts/${draft.id}`, { method: 'PUT', ...json(collect()) });
    render(r);
    return r;
  }

  $('ty-save').addEventListener('click', async () => { try { await save(); $('ty-state').textContent = `Kaydedildi. ${$('ty-state').textContent}`; } catch (e) { $('ty-state').textContent = e.message; } });
  $('ty-fill').addEventListener('click', async () => {
    const text = $('ty-tell').value.trim();
    if (!text) return;
    $('ty-state').textContent = 'Nerv taslağı dolduruyor...';
    try { await save(); render(await api(`/api/trendyol/drafts/${draft.id}/fill`, { method: 'POST', timeoutMs: 120000, ...json({ text }) })); $('ty-tell').value = ''; } catch (e) { $('ty-state').textContent = e.message; }
  });
  $('ty-brand-search').addEventListener('click', async () => {
    try {
      const { brands } = await api(`/api/trendyol/brands?q=${encodeURIComponent($('ty-brand').value)}`);
      $('ty-brand-pick').replaceChildren(...brands.map((b) => Object.assign(el('option', '', b.name), { value: b.id })));
      if (!brands.length) $('ty-state').textContent = 'Marka bulunamadı (Trendyol marka adında büyük/küçük harfe dikkat eder).';
    } catch (e) { $('ty-state').textContent = e.message; }
  });
  $('ty-category-search').addEventListener('click', async () => {
    try {
      const { categories } = await api(`/api/trendyol/categories?q=${encodeURIComponent($('ty-category').value)}`, { timeoutMs: 60000 });
      $('ty-category-pick').replaceChildren(...categories.map((c) => Object.assign(el('option', '', c.path), { value: c.id })));
      if (!categories.length) $('ty-state').textContent = 'Kategori bulunamadı, başka kelime dene.';
    } catch (e) { $('ty-state').textContent = e.message; }
  });
  $('ty-category-pick').addEventListener('change', () => save().catch((e) => { $('ty-state').textContent = e.message; }));
  $('ty-image-file').addEventListener('change', async (ev) => {
    const files = [...ev.target.files].slice(0, 8 - (draft.fields.images || []).length);
    for (const f of files) {
      try {
        $('ty-state').textContent = `Yükleniyor: ${f.name}`;
        const blob = await toTrendyolJpeg(f);
        const r = await api('/api/trendyol/images', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob, timeoutMs: 60000 });
        draft.fields.images = [...(draft.fields.images || []), r.url];
        renderImages();
      } catch (e) { $('ty-state').textContent = e.message; }
    }
    ev.target.value = '';
    save().catch((e) => { $('ty-state').textContent = e.message; });
  });
  $('ty-image-add').addEventListener('click', () => {
    const u = $('ty-image-url').value.trim();
    if (!/^https:\/\//i.test(u)) { $('ty-state').textContent = 'Görsel adresi https ile başlamalı.'; return; }
    draft.fields.images = [...(draft.fields.images || []), u].slice(0, 8);
    $('ty-image-url').value = '';
    renderImages();
  });
  $('ty-send').addEventListener('click', async () => {
    try {
      await save();
      const prep = await api(`/api/trendyol/drafts/${draft.id}/prepare`, { method: 'POST' });
      if (!confirm(`Trendyol'a gönderilsin mi?\n\n${prep.summary}${prep.items > 1 ? `\n(${prep.items} barkod)` : ''}\n\nGönderilen ürün Trendyol'un onayına gider.`)) { $('ty-state').textContent = 'Gönderilmedi.'; return; }
      const r = await api(`/api/trendyol/drafts/${draft.id}/send`, { method: 'POST', timeoutMs: 60000, ...json({ token: prep.token }) });
      render({ draft: r.draft, missing: [], errors: [] });
      $('ty-state').textContent = "Gönderildi. Trendyol'un sonucu gelince haber vereceğim.";
      ctx.refreshPanels();
    } catch (e) { $('ty-state').textContent = e.message; }
  });
  $('ty-delete').addEventListener('click', async () => {
    if (!confirm('Bu taslak silinsin mi?')) return;
    try { await api(`/api/trendyol/drafts/${draft.id}`, { method: 'DELETE' }); ctx.show('main'); ctx.refreshPanels(); } catch (e) { $('ty-state').textContent = e.message; }
  });
  $('ty-close').addEventListener('click', () => { ctx.show('main'); ctx.refreshPanels(); });

  // ---- Bildirim ------------------------------------------------------------------
  async function poll({ canSpeak }) {
    const { items = [], voice } = await api('/api/trendyol/announce');
    if (!items.length) return;
    ctx.refreshPanels();
    for (const x of items) {
      ctx.log('nerv', x.text);
      if (voice && canSpeak) await ctx.speak(x.text);
    }
  }

  return { showSettings, panel, openDraft, poll };
}
