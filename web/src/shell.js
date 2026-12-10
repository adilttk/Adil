// Nerv 1.0 kabugu: tema, cihazlar arasi tercihler, ayar arama, ilk acilis rehberi,
// ust durum satiri, yenilikler ve yardimci guncelleme dugmesi.
import { installGuide, isStandalone } from './install.js';
import { VERSION, NEWS, THEMES, matchesQuery, stateLine, newer } from './ux.js';

const THEME_COLOR = { enerji: '#060b24', gunduz: '#f3f5f9', sade: '#0d0e12' };

export function applyTheme(id) {
  const t = THEMES.some((x) => x.id === id) ? id : 'enerji';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEME_COLOR[t]);
  for (const b of document.querySelectorAll('.theme-card')) b.setAttribute('aria-pressed', String(b.dataset.theme === t));
  return t;
}

/** Tema kartlari (Ayarlar ve rehber ayni bileseni kullanir). */
export function themeCards(box, current, onPick) {
  box.replaceChildren();
  for (const t of THEMES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-card';
    b.dataset.theme = t.id;
    b.setAttribute('aria-pressed', String(t.id === current));
    const sw = document.createElement('span');
    sw.className = `sw ${t.id}`;
    const tx = document.createElement('span');
    tx.append(t.name, Object.assign(document.createElement('small'), { textContent: ` ${t.hint}` }));
    b.append(sw, tx);
    b.addEventListener('click', () => onPick(t.id));
    box.append(b);
  }
}

/**
 * Tercihler: yerelde hemen uygulanir, sunucuya da yazilir; baska cihazdaki secim acilista gelir.
 * apply(key, value): degeri sayfaya uygular.
 */
export function createPrefs({ api, apply }) {
  let pending = {};
  let timer = null;
  const flush = async () => {
    const body = pending;
    pending = {};
    try { await api('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { /* sonra yine denenir */ pending = { ...body, ...pending }; }
  };
  return {
    set(key, value) {
      apply(key, value);
      pending[key] = value;
      clearTimeout(timer);
      timer = setTimeout(flush, 400);
    },
    async pull() {
      try {
        const { prefs } = await api('/api/prefs');
        for (const [k, v] of Object.entries(prefs || {})) apply(k, v);
        return prefs || {};
      } catch { return {}; }
    },
  };
}

/** Ayarlarda ara: eslesmeyen satirlar ve bos bolumler gizlenir. */
export function initSettingsSearch($) {
  const input = $('set-search');
  const run = () => {
    const q = input.value.trim();
    let any = false;
    for (const sec of document.querySelectorAll('#view-settings .sec')) {
      const title = sec.querySelector('h3')?.textContent || '';
      const secHit = q && matchesQuery(title, q);
      let shown = 0;
      for (const item of sec.children) {
        if (item.tagName === 'H3') continue;
        const hit = !q || secHit || matchesQuery(item.textContent, q);
        item.hidden = !hit;
        if (hit) shown++;
      }
      sec.hidden = shown === 0;
      if (shown) any = true;
    }
    $('set-noresult').hidden = any;
  };
  input.addEventListener('input', run);
  return { reset() { input.value = ''; run(); } };
}

/** Ust durum satiri: bagli makine · mod · guven. 15 sn'de bir. */
export function startStateLine($, api) {
  const draw = (b) => {
    const s = stateLine(b);
    const el = $('state-line');
    el.replaceChildren();
    const dot = document.createElement('i');
    dot.className = `dot${s.on ? ' on' : ''}`;
    el.append(dot, document.createTextNode(s.text));
  };
  let last = null;
  const tick = async () => {
    if (document.hidden && last) return;
    try { last = await api('/api/bridge'); } catch { /* son bilineni goster */ }
    draw(last);
  };
  tick();
  setInterval(tick, 30000);
  return { refresh: tick, last: () => last };
}

/** Surum etiketi ve "yenilikler" satiri (ana ekranda her surumde bir kez). */
export function showVersion($, store) {
  $('hud-ver').textContent = ` ${VERSION.replace(/\.0$/, '')}`;
  $('set-version').textContent = VERSION;
  $('set-news').textContent = NEWS;
  $('news-text').textContent = NEWS;
  // Ilk kurulumda (rehber gosterilecekken) haber satiri gosterilmez
  $('news').hidden = store.get('seenVersion') === VERSION || !store.get('onboarded');
  $('news-ok').addEventListener('click', () => { store.set('seenVersion', VERSION); $('news').hidden = true; });
  if (!store.get('onboarded')) store.set('seenVersion', VERSION);
}

/** Ayarlar > Yardimciyi guncelle: etkin makinenin surumu ile sitedeki surum karsilastirilir. */
export async function showHelperUpdate($, api) {
  const info = $('set-upd-info');
  const btn = $('set-upd-btn');
  btn.hidden = true;
  info.textContent = 'Kontrol ediliyor...';
  try {
    const [m, b] = await Promise.all([fetch('/yardimci/manifest.json', { cache: 'no-store' }).then((r) => r.json()), api('/api/bridge')]);
    if (!b.paired) { info.textContent = `Sitedeki sürüm ${m.version}. Eşleşmiş makine yok.`; return; }
    const have = b.version || 'sürüm bilinmiyor (eski)';
    if (!b.online) { info.textContent = `${b.device}: ${have} · sitede ${m.version}. Makine çevrimdışı; açıkken güncellenir.`; return; }
    if (!b.version) {
      info.textContent = `${b.device}: ${have} · sitede ${m.version}. Düğmeyle dene; sonuç aşağıdaki günlükte görünür. Olmazsa sunucuda elle güncelleme komutunu çalıştır (KOPRU-KURULUM.md › Elle güncelleme).`;
    } else if (!newer(m.version, b.version)) { info.textContent = `${b.device}: ${b.version} · güncel.`; return; } else info.textContent = `${b.device}: ${b.version} · yeni sürüm ${m.version} var.`;
    btn.hidden = false;
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const pc = await api('/api/pc');
        await api('/api/pc/update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: pc.active }) });
        info.textContent = 'Güncelleme isteği gönderildi. Yardımcı dosyaları indirip doğrulayacak ve yeniden başlayacak (yarım dakika kadar).';
        btn.hidden = true;
        setTimeout(() => showHelperUpdate($, api), 30000);
      } catch (err) {
        info.textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    };
  } catch (err) {
    info.textContent = `Kontrol edilemedi: ${err.message}`;
  }
}

/**
 * Ilk acilis rehberi: 1) mikrofon izni 2) ses secimi 3) tema 4) kopru durumu.
 * ctx: { $, api, store, prefs, theme(), voiceTest(), voiceOptions(sel), saveVoice(id) }
 */
export function runOnboarding(ctx, { force = false } = {}) {
  const { $, store } = ctx;
  if (!force && store.get('onboarded')) return;
  const box = $('onboard');
  const steps = [
    {
      title: 'Mikrofon izni',
      text: 'Nerv seni duyabilsin diye mikrofon izni gerekiyor. Ses yalnızca konuştuğunda yazıya çevrilmek üzere gönderilir.',
      body: (b) => {
        const btn = Object.assign(document.createElement('button'), { className: 'primary', textContent: 'Mikrofona izin ver' });
        const out = Object.assign(document.createElement('p'), { className: 'note' });
        btn.onclick = async () => {
          try {
            const s = await navigator.mediaDevices.getUserMedia({ audio: true });
            s.getTracks().forEach((t) => t.stop());
            out.className = 'ob-ok';
            out.textContent = 'İzin verildi.';
          } catch {
            out.className = 'error';
            out.textContent = 'İzin verilmedi; adres çubuğundaki kilit simgesinden mikrofona izin ver.';
          }
        };
        b.append(btn, out);
      },
    },
    {
      title: 'Nerv\'in sesi',
      text: 'Cihazdaki en doğal Türkçe ses seçildi. İstersen değiştir ve dinle.',
      body: (b) => {
        const sel = document.createElement('select');
        ctx.voiceOptions(sel);
        sel.onchange = () => ctx.saveVoice(sel.value);
        const test = Object.assign(document.createElement('button'), { textContent: 'Dinle' });
        test.onclick = () => ctx.voiceTest();
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;align-items:center';
        row.append(sel, test);
        b.append(row);
      },
    },
    {
      title: 'Tema seç',
      text: 'Tek dokunuşla değişir; sonra Ayarlar › Görünüm\'den de değiştirebilirsin.',
      body: (b) => {
        const t = document.createElement('div');
        t.className = 'themes';
        themeCards(t, ctx.theme(), (id) => { ctx.prefs.set('theme', id); });
        b.append(t);
      },
    },
    {
      title: 'Bilgisayar köprüsü',
      text: 'Sunucudaki Claude bağlıysa iş isteklerin oraya gider; değilse Nerv kendisi cevaplar.',
      body: async (b) => {
        const p = Object.assign(document.createElement('p'), { textContent: 'Bakılıyor...' });
        b.append(p);
        try {
          const s = stateLine(await ctx.api('/api/bridge'));
          p.className = s.on ? 'ob-ok' : 'note';
          p.textContent = s.on ? s.text : `${s.text}. Kurmak için: Ayarlar › Bilgisayar ve Claude köprüsü (KOPRU-KURULUM.md).`;
        } catch (err) {
          p.textContent = err.message;
        }
      },
    },
  ];
  // Uygulama olarak acilmadiysa: telefona/bilgisayara kurulum adimi
  if (!isStandalone()) {
    steps.push({
      title: 'Uygulama gibi kur',
      text: 'Nerv tam ekran açılsın ve onay isteklerini bildirim olarak al.',
      body: (b) => { installGuide(b); },
    });
  }
  let i = 0;
  const done = () => { box.hidden = true; store.set('onboarded', '1'); };
  const draw = () => {
    const s = steps[i];
    const dots = box.querySelector('.ob-steps');
    if (dots.children.length !== steps.length) dots.replaceChildren(...steps.map(() => document.createElement('i')));
    dots.querySelectorAll('i').forEach((el, k) => el.classList.toggle('on', k <= i));
    $('ob-title').textContent = `${i + 1}/${steps.length} · ${s.title}`;
    $('ob-text').textContent = s.text;
    const body = $('ob-body');
    body.replaceChildren();
    s.body(body);
    $('ob-next').textContent = i === steps.length - 1 ? 'Başla' : 'İleri';
  };
  $('ob-next').onclick = () => { if (i === steps.length - 1) done(); else { i++; draw(); } };
  $('ob-skip').onclick = done;
  box.hidden = false;
  draw();
}
