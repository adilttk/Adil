// Dinleme bekcisi: mikrofon "acik" gorunurken gercekte olmus olabilir (iOS: ses calma, arka plan,
// cagri, Siri sonrasi iz biter ya da susturulur, ses baglami "interrupted" olur, VAD'a kare gelmez).
// Bekci durumu olcer, kendiliginden yeniden kurar (artan beklemeyle, sonsuz dongu olmadan);
// kuramazsa dokunus ister. Saf mantik: tarayici nesneleri disaridan verilir (testte sahteleri).

export const FRAME_STALE_MS = 4000; // bu kadar suredir VAD'a ses karesi gelmiyorsa dinleme olmus sayilir
export const TAP_AFTER_FAILS = 3; // art arda bu kadar basarisiz denemeden sonra dokunus istenir
export const MAX_BACKOFF_MS = 60_000;

/**
 * Mikrofonun gercek sagligi.
 * @returns {{ok:boolean, why:string}}
 */
export function micHealth({ listening, track, ctxState, lastFrameAt, now }) {
  if (!listening) return { ok: false, why: 'dinleme durmuş' };
  if (!track) return { ok: false, why: 'mikrofon izi yok' };
  if (track.readyState !== 'live') return { ok: false, why: 'mikrofon izi bitmiş' };
  if (track.enabled === false) return { ok: false, why: 'mikrofon izi kapalı' };
  if (track.muted) return { ok: false, why: 'mikrofon sistem tarafından susturulmuş' };
  if (ctxState && ctxState !== 'running') return { ok: false, why: `ses bağlamı ${ctxState === 'interrupted' ? 'kesintide' : 'askıda'}` };
  if (now - (lastFrameAt || 0) > FRAME_STALE_MS) return { ok: false, why: 'mikrofondan ses gelmiyor' };
  return { ok: true, why: '' };
}

export const backoffMs = (fails) => (fails <= 0 ? 0 : Math.min(MAX_BACKOFF_MS, 2000 * 2 ** (fails - 1)));

/**
 * @param {{
 *  now?: () => number,
 *  active: () => boolean,              // dinleme modunda, Nerv konusmuyor, sayfa gorunur
 *  probe: () => {listening:boolean, track:any, ctxState?:string, lastFrameAt:number},
 *  resumeCtx: () => Promise<void>,     // AudioContext.resume()
 *  restart: () => Promise<void>,       // VAD durdur + yeniden baslat (yeni getUserMedia)
 *  onChange?: (g:object) => void,
 *  settleMs?: number,
 * }} deps
 */
export function createMicGuard(deps) {
  const now = deps.now || Date.now;
  const g = { down: false, why: '', needTap: false, fails: 0, restarts: 0, nextAt: 0, busy: false, last: '' };
  const changed = () => deps.onChange?.(snapshot());
  const snapshot = () => ({ down: g.down, why: g.why, needTap: g.needTap, fails: g.fails, restarts: g.restarts, busy: g.busy });
  const health = () => micHealth({ ...deps.probe(), now: now() });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function repair({ tap = false } = {}) {
    g.busy = true;
    changed();
    try {
      const p = deps.probe();
      // Once ucuz yol: yalnizca ses baglami askidaysa uyandir
      if (p.ctxState && p.ctxState !== 'running') {
        await deps.resumeCtx().catch(() => {});
        await wait(deps.settleMs ?? 400);
        if (health().ok) { g.restarts += 1; return true; }
      }
      await deps.restart();
      g.restarts += 1;
      return true;
    } catch (e) {
      // iOS dokunus olmadan mikrofonu vermiyor
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') && !tap) g.needTap = true;
      g.last = e?.message || String(e);
      return false;
    } finally {
      g.busy = false;
    }
  }

  return {
    get state() { return snapshot(); },
    health,
    /** Periyodik ya da olaylarla cagrilir. */
    async check() {
      if (!deps.active()) return 'pasif';
      const h = health();
      if (h.ok) {
        if (g.down || g.fails) { g.down = false; g.why = ''; g.fails = 0; g.needTap = false; g.nextAt = 0; changed(); }
        return 'iyi';
      }
      const wasDown = g.down;
      g.down = true;
      g.why = h.why;
      if (!wasDown) changed();
      if (g.busy || g.needTap || now() < g.nextAt) return 'bekliyor';
      g.fails += 1;
      g.nextAt = now() + backoffMs(g.fails);
      if (g.fails > TAP_AFTER_FAILS) { g.needTap = true; changed(); return 'dokunus'; }
      await repair();
      changed();
      return 'onarildi';
    },
    /** "Dinlemeyi aç" dokunusu: beklemeyi atlar, dokunus aninda yeniden kurar. */
    async tap() {
      g.needTap = false;
      g.fails = 0;
      g.nextAt = 0;
      const ok = await repair({ tap: true });
      if (!ok) g.needTap = true;
      changed();
      return ok;
    },
    /** Dinleme bilerek durdurulunca. */
    reset() { Object.assign(g, { down: false, why: '', needTap: false, fails: 0, nextAt: 0 }); changed(); },
  };
}
