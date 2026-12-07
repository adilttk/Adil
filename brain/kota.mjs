// Cloudflare ucretsiz plan siniri dolunca (ya da beyin cokunce) sayfa yine de JSON alir,
// boylece "Beyne ulasilamadi" yerine gercek nedeni gosterebilir.
export const KOTA_MSG = 'Cloudflare ücretsiz planının günlük sınırı doldu. Her gün 03:00\'te (Türkiye saati) sıfırlanır.';
export const isQuota = (e) => /exceeded allowed|free tier|daily .*limit/i.test(String(e?.message || e || ''));

export function quotaResponse(e) {
  const msg = String(e?.message || e || '');
  const quota = isQuota(e);
  return new Response(JSON.stringify({
    error: quota ? KOTA_MSG : 'Beyinde bir hata oldu.',
    detail: msg.slice(0, 300),
    code: quota ? 'kota' : 'beyin',
  }), { status: quota ? 503 : 500, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
