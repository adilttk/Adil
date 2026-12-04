// Konusma sirasi kurallari: hangi ses parcasi Adil'indir, hangisi Nerv'in kendi sesi?
// Tarayicidan ve Node testlerinden bagimsiz, saf fonksiyonlar.

/** Nerv sustuktan sonra bu kadar sure icinde baslayan ses, hoparlorden gelen yanki sayilir. */
export const ECHO_TAIL_MS = 800;

/** Soz kesmek icin Nerv konusurken gereken kesintisiz konusma suresi. */
export const BARGE_MS = 700;

/**
 * Bu ses parcasi Nerv'in kendi sesi mi (sunucuya gonderilmemeli mi)?
 * @param {{segStart:number, speaking:boolean, speakingEndedAt:number, barged:boolean}} s
 */
export function isOwnVoice({ segStart, speaking, speakingEndedAt, barged }) {
  if (barged) return false; // Adil gercekten araya girdi; bu parca onun
  if (speaking) return true; // Nerv hala konusuyor
  return segStart <= speakingEndedAt + ECHO_TAIL_MS; // konusurken ya da hemen sonra basladi
}
