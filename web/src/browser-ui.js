// Sunucudaki ekransiz tarayicinin sonucu: kisa sesli cumle + sohbette kart (ekran goruntusu, dokununca buyur).
// Goruntu yalnizca sifreyle (Authorization basligi) alinir; adres cubugunda sifre olmaz.

export const BROWSER_WAIT_MS = 75_000;
export const SINA_WAIT_MS = 150_000;
const POLL_MS = 1500;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * @param {{api:(p:string,o?:object)=>Promise<any>, auth:()=>string, logEl:()=>HTMLElement, speak:(t:string)=>void, log:(k:string,t:string)=>void, fetchImpl?:typeof fetch}} deps
 */
export function initBrowserUi(deps) {
  const fetchImpl = deps.fetchImpl || ((...a) => fetch(...a));
  let waiting = null;

  async function image(n) {
    const r = await fetchImpl(`/api/browser/shot?n=${encodeURIComponent(n)}`, { headers: { authorization: deps.auth() } });
    if (!r.ok) return null;
    return URL.createObjectURL(await r.blob());
  }

  function viewer(src, alt) {
    const box = el('div', 'shot-view');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Ekran görüntüsü');
    const bar = el('div', 'br-ov-top');
    const x = el('button', 'br-ov-x', 'Kapat ✕');
    x.type = 'button';
    bar.append(el('b', '', 'Sunucudaki tarayıcı'), x);
    const img = el('img');
    img.src = src;
    img.alt = alt;
    const body = el('div', 'shot-view-body');
    body.append(img);
    box.append(bar, body);
    const close = () => { box.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    x.addEventListener('click', close);
    document.addEventListener('keydown', key);
    document.body.append(box);
  }

  async function card(last) {
    const li = el('li', last.ok ? 'nerv browser-card' : 'err browser-card');
    li.append(el('span', '', `Tarayıcı: ${last.say}`));
    if (last.title || last.url) {
      const meta = el('small', 'browser-meta', [last.title, last.url].filter(Boolean).join(' · '));
      li.append(el('br'), meta);
    }
    if (last.op === 'sina' && last.text) li.append(el('pre', 'browser-lines', last.text));
    if (last.shot) {
      const src = await image(last.shot).catch(() => null);
      if (src) {
        const img = el('img', 'browser-shot');
        img.src = src;
        img.alt = last.title ? `Ekran görüntüsü: ${last.title}` : 'Ekran görüntüsü';
        img.loading = 'lazy';
        img.addEventListener('click', () => viewer(src, img.alt));
        li.append(el('br'), img);
      }
    }
    const btns = el('div', 'row-btns');
    if (last.url) {
      const a = el('a', 'btn-link', last.video ? '▶︎ Telefonda aç' : 'Telefonda aç');
      a.href = last.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      btns.append(a);
    }
    if (btns.childNodes.length) li.append(btns);
    deps.logEl().prepend(li);
    return li;
  }

  async function follow(id, op) {
    const until = Date.now() + (op === 'sina' ? SINA_WAIT_MS : BROWSER_WAIT_MS);
    waiting = id;
    while (Date.now() < until && waiting === id) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      let st;
      try { st = await deps.api('/api/browser'); } catch { continue; }
      const last = st?.last;
      if (last && last.req === id) {
        waiting = null;
        await card(last);
        deps.speak(last.say);
        return last;
      }
    }
    if (waiting === id) {
      waiting = null;
      deps.log('err', 'Sunucudaki tarayıcıdan cevap gelmedi. Yardımcı bağlı mı, Ayarlar\'dan bak.');
      deps.speak('Tarayıcıdan cevap gelmedi.');
    }
    return null;
  }

  return {
    onAction(a) { if (a?.id) return follow(a.id, a.op); return null; },
    card,
  };
}
