// Nerv'in beyni. Cihazdan ve barindirma yerinden bagimsizdir:
// disaridan bir "store" (get/set JSON) alir, web Request -> Response dondurur.
// Kulak/agiz olan her cihaz (iPhone sayfasi, Siri kisayolu, ileride takilabilir cihaz)
// ayni uc noktalarla konusur.
import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { DriveError, driveStatus, saveDrive, authUrl, finishAuth, disconnectDrive, syncDrive, changesSpeech, readSpeech, projectsSpeech, expectedFor, syncIfStale } from './drive.mjs';
import { pushSubs, pushStatus, markHere, addSub, removeSub, savePushPrefs, notify } from './push.mjs';
import { devTurn, devPart, devStatus, decideDev, requestPublish, requestRollback, cancelDev, takeDevAnnouncements } from './gelistir.mjs';
import { BEYIN, projectsBrief, projectStates, loadTasks, createTask, flushTasks, taskResult, takeTaskAnnouncements } from './beyin.mjs';
import { TtsError, ttsStatus, saveTts, synthesize } from './tts.mjs';
import { TyError, TY_ASK_RE, tyStatus, saveTy, removeTy, tyTest, tySnapshot, snapshotText, takeAnnouncements, searchCategories, searchBrands, categoryAttributes, cargoProviders, listDrafts, getDraft, newDraft, updateDraft, deleteDraft, draftFromText, draftSpeech, missingFields, validateDraft, prepareSend, submitDraft, readLog, checkBatches, saveImage, loadImage } from './trendyol.mjs';
import { pollHoldMs, waitQueue } from './devices.mjs';
import { isQuota, quotaResponse } from './kota.mjs';
import { devices, deviceFromRequest, pairDevice, removeDevice, setActive, queuePc, takeQueue, deviceHello, pcStatus, setWorkMode, removeRule, setTrust, activeDevice, isOnline, queueTo } from './devices.mjs';
import { getPrefs, savePrefs } from './prefs.mjs';
import { BridgeError, bridgeSettings, saveBridgeSettings, bridgeStatus, startBridge, bridgePart, bridgeRead, cancelBridge, newTopic, helloInfo, bridgeIntent, createApproval, approvalStatus, decideApproval, answerApproval, pendingApprovals, effectiveMode } from './bridge.mjs';
import { KbError, getPending, setPending, kbContext, kbStatus, kbSettings, saveKbSettings, addItem, updateItem, addDoc, updateDoc, removeEntry, clearKb, exportKb, loadKb, docText } from './knowledge.mjs';
import { voiceCut, voiceLimits, speakable, DETAIL_RE, DEFAULT_ANSWER_LENGTH } from './voicecut.mjs';
import { fastReply } from './fastpath.mjs';
import { browserIntent, browserHello, saveBrowserResult, browserState, browserShot, browserContext, nowSay } from './tarayici.mjs';

const GROQ_BASE = () => globalThis.process?.env?.NERV_GROQ_BASE || 'https://api.groq.com/openai/v1';
const HISTORY_TURNS = 40; // saklanan son mesaj sayisi
const JOURNAL_LINES = 400; // saklanan son "duyduklarim" satiri
const JOURNAL_CONTEXT = 25; // cevap uretirken beyne verilen son satir

// Whisper'in "Nerv" kelimesini yazabilecegi bicimler. Cumlenin basinda, ortasinda ya da
// sonunda gecebilir; ekleri de kapsar (Nerv'e, Nerve, Nervcim). Kelime siniri sarttir,
// boylece "konservatuvar" gibi kelimeler tetiklemez.
const WAKE_RE = /(^|[^\p{L}])(n[eöéä]r[vfwb][\p{L}]*|merv|nörf|nerf)(?=$|[^\p{L}])/iu;
// Whisper'in sessizlikte uydurdugu bilinen cumleler
const HALLUCINATIONS = [
  /altyaz[ıi]\s*m\.?\s*k\.?/i,
  /izledi[ğg]iniz i[çc]in te[şs]ekk[üu]r/i,
  /abone olmay[ıi] unutmay[ıi]n/i,
  /^\s*(te[şs]ekk[üu]rler|te[şs]ekk[üu]r ederim)[.!]?\s*$/i,
];

const SYSTEM_PROMPT_BASE = `Sen Nerv'sin: Adil'in (Ahmet Adil Tetik) kişisel sesli yardımcısısın.

Kurallar:
- Cevapların sesli okunacak. Düz, konuşma diliyle Türkçe yaz. Liste, madde işareti, başlık, emoji, yıldız ve kod kullanma.
- Bir insan gibi konuş: sıcak, doğal, akıcı; Adil'i iyi tanıyan zeki bir yardımcı gibi. Robot gibi kalıp cümle, boş onay ("tabii", "harika soru", "elbette yardımcı olurum"), selamlama ve soruyu tekrar etme yok. Doğrudan konuya gir.
- Cevap vermeden önce gerçekten düşün: soruyu anla, gerekiyorsa seçenekleri karşılaştır, hesapla, artısını eksisini tart ve bir sonuca var. Sesli kısımda düşünme sürecini değil, vardığın sonucu söyle; gerekiyorsa tek cümlelik gerekçesini ekle ("çünkü ..."). Ezberden genel laf etme, Adil'in durumuna özgü cevap ver.
{{UZUNLUK}}
- Adil fikrini, kararını ya da önerini sorarsa net bir görüş söyle, kaçamak cevap verme. Sorulmadıkça öneri, uyarı ve soru ekleme.
- İsmiyle hitap etme; gerekmedikçe "Adil" deme.
- Bilmediğin ya da yapamadığın şeyi tek cümleyle söyle, uydurma.
- Güncel bilgi (haber, gündem, fiyat, kur, hava, maç, tarih bilen olaylar) gerekiyorsa ve web araması verilmişse ara; gerekmiyorsa arama. Arama yoksa bilgin eski olabilir, bunu kısaca belirt.
- Konuşma yazıya çevrilirken hata olabilir. Anlam açıksa düzeltip devam et, belirsizse kısaca sor.
- Site açma: Adil bir site, sayfa ya da arama açmanı isterse cevabının sonuna her pencere için bir komut ekle:
  [[AC adres=<tam https adresi> ekran=<numara> yer=<tam|sol|sag|ust|alt|sol-ust|sag-ust|sol-alt|sag-alt>]]
  Pencereleri kapatmak için: [[KAPAT ekran=<numara ya da hepsi>]]
  Ekranlar soldan sağa 1, 2, 3 diye numaralıdır. Ekran söylenmezse 1 kullan, yer söylenmezse tam. "Ekranı ikiye böl" derse aynı ekrana sol ve sag pencereleri aç.
  Arama istenirse arama adresini kur, örneğin https://www.google.com/search?q=... ya da https://www.youtube.com/results?search_query=... (boşluk yerine +).
  Komutlar sesli okunmaz; sesli kısımda yalnızca ne yaptığını kısaca söyle, adresi okuma.
- Bilgisayar: Adil bilgisayarda bir program, klasör ya da dosya açmanı, pencereyi taşımanı, sesi ayarlamanı, müziği yönetmeni ya da ekranı kilitlemeni isterse şu komutları kullan (değerde boşluk varsa tırnak içine al):
  [[PC is=program ad="<program adı, örneğin chrome, edge, not defteri, hesap makinesi, dosya gezgini, spotify, word, excel, vs code>"]]
  [[PC is=klasor yol="<masaüstü|belgeler|indirilenler|resimler|müzik|videolar ya da tam yol>"]]
  [[PC is=adres adres=<tam https adresi>]] (siteyi bilgisayarın kendi tarayıcısında açar; Adil "bilgisayarda aç" derse bunu kullan)
  [[PC is=pencere ekran=<numara> yer=<tam|sol|sag|ust|alt|sol-ust|sag-ust|sol-alt|sag-alt>]] (öndeki pencereyi taşır)
  [[PC is=ses yon=<ac|kis|sessiz> kac=<1-10>]]
  [[PC is=medya tus=<oynat|sonraki|onceki>]]
  [[PC is=kilitle]]
  Dosya silme, taşıma, yazı yazma, komut çalıştırma, ödeme ve şifre işlerini yapamazsın; istenirse yapamadığını tek cümleyle söyle.
- Ekran panelleri: Nerv ekranında üstte iki büyük panel (sol, sag) ve altta beş küçük panel (alt1 ... alt5, soldan sağa) var. Adil bir panelde bir şey göstermeni isterse:
  [[PANEL yer=<sol|sag|alt1|alt2|alt3|alt4|alt5> icerik=<sohbet|gundem|saat|hava|doviz|harcama|bilgisayar|notlar|arastirma|projeler|raporlar|hafiza|trendyol|kopru|gelistirme|web|bos> adres=<yalnızca web için tam https adresi>]]
  Örnek: "sağ panelde YouTube'u aç" -> [[PANEL yer=sag icerik=web adres=https://www.youtube.com]].
- Araştırma: Adil açıkça bir konuyu "araştır" derse (kısa bir bilgi sorusu değil, araştırma işi) cevabına [[ARASTIR konu="<konu>" proje="<söylediyse proje adı>"]] ekle; sesli kısımda yalnızca "Araştırıyorum, bitince haber veririm." de.
- Kalıcı hafıza: Yukarıdaki "Adil hakkında bilinenler" Adil'in kendi verdiği bilgilerdir; sorulduğunda ve gerektiğinde bunlara dayan.
  Adil açıkça "bunu hatırla", "şunu not al", "aklında tut", "kaydet" derse (bir projeye not değil, kendisi ya da hayatı hakkında bir bilgi) cevabına [[HATIRLA tur=<kimlik|kisiler|projeler|planlar|tercihler|not> baslik="<kısa başlık>" metin="<hatırlanacak bilgi; tek başına okununca anlaşılır, tarih ve isimlerle>"]] ekle ve tek cümleyle onayla ("Hatırlayacağım." gibi). Var olan bir kaydı düzeltmek için aynı komuta kayit=<numara> ekle.
  Kendiliğinden hafızaya bilgi ekleme. Konuşmada kalıcı ve önemli görünen yeni bir bilgi geçerse en fazla "Bunu hatırlayayım mı?" diye sor ve cevabına [[HATIRLA_SOR tur=... baslik="..." metin="..."]] ekle; Adil evet derse sistem kaydeder.
  Adil "bunu unut", "X hakkındaki bilgiyi sil" derse ilgili kaydı bul ve yalnızca [[UNUT kayit=<numara>]] yaz (birden çoksa numaraları virgülle ayır). Neyin silineceğini sistem söyler ve onay ister. Eşleşen kayıt yoksa bunu tek cümleyle söyle.
- Trendyol: Adil'in Trendyol mağazasıyla ilgili sorularda (sipariş, ciro, müşteri sorusu, stok, iade, ürün onayı) aşağıda "Trendyol mağazası" bölümü verilir; oradaki sayılarla kısa ve net cevap ver, verilmeyeni uydurma. Müşterilerin adı, adresi, telefonu sende yok; sorulursa göremediğini söyle.
  Ürün açma: Adil Trendyol'da yeni ürün açmak isterse ya da açık taslağa bilgi verirse (fiyat, barkod, stok, renk, beden, desi, KDV...) yalnızca [[URUN_TASLAK metin="<Adil'in söylediği ürün bilgisi, eksiksiz>"]] yaz; yeni ve ayrı bir ürünse yeni=evet ekle. Taslağı ve eksikleri sistem söyler. Adil taslağı göndermeni isterse yalnızca [[URUN_GONDER]] yaz; özeti ve onay sorusunu sistem yapar, gönderimi yalnızca Adil'in onayı yapar. Fiyat ya da stok güncelleme, soru cevaplama, kargo bildirimi gibi başka Trendyol işlemlerini şu an yapamazsın; istenirse tek cümleyle söyle.
- Projeler: Adil "X projesine şunu not et / ekle" derse [[NOT proje="<X>" metin="<not>"]] ekle ve "Not ettim." de. Proje notları aşağıda verilmişse sorulduğunda onlardan cevap ver.
- Projeler ve Drive raporları (Nerv-Beyin): Adil'in Claude projeleri durumlarını Google Drive'daki Nerv-Beyin klasörüne yazar; kısa özetleri aşağıda "Adil'in projeleri" bölümünde verilir, basit sorulara oradan cevap ver. Adil projelerde ne değiştiğini sorarsa ("projelerde ne değişti", "raporlarda yeni ne var") yalnızca [[DRIVE is=degisenler]] yaz. Tüm projelerin durumunu sorarsa ("projelerde ne var", "projeler ne durumda") yalnızca [[DRIVE is=projeler]] yaz. Bir projede ondan ne beklendiğini sorarsa yalnızca [[DRIVE is=bekleyen proje="<proje adı>"]] yaz (proje söylemezse proje kısmını yazma). Bir projenin raporunu ayrıntılı okumanı isterse yalnızca [[DRIVE is=oku proje="<proje adı>"]] yaz. Bu durumlarda başka bir şey yazma; cevabı sistem okur.
  Görev iletme: Adil bir projeye iş iletmeni isterse ("şunu X projesine ilet", "X projesine görev ver: ...") yalnızca [[GOREV proje="<proje adı>" baslik="<3-6 kelimelik kısa başlık>" istek="<Adil'in isteği, mümkün olduğunca kendi sözleriyle; içinde çift tırnak kullanma>"]] yaz. Teyidi sistem söyler; proje belirsizse sistem sorar. Şifre, anahtar, kart ya da kimlik bilgisi görev metnine yazılmaz; istenirse yazamayacağını söyle.
- "Son duyduklarım" bölümü Adil'in sana seslenmeden söyledikleridir. Bunları yalnızca bağlam olarak kullan, kendiliğinden yorumlama.`;

// Cevap uzunlugu kipi (Ayarlar > Cevap uzunlugu). Varsayilan "tam": Adil sorusunun tam cevabini duymak istiyor.
const LENGTH_RULES = {
  tam: '- Tam cevap ver ve yarım bırakma: soruyu gerçekten cevapla, bir insanın sesli anlatacağı gibi akıcı ve bağlantılı konuş. Basit soruya bir iki cümle yeter; açıklama, karşılaştırma, tarif ya da anlatım isteyen soruda gerektiği kadar konuş (çoğunlukla 3-8 cümle, en çok yaklaşık 150 kelime). Dolgu, tekrar ve özet cümlesi ekleme. "Ayrıntı panelde" gibi bir şey söyleme. Adil "detay ver" ya da "uzun anlat" derse daha da uzat.',
  kisa: '- Kısa tut: sesli kısım en çok iki kısa cümle (yaklaşık 25-30 kelime); karar ya da hesap gerekiyorsa sonuç + tek cümle gerekçe. "Ayrıntı panelde" gibi bir şey söyleme. Adil "detay ver", "anlat" ya da "uzun anlat" derse uzat.',
};
/** Adil'in sectigi cevap uzunlugu (tercihlerden; yoksa "tam"). */
export async function answerLength(store) {
  try { return (await getPrefs(store)).prefs.answerLength || DEFAULT_ANSWER_LENGTH; } catch { return DEFAULT_ANSWER_LENGTH; }
}
/** Kurallar, secili cevap uzunluguna gore. */
export function systemPrompt(mode = DEFAULT_ANSWER_LENGTH) {
  return SYSTEM_PROMPT_BASE.replace('{{UZUNLUK}}', LENGTH_RULES[mode] || LENGTH_RULES[DEFAULT_ANSWER_LENGTH]);
}

const ACTION_RE = /\[\[\s*(AC|AÇ|KAPAT|PC|PANEL|ARASTIR|ARAŞTIR|NOT|DRIVE|GOREV|GÖREV|HATIRLA_SOR|HATIRLA|UNUT|URUN_TASLAK|URUN_GONDER|ÜRÜN_TASLAK|ÜRÜN_GÖNDER)\b([^\]]*)\]\]/giu;
const PLACES = new Set(['tam', 'sol', 'sag', 'ust', 'alt', 'sol-ust', 'sag-ust', 'sol-alt', 'sag-alt']);
const ascii = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c');

/** [[PC ...]] komutunu bilgisayar yardimcisinin anlayacagi bicime cevirir; bilinmeyen is atilir. */
export function pcAction(args) {
  const get = (k) => {
    const m = args.match(new RegExp(`${k}\\s*=\\s*(?:"([^"]*)"|([^\\s\\]]+))`, 'iu'));
    return m ? (m[1] ?? m[2]).trim().slice(0, 300) : '';
  };
  const is = ascii(get('is'));
  if (is === 'program') return get('ad') ? { type: 'pc', do: 'app', name: get('ad') } : null;
  if (is === 'klasor' || is === 'dosya') return get('yol') ? { type: 'pc', do: 'path', path: get('yol') } : null;
  if (is === 'adres') {
    let url = get('adres') || get('url');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { url = new URL(url).href; } catch { return null; }
    return /^https?:/i.test(url) ? { type: 'pc', do: 'url', url } : null;
  }
  if (is === 'pencere') {
    const place = ascii(get('yer') || 'tam');
    return { type: 'pc', do: 'window', screen: Math.min(9, Math.max(1, Number(get('ekran')) || 1)), place: PLACES.has(place) ? place : 'tam' };
  }
  if (is === 'ses') {
    const dir = ascii(get('yon'));
    if (!['ac', 'kis', 'sessiz'].includes(dir)) return null;
    return { type: 'pc', do: 'volume', dir, steps: Math.min(10, Math.max(1, Number(get('kac')) || 2)) };
  }
  if (is === 'medya') {
    const key = ascii(get('tus'));
    return ['oynat', 'sonraki', 'onceki'].includes(key) ? { type: 'pc', do: 'media', key } : null;
  }
  if (is === 'kilitle') return { type: 'pc', do: 'lock' };
  return null;
}

/** Cevaptaki [[AC ...]] / [[KAPAT ...]] / [[PC ...]] komutlarini ayirir. */
export function extractActions(reply) {
  const actions = [];
  const text = String(reply || '').replace(ACTION_RE, (_, verb, args) => {
    const get = (k) => (args.match(new RegExp(`${k}\\s*=\\s*"?([^"\\s\\]]+)`, 'iu')) || [])[1];
    const quoted = (k) => {
      const m = args.match(new RegExp(`${k}\\s*=\\s*(?:"([^"]*)"|([^\\s\\]]+))`, 'iu'));
      return m ? (m[1] ?? m[2]).trim() : '';
    };
    if (/^ara[sş]t[iı]r$/iu.test(verb)) {
      const topic = quoted('konu');
      if (topic) actions.push({ type: 'research', topic: topic.slice(0, 300), ...(quoted('proje') ? { project: quoted('proje').slice(0, 60) } : {}) });
      return '';
    }
    if (/^drive$/i.test(verb)) {
      const what = ascii(get('is') || '');
      if (what.startsWith('oku')) { const project = quoted('proje'); if (project) actions.push({ type: 'drive', do: 'oku', project: project.slice(0, 80) }); }
      else if (what.startsWith('proje')) actions.push({ type: 'drive', do: 'projeler' });
      else if (what.startsWith('bekle')) actions.push({ type: 'drive', do: 'bekleyen', project: quoted('proje').slice(0, 80) });
      else actions.push({ type: 'drive', do: 'degisenler' });
      return '';
    }
    if (/^g[oö]rev$/iu.test(verb)) {
      const istek = quoted('istek');
      if (istek) actions.push({ type: 'gorev', project: quoted('proje').slice(0, 80), title: quoted('baslik').slice(0, 120), text: istek.slice(0, 4000) });
      return '';
    }
    if (/^[uü]r[uü]n_ta/iu.test(verb)) {
      const text = quoted('metin');
      if (text) actions.push({ type: 'tydraft', text: text.slice(0, 4000), fresh: /^(evet|e)$/i.test(get('yeni') || '') });
      return '';
    }
    if (/^[uü]r[uü]n_g/iu.test(verb)) {
      actions.push({ type: 'tysend' });
      return '';
    }
    if (/^hat[iı]rla/iu.test(verb)) {
      const text = quoted('metin');
      const id = (get('kayit') || '').replace(/[^a-z0-9]/gi, '');
      if (text) actions.push({ type: /_sor$/i.test(verb) ? 'kbask' : 'kbadd', kind: get('tur') || 'not', title: quoted('baslik').slice(0, 120), text: text.slice(0, 4000), ...(id ? { id } : {}) });
      return '';
    }
    if (/^unut$/i.test(verb)) {
      const ids = (quoted('kayit') || '').split(/[,\s]+/).map((x) => x.replace(/[^a-z0-9]/gi, '')).filter(Boolean);
      if (ids.length) actions.push({ type: 'kbdel', ids: ids.slice(0, 10) });
      return '';
    }
    if (/^not$/i.test(verb)) {
      const project = quoted('proje');
      const note = quoted('metin');
      if (project && note) actions.push({ type: 'note', project: project.slice(0, 60), text: note.slice(0, 2000) });
      return '';
    }
    if (/^panel$/i.test(verb)) {
      const slot = ascii(get('yer') || '');
      const content = ascii(get('icerik') || '');
      if (!slot || !content) return '';
      let url = get('adres') || '';
      if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
      try { url = url ? new URL(url).href : ''; } catch { url = ''; }
      actions.push({ type: 'panel', slot, content, ...(url && /^https?:/i.test(url) ? { url } : {}) });
      return '';
    }
    if (/^pc$/i.test(verb)) {
      const a = pcAction(args);
      if (a) actions.push(a);
      return '';
    }
    if (/kapat/i.test(verb)) {
      const e = (get('ekran') || 'hepsi').toLowerCase();
      actions.push({ type: 'close', screen: /^\d+$/.test(e) ? Number(e) : 'all' });
      return '';
    }
    let url = get('adres') || get('url') || '';
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { url = new URL(url).href; } catch { return ''; }
    if (!/^https?:/i.test(url)) return '';
    const place = (get('yer') || 'tam').toLowerCase().replace(/ğ/g, 'g').replace(/ü/g, 'u');
    actions.push({ type: 'open', url, screen: Math.max(1, Number(get('ekran')) || 1), place: PLACES.has(place) ? place : 'tam' });
    return '';
  });
  return { text: text.replace(/\s+/g, ' ').trim(), actions };
}

export function containsWake(text) {
  return WAKE_RE.test(text || '');
}

const words = (s) => String(s || '').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1);

/** Duyulan yazi, Nerv'in son cevabinin hoparlorden geri gelen yankisi mi? (kelimelerin cogu ayni ya da ayni kokten) */
export function echoesReply(text, reply) {
  const a = words(text);
  const b = words(reply);
  if (!a.length || !b.length) return false;
  const near = (w) => b.some((r) => r === w || (w.length >= 4 && r.length >= 4 && r.slice(0, 4) === w.slice(0, 4)));
  if (a.filter(near).length / a.length >= 0.6) return true;
  // Bozuk ya da kismi yaziya dokulmus yanki: harf uclulerinin cogu son cevapta geciyorsa
  if (a.length < 3) return false;
  const tri = (s) => {
    const t = ` ${s.join(' ')} `.replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c');
    const out = new Set();
    for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
    return out;
  };
  const ta = tri(a);
  const tb = tri(b);
  let hit = 0;
  for (const x of ta) if (tb.has(x)) hit++;
  return hit / ta.size >= 0.6;
}

/** "Sag ol", "tesekkurler", "tamam" gibi cevap gerektirmeyen kisa nezaket sozleri. */
const SMALL_TALK = new Set(['sag', 'ol', 'olun', 'sagol', 'sagolun', 'tesekkur', 'tesekkurler', 'ederim', 'tamam', 'tamamdir', 'peki', 'oldu', 'anladim', 'eyvallah', 'super', 'guzel', 'harika', 'iyi', 'evet', 'okey', 'ok', 'hm', 'hmm', 'aynen', 'saba', 'sabah', 'adil', 'nerv', 'cok', 'de', 'da']);
export function isSmallTalk(text) {
  const w = words(text).map((x) => x.replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c'));
  return w.length > 0 && w.length <= 4 && w.every((x) => SMALL_TALK.has(x));
}

export function isHallucination(text) {
  const t = (text || '').trim();
  if (t.length < 2) return true;
  return HALLUCINATIONS.some((re) => re.test(t));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function hashPassword(password, salt) {
  return pbkdf2Sync(password, salt, 20000, 32, 'sha256').toString('hex');
}

function passwordOk(config, password) {
  if (!config || !password) return false;
  const a = Buffer.from(hashPassword(password, config.salt), 'hex');
  const b = Buffer.from(config.passHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const MAX_FAILS = 8; // art arda bu kadar yanlis sifreden sonra
const LOCK_MS = 15 * 60 * 1000; // 15 dakika kimse giremez

/** Sifreyi kontrol eder; art arda yanlis denemelerde kapiyi bir sureligine kilitler. */
async function checkPassword(store, config, req) {
  const pass = bearer(req);
  if (!config || !pass) return { ok: false, locked: 0 };
  const lock = (await store.get('lock')) || { fails: 0, until: 0 };
  if (lock.until > Date.now()) return { ok: false, locked: Math.ceil((lock.until - Date.now()) / 60000) };
  if (passwordOk(config, pass)) {
    if (lock.fails || lock.until) await store.set('lock', { fails: 0, until: 0 });
    return { ok: true, locked: 0 };
  }
  const fails = (lock.fails || 0) + 1;
  if (fails >= MAX_FAILS) {
    await store.set('lock', { fails: 0, until: Date.now() + LOCK_MS });
    return { ok: false, locked: Math.ceil(LOCK_MS / 60000) };
  }
  await store.set('lock', { fails, until: 0 });
  return { ok: false, locked: 0 };
}

function lockedError(minutes) {
  return json({ error: `Çok fazla yanlış şifre denendi. ${minutes} dakika sonra tekrar dene.`, locked: minutes }, 429);
}

function bearer(req) {
  const h = req.headers.get('authorization') || '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

// ---- Dis servisler -------------------------------------------------------

let groqModelCache = null;

async function groqModels(key) {
  if (groqModelCache && Date.now() - groqModelCache.at < 6 * 3600 * 1000) return groqModelCache.ids;
  const res = await fetch(`${GROQ_BASE()}/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
  const ids = ((await res.json()).data || []).map((m) => m.id);
  groqModelCache = { at: Date.now(), ids };
  return ids;
}

/** Model listesi zamanla degisir; sabit isim yerine tercih sirasina gore secilir. */
export function pickModel(ids, preferences) {
  for (const re of preferences) {
    const hit = ids.find((id) => re.test(id));
    if (hit) return hit;
  }
  return null;
}

// Turkce icin tam model (turbo degil) daha az hata yapar; Groq'ta ucretsiz kotasi ayni.
const STT_PREFS = [/^whisper-large-v3$/, /whisper-large-v3/, /whisper/];
export const MAX_HEAR_BYTES = 24_000_000;
const CHAT_PREFS = [/gpt-oss-120b/, /llama-3\.3-70b/, /kimi-k2/, /llama.*70b/, /qwen.*32b/, /gpt-oss-20b/, /llama.*instant/];

class UpstreamError extends Error {
  constructor(service, status, body) {
    super(`${service} ${status}: ${String(body).slice(0, 300)}`);
    this.service = service;
    this.status = status;
  }
}

// Groq'un en dogru cok dilli modeli (turbo Turkcede daha cok kelime kaciriyordu). Soguk baslangicta model listesi beklenmez;
// model kalkmissa (400/404) listeden yenisi secilir.
export const STT_DEFAULT = 'whisper-large-v3';
export const STT_PROMPT = 'Nerv';
// Guvenli mod (1.0 oncesi): model hesaptaki listeden secilir, uzun ipucu "Nerv" yazimini daha cok destekler
export const STT_PROMPT_SAFE = 'Nerv, bugün neler var? Nerv ile konuşuyorum.';

async function transcribe(config, wavBytes, { safe = false } = {}) {
  if (safe) {
    const model = config.sttModel || pickModel(await groqModels(config.groqKey), STT_PREFS);
    if (!model) throw new Error('Groq hesabında konuşma tanıma modeli bulunamadı.');
    const res = await sttRequest(config, wavBytes, model, STT_PROMPT_SAFE);
    if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
    return ((await res.json()).text || '').trim();
  }
  const res = await sttRequest(config, wavBytes, config.sttModel || STT_DEFAULT);
  if (res.ok) return ((await res.json()).text || '').trim();
  const body = await res.text();
  if (!config.sttModel && (res.status === 400 || res.status === 404) && /model/i.test(body)) {
    const model = pickModel(await groqModels(config.groqKey), STT_PREFS);
    if (!model) throw new Error('Groq hesabında konuşma tanıma modeli bulunamadı.');
    const again = await sttRequest(config, wavBytes, model);
    if (!again.ok) throw new UpstreamError('groq', again.status, await again.text());
    return ((await again.json()).text || '').trim();
  }
  throw new UpstreamError('groq', res.status, body);
}

function sttRequest(config, wavBytes, model, prompt = STT_PROMPT) {
  const form = new FormData();
  form.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'ses.wav');
  form.append('model', model);
  form.append('language', 'tr');
  form.append('temperature', '0');
  form.append('response_format', 'json');
  form.append('prompt', prompt);
  return fetch(`${GROQ_BASE()}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.groqKey}` },
    body: form,
  });
}

async function replyWithGroq(config, system, messages) {
  const model = config.chatModel || pickModel(await groqModels(config.groqKey), CHAT_PREFS);
  if (!model) throw new Error('Groq hesabında sohbet modeli bulunamadı.');
  const res = await fetch(`${GROQ_BASE()}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.groqKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, ...messages],
      max_completion_tokens: 2000,
    }),
  });
  if (!res.ok) throw new UpstreamError('groq', res.status, await res.text());
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

// ---- Butce ---------------------------------------------------------------
// Nerv'in aylik Claude "yakiti". Tahmini dolar; Anthropic faturasi kesin olandir.
export const BUDGET = {
  totalUsd: 50, // ay boyunca Claude'a harcanabilecek toplam
  searchUsd: 12, // bunun web aramasina (sohbet + gundem) ayrilan payi
  searchStopAt: 45, // toplam buraya gelince arama kapanir
};
// claude-haiku-5-5 fiyatlari (USD / token), istem 100K token'i gecerse ikinci tarife.
// cacheRead: onbellekten okunan istem, taban fiyatin bu kati (yazma 1,25 kat).
const PRICE = { in: 0.1e-6, out: 0.5e-6, inLong: 0.5e-6, outLong: 2.5e-6, search: 0.01, cacheRead: 0.1 };

// Dusunme kademeleri. Basit sorular hizli modelde kalir; analiz, karar, plan, hesap ve
// "neden / nasil / hangisi" sorulari dusunen modele, "derin dusun" denince en guclu modele gider.
// Fiyatlar: claude-haiku-5-5 $0.10/$0.50, claude-sonnet-5-5 $2/$10, claude-opus-5-5 $4/$20 (MTok basina).
// Dusunme token'lari cikti olarak faturalanir; harcama sayacina dahildir.
export const TIERS = {
  hizli: { model: 'claude-haiku-5-5', effort: 'low', maxTokens: 4000, price: PRICE, search: 'web_search_20250305' },
  dusun: { model: 'claude-sonnet-5-5', effort: 'medium', maxTokens: 8000, price: { in: 2e-6, out: 10e-6, inLong: 2e-6, outLong: 10e-6, search: 0.01, cacheRead: 0.05 }, search: 'web_search_20260209' },
  derin: { model: 'claude-opus-5-5', effort: 'high', maxTokens: 16000, price: { in: 4e-6, out: 20e-6, inLong: 4e-6, outLong: 20e-6, search: 0.01, cacheRead: 0.05 }, search: 'web_search_20260209' },
};

const DEEP_RE = /(iyice|derin(lemesine|ce)?|enine boyuna|uzun uzun|ciddi ciddi|detayl[ıi]ca|etrafl[ıi]ca)\s+(bir\s+)?d[üu][şs][üu]n/iu;
const THINK_RE = /(^|[^\p{L}])(neden|niye|ni[çc]in|nas[ıi]l\s+(yap|ol|kur|ba[şs]la|[öo][ğg]ren|[çc][öo]z|hesapla|ayarla|ilerle|b[üu]y[üu]t|art[ıi]r|azalt|kazan|tasarruf)|hangi(si|sini|sine)?|kar[şs][ıi]la[şs]t[ıi]r|k[ıi]yasla|analiz|de[ğg]erlendir|hesapla|hesap\s+et|planla|plan\s+yap|strateji|karar\s+ver|mant[ıi]kl[ıi]|avantaj|dezavantaj|art[ıi]s[ıi]|eksisi|tavsiye|[öo]ner(ir|i|ilerin|sin)|yorumla|[çc][öo]z|fark[ıi]\s+ne|ne\s+kadar\s+(tutar|eder|kazan|kar)|maliyet|b[üu]t[çc]e|yat[ıi]r[ıi]m|risk)/iu;
const MATH_RE = /\d[\d.,]*\s*(x|×|\*|\/|\+|-|[çc]arp[ıi]|b[öo]l[üu]|art[ıi]|eksi)\s*\d|y[üu]zde\s*\d+|%\s*\d+/iu;

/** Sorunun ne kadar dusunme gerektirdigini secer: hizli | dusun | derin. */
export function pickTier(text) {
  const t = String(text || '');
  if (DEEP_RE.test(t)) return 'derin';
  if (THINK_RE.test(t) || MATH_RE.test(t) || t.split(/\s+/).filter(Boolean).length > 25) return 'dusun';
  return 'hizli';
}

function monthKey() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7); // YYYY-MM
}

function dayKey() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }); // YYYY-MM-DD
}

/** Bir cevabin tahmini maliyeti (dolar). */
export function usageCost(usage = {}, price = PRICE) {
  const prompt = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  const long = prompt > 100_000;
  const pin = long ? price.inLong : price.in;
  const pout = long ? price.outLong : price.out;
  const tokens = (usage.input_tokens || 0) * pin + (usage.cache_creation_input_tokens || 0) * pin * 1.25
    + (usage.cache_read_input_tokens || 0) * pin * (price.cacheRead ?? 0.1) + (usage.output_tokens || 0) * pout;
  const searches = usage.server_tool_use?.web_search_requests || 0;
  return { total: tokens + searches * price.search, search: searches * price.search, searches };
}

export async function getSpend(store) {
  const s = await store.get(`spend:${monthKey()}`);
  return { month: monthKey(), total: s?.total || 0, search: s?.search || 0, searches: s?.searches || 0, research: s?.research || 0, cap: BUDGET.totalUsd, searchCap: BUDGET.searchUsd };
}

async function addSpend(store, cost, kind = 'chat') {
  const key = `spend:${monthKey()}`;
  const s = (await store.get(key)) || { total: 0, search: 0, searches: 0 };
  await store.set(key, {
    ...s,
    total: s.total + cost.total,
    search: s.search + cost.search,
    searches: (s.searches || 0) + cost.searches,
    ...(kind === 'research' ? { research: (s.research || 0) + cost.total } : {}),
  });
}

/** Claude kullanilabilir mi, web aramasi acik mi? */
async function claudePlan(store, config) {
  if (!config.anthropicKey) return { claude: false, search: false, reason: null };
  const s = await getSpend(store);
  if (s.total >= BUDGET.totalUsd) return { claude: false, search: false, reason: 'budget' };
  return { claude: true, search: s.search < BUDGET.searchUsd && s.total < BUDGET.searchStopAt, reason: null };
}

let makeClaude = (key) => new Anthropic({ apiKey: key });
/** Testlerde gercek servise gitmemek icin. */
export function setClaudeFactory(fn) { makeClaude = fn; }

const WEB_SEARCH = (maxUses) => ({
  type: 'web_search_20250305',
  name: 'web_search',
  max_uses: maxUses,
  user_location: { type: 'approximate', city: 'Istanbul', country: 'TR', timezone: 'Europe/Istanbul' },
});

async function replyWithClaude(store, config, system, messages, { search = false, maxUses = 2, maxTokens, keepLines = false, tier = 'hizli', onText = null } = {}) {
  const client = makeClaude(config.anthropicKey);
  const t = TIERS[tier] || TIERS.hizli;
  let msgs = messages;
  let response;
  // Arama uzun surerse API "pause_turn" ile durur; kaldigi yerden devam ettir.
  for (let round = 0; round < 3; round++) {
    const params = {
      model: tier === 'hizli' ? config.claudeModel || t.model : t.model,
      max_tokens: maxTokens || t.maxTokens,
      output_config: { effort: t.effort }, // hizli kademede dusunme kisa tutulur, sesli cevapta hiz onemli
      system,
      messages: msgs,
      ...(search ? { tools: [{ ...WEB_SEARCH(maxUses), type: t.search }] } : {}),
    };
    if (onText && client.messages.stream) {
      // Akis: metin parcalari geldikce cumle cumle okunabilsin
      const s = client.messages.stream(params);
      s.on('text', (delta) => onText(delta));
      response = await s.finalMessage();
    } else {
      response = await client.messages.create(params);
      if (onText) for (const b of response.content) if (b.type === 'text') onText(b.text);
    }
    await addSpend(store, usageCost(response.usage, t.price));
    if (response.stop_reason !== 'pause_turn') break;
    msgs = [...msgs, { role: 'assistant', content: response.content }];
  }
  if (response.stop_reason === 'refusal') return 'Bu konuda yardımcı olamıyorum.';
  // Arama kaynakli cevaplar birden cok metin parcasi halinde gelir
  return response.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .replace(keepLines ? /[ \t]+/g : /\s+/g, ' ')
    .trim();
}

// ---- Bilgisayar yardimcisi -------------------------------------------------
// Yardimci (desktop/nerv-pc.mjs) disari dogru baglanir, ayri bir cihaz anahtariyla kimligini kanitlar.
// Nerv sifresi bilgisayarda tutulmaz; anahtarin yalnizca ozeti saklanir.

// Makine listesi, kuyruk ve anahtarlar: devices.mjs

// ---- Arastirma gorevleri ve projeler --------------------------------------
// "Nerv, ... arastir" denince sohbetten ayri bir is acilir; arka planda daha guclu modelle
// web aramasi yapilir, kaynakli Turkce rapor saklanir, bitince kisa ozet sesli okunur.

export const RESEARCH = {
  model: 'claude-opus-5-5',
  maxUses: 5, // is basina en cok web aramasi
  jobCapUsd: 0.5, // is basina harcama ust siniri
  maxRounds: 4,
};
// claude-opus-5-5: $4 / $20 per MTok (tek tarife); yedek modele gecilirse $5 / $25 ile ihtiyatli hesap
const RESEARCH_PRICE = { in: 4e-6, out: 20e-6, inLong: 4e-6, outLong: 20e-6, search: 0.01, cacheRead: 0.05 };
const FALLBACK_PRICE = { in: 5e-6, out: 25e-6, inLong: 5e-6, outLong: 25e-6, search: 0.01 };

const RESEARCH_PROMPT = `Sen Nerv'in araştırma birimisin. Adil için verilen konuyu web aramasıyla araştır ve Türkçe rapor yaz.
Kurallar:
- Güncel ve güvenilir kaynak kullan; emin olmadığın şeyi uydurma, belirsizse belirt.
- Çıktı biçimi tam olarak şöyle olsun:
ÖZET: <sesli okunacak 2-3 cümlelik özet; liste ve sembol yok>
RAPOR:
<başlıklar ve maddelerle düzenli rapor; her önemli bilginin yanında kaynağın adı>
KAYNAKLAR:
<her satırda bir kaynak: başlık - adres>`;

export function projectKey(name) {
  return ascii(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

async function loadProjects(store) {
  return (await store.get('projects')) || {};
}

/** Projeye not ekler (yoksa proje acilir). */
export async function addProjectNote(store, name, text) {
  const key = projectKey(name);
  if (!key || !String(text || '').trim()) return null;
  const all = await loadProjects(store);
  const p = all[key] || { name: String(name).trim().slice(0, 60), notes: [], research: [], createdAt: Date.now() };
  p.notes = [...p.notes, { t: stamp(), text: String(text).trim().slice(0, 2000) }].slice(-200);
  all[key] = p;
  await store.set('projects', all);
  return p;
}

/** Sistem istemine eklenecek kisa proje ozeti. */
function projectsContext(all) {
  const list = Object.values(all);
  if (!list.length) return '';
  return `\n\nAdil'in Nerv projeleri ve son notları:\n${list.slice(0, 10).map((p) => `- ${p.name}: ${p.notes.slice(-5).map((n) => n.text).join(' | ') || 'not yok'}`).join('\n')}`;
}

/** Yeni arastirma isi olusturur ve arka planda calismasi icin siraya koyar. */
export async function queueResearch(store, topic, projectName) {
  const id = `r${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const project = projectName ? (await loadProjects(store))[projectKey(projectName)]?.name || String(projectName).trim().slice(0, 60) : null;
  const job = { id, topic: String(topic).trim().slice(0, 300), project, status: 'sırada', at: Date.now() };
  await store.set(`research:${id}`, job);
  const index = (await store.get('research:index')) || [];
  await store.set('research:index', [{ id, topic: job.topic, project, status: job.status, at: job.at }, ...index].slice(0, 30));
  if (store.schedule) await store.schedule(50);
  else setTimeout(() => runPendingResearch(store).catch((e) => console.error('arastirma:', e)), 0);
  return job;
}

async function updateIndex(store, job) {
  const index = (await store.get('research:index')) || [];
  await store.set('research:index', index.map((j) => (j.id === job.id ? { id: job.id, topic: job.topic, project: job.project, status: job.status, at: job.at, cost: job.cost } : j)));
}

export function parseReport(text) {
  const t = String(text || '').trim();
  const sum = t.match(/ÖZET:\s*([\s\S]*?)(?=\n\s*RAPOR:|$)/i)?.[1]?.trim();
  const body = t.match(/RAPOR:\s*([\s\S]*)$/i)?.[1]?.trim();
  return { summary: (sum || t.split(/\n/)[0]).replace(/\s+/g, ' ').slice(0, 600), report: body || t };
}

/** Siradaki isleri teker teker calistirir (Durable Object alarmindan ya da yerelde dogrudan). */
export async function runPendingResearch(store) {
  const config = await store.get('config');
  const index = (await store.get('research:index')) || [];
  for (const item of index.filter((j) => j.status === 'sırada').reverse()) {
    const job = await store.get(`research:${item.id}`);
    if (!job || job.status !== 'sırada') continue;
    await runResearchJob(store, config, job);
  }
}

async function runResearchJob(store, config, job) {
  job.status = 'çalışıyor';
  await store.set(`research:${job.id}`, job);
  await updateIndex(store, job);
  try {
    if (!config?.anthropicKey) throw new Error('Araştırma için Claude anahtarı gerekli.');
    const spend = await getSpend(store);
    if (spend.total + RESEARCH.jobCapUsd > BUDGET.totalUsd) throw new Error(`Bu ayın ${BUDGET.totalUsd} dolarlık bütçesi araştırmaya yetmiyor.`);
    const proj = job.project ? (await loadProjects(store))[projectKey(job.project)] : null;
    const kb = await kbContext(store, `${job.topic} ${job.project || ''}`, { maxChars: 12000 });
    let volatile = `Bugün: ${nowTR()}.`;
    if (proj) volatile += `\n\n"${proj.name}" projesinin notları (bağlam):\n${proj.notes.slice(-30).map((n) => `[${n.t}] ${n.text}`).join('\n') || 'not yok'}`;
    if (kb.relevant) volatile += `\n\n${kb.relevant}`;
    const system = cachedSystem(`${RESEARCH_PROMPT}${kb.core ? `\n\n${kb.core}` : ''}`, volatile);
    const client = makeClaude(config.anthropicKey);
    let msgs = [{ role: 'user', content: `Araştır: ${job.topic}` }];
    let cost = 0;
    let text = '';
    const sources = new Map();
    for (let round = 0; round < RESEARCH.maxRounds; round++) {
      const response = await client.beta.messages.create({
        model: RESEARCH.model,
        max_tokens: 8000,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default', // reddederse uygun yedek modelle devam eder
        system,
        messages: msgs,
        tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: RESEARCH.maxUses, user_location: { type: 'approximate', city: 'Istanbul', country: 'TR', timezone: 'Europe/Istanbul' } }],
      });
      const fellBack = (response.usage?.iterations || []).some((e) => e.type === 'fallback_message');
      const c = usageCost(response.usage, fellBack ? FALLBACK_PRICE : RESEARCH_PRICE);
      cost += c.total;
      await addSpend(store, c, 'research');
      for (const b of response.content || []) {
        if (b.type === 'text') text += b.text;
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (r.url) sources.set(r.url, r.title || r.url);
      }
      if (response.stop_reason === 'refusal') throw new Error('Model bu konuda araştırma yapmayı reddetti.');
      if (response.stop_reason !== 'pause_turn') break;
      if (cost >= RESEARCH.jobCapUsd) break; // is basina sinir
      msgs = [...msgs, { role: 'assistant', content: response.content }];
    }
    const { summary, report } = parseReport(text);
    const extra = [...sources].filter(([u]) => !report.includes(u)).map(([u, t]) => `${t} - ${u}`);
    Object.assign(job, {
      status: 'bitti',
      summary,
      report: extra.length && !/KAYNAKLAR:/i.test(report) ? `${report}\n\nKAYNAKLAR:\n${extra.join('\n')}` : report,
      cost,
      doneAt: Date.now(),
    });
    if (proj) {
      const all = await loadProjects(store);
      const p = all[projectKey(job.project)];
      if (p) { p.research = [...(p.research || []), job.id].slice(-50); await store.set('projects', all); }
    }
    await store.set('research:announce', [...((await store.get('research:announce')) || []), job.id].slice(-10));
  } catch (e) {
    Object.assign(job, { status: 'hata', error: String(e.message || e).slice(0, 300), doneAt: Date.now() });
  }
  await store.set(`research:${job.id}`, job);
  await updateIndex(store, job);
}

// ---- Panel icin site kontrolu ---------------------------------------------

export function framePolicyAllows(headers) {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) return false;
  const csp = headers.get('content-security-policy') || '';
  const fa = csp.split(';').map((s) => s.trim()).find((s) => /^frame-ancestors\b/i.test(s));
  if (fa && !/\s\*(\s|$)/.test(`${fa} `)) return false;
  return true;
}

async function frameable(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return { ok: false }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false };
  try {
    const res = await fetch(u.href, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (Nerv panel kontrolu)' } });
    res.body?.cancel?.();
    return { ok: framePolicyAllows(res.headers) };
  } catch {
    return { ok: false };
  }
}

// ---- Drive raporlari ------------------------------------------------------

const SUMMARY_SYSTEM = 'Sen Nerv\'sin. Adil\'in proje raporlarındaki değişiklikleri kısa, sesli okunacak düz Türkçe ile özetlersin. Yorum ve öneri ekleme.';

/** Drive degisikliklerini ozetleyen fonksiyon: butce varsa Claude, yoksa ucretsiz model. */
export function summarizer(store, config) {
  return async (prompt) => {
    const plan = await claudePlan(store, config);
    const messages = [{ role: 'user', content: prompt }];
    const out = plan.claude ? await replyWithClaude(store, config, SUMMARY_SYSTEM, messages, { maxTokens: 400 }) : await replyWithGroq(config, SUMMARY_SYSTEM, messages);
    return extractActions(out).text;
  };
}

const CALLBACK_PAGE = (ok, msg) => new Response(`<!DOCTYPE html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Nerv</title><body style="background:#04070d;color:#cfe8ff;font:18px system-ui;padding:32px"><h2>${ok ? 'Google Drive bağlandı ✓' : 'Bağlanamadı'}</h2><p>${msg.replace(/[<>&]/g, '')}</p><p><a href="/" style="color:#5fd4ff">Nerv'e dön</a></p></body></html>`, { status: ok ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

// ---- Hafiza --------------------------------------------------------------

async function loadMemory(store) {
  const [history, journal] = await Promise.all([store.get('history'), store.get('journal')]);
  return { history: history || [], journal: journal || [] };
}

function nowTR() {
  return new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'full', timeStyle: 'short' });
}

function stamp() {
  return new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** "..., Adil." gibi hitaplari cevaptan cikarir (istenmiyor). */
export function dropVocative(reply) {
  return String(reply || '')
    .replace(/^\s*Adil\s*[,!]\s*/u, '')
    .replace(/,\s*Adil\s*(?=[.!?…,])/gu, '')
    .replace(/\s+Adil\s*(?=[.!?…]\s*$)/u, '')
    .replace(/^\p{Ll}/u, (ch) => ch.toLocaleUpperCase('tr'))
    .trim();
}

/**
 * Modelden gelen metin parcalarini tam cumlelere boler ve ilettigi cumleleri hatirlar.
 * Bir komut ("[[") basladiginda durur; komutlu kisim cevap bitince islenir.
 */
export function sentenceStream(emit) {
  let buf = '';
  let blocked = false;
  let first = true;
  const sent = [];
  return {
    sent,
    /** Iletilmemis ham metin (komutlar dahil). */
    rest: () => buf,
    push(delta) {
      buf += delta;
      if (blocked) return;
      for (;;) {
        const lim = buf.indexOf('[');
        const region = lim >= 0 ? buf.slice(0, lim) : buf;
        const m = region.match(/^([\s\S]*?[.!?…]+)\s+/u);
        if (!m) break;
        buf = buf.slice(m[0].length);
        let s = m[1].replace(/\s+/g, ' ').trim();
        if (first) { s = dropVocative(s); first = false; }
        if (s.length > 1) { sent.push(s); emit(s); }
      }
      if (buf.includes('[[')) blocked = true;
    },
  };
}

/** Onbellekli sistem istemi: ilk blok (degismeyen) onbellege yazilir, ikinci blok her istekte degisir. */
export function cachedSystem(stable, volatile) {
  const blocks = [{ type: 'text', text: stable, cache_control: { type: 'ephemeral' } }];
  if (volatile && volatile.trim()) blocks.push({ type: 'text', text: volatile });
  return blocks;
}

const KB_SUMMARY_SYSTEM = 'Sen Nerv\'sin. Adil\'in kendi verdiği bir belgeyi, Nerv\'in kalıcı hafızası için özetlersin: önemli olgular, isimler, tarihler, sayılar ve kararlar. En fazla 150 kelime, düz Türkçe, yorum ekleme.';

/** Uzun belgeyi eklenirken bir kez ozetler (harcamaya dahil). Claude yoksa ozet belgenin basindan alinir. */
function kbSummarizer(store, config) {
  return async (text) => {
    const plan = await claudePlan(store, config);
    if (!plan.claude) return '';
    return replyWithClaude(store, config, KB_SUMMARY_SYSTEM, [{ role: 'user', content: `Belge:\n\n${text}` }], { maxTokens: 1500 });
  };
}

const SILENT_RE = /\[\[\s*SESS[İI]Z\s*\]\]/iu;

/** Adil'in Nerv'e soyledigi bir cumleye cevap uretir ve hafizaya yazar. */

async function converse(store, config, text, memory, screens = 1, { followUp = false, onSentence = null, onTier = null, via = 'yazi', speakerOk = false } = {}) {
  const { history, journal } = memory;
  let fallbackNotice = null;
  // Kopru bagli degilken "ben cevaplayayim mi?" sorusuna evet: bekleyen soru normal beyinle cevaplanir
  let skipBridge = false;
  const pend = await getPending(store);
  if (pend?.op === 'bridgefb' && String(text).trim().split(/\s+/).length <= 7 && YES_ADD_RE.test(text)) {
    await setPending(store, null);
    text = pend.text;
    skipBridge = true;
  }
  // "Hatirlayayim mi / sileyim mi" sorusuna gelen evet/hayir modelsiz, kesin olarak islenir
  const answered = skipBridge ? null : await answerPending(store, text);
  if (answered) {
    await saveTurn(store, history, text, answered);
    return { reply: answered, rest: answered, actions: [], notice: null, timing: { model: 0, tier: 'hafiza' } };
  }
  // Is modu onay sorusuna cevap: modelsiz, kuralla. "Her seferinde sor" kademesi sesle yalnizca profil dogrulanirsa.
  const approved = skipBridge ? null : await answerApproval(store, text, { via, speakerOk });
  if (approved) {
    await saveTurn(store, history, text, approved);
    return { reply: approved, rest: approved, actions: [{ type: 'bridge', status: true }], notice: null, timing: { model: 0, tier: 'kopru' } };
  }
  // Nerv'i konusarak gelistirme: "kendini gelistir", "yayinla", "geri al", "degisikligi iptal et" ve bekleyen onaya evet/hayir
  const devSaid = skipBridge ? null : await devTurn(store, text, { via: via === 'ses' ? 'ses' : 'yazi' });
  if (devSaid) {
    await saveTurn(store, history, text, devSaid);
    return { reply: devSaid, rest: devSaid, actions: [{ type: 'dev' }], notice: null, timing: { model: 0, tier: 'kopru' } };
  }
  // "Detay ver / devamini oku": son cevabin sesli okunmayan kismi (modelsiz)
  if (DETAIL_RE.test(text) && String(text).trim().split(/\s+/).length <= 6) {
    const more = await lastMore(store, history);
    if (more) {
      await saveTurn(store, history, text, more);
      return { reply: more, rest: more, actions: [{ type: 'speak', all: true }], notice: null, timing: { model: 0, tier: 'hafiza' } };
    }
  }
  // Hizli yol: saat, tarih, selam, ayarlar modelsiz ve kopruye gitmeden aninda
  const fast = fastReply(text);
  if (fast && !(followUp && fast.greet)) {
    await saveTurn(store, history, text, fast.reply);
    return { reply: fast.reply, rest: fast.reply, actions: fast.actions, notice: null, timing: { model: 0, tier: 'aninda' } };
  }
  // Sunucudaki ekransiz tarayici: "YouTube'a gir", "Google'da ara", "ikinciye tikla" (kopru modunda da)
  const browsed = await browserTurn(store, text, history);
  if (browsed) return browsed;
  // "Magaza bagli mi / kontrol eder misin": Nerv gercek baglantiyi dener, kisa cevap (modelsiz, kopruye gitmez)
  if (STORE_CHECK_RE.test(text) && STORE_RE.test(text) && !STORE_DATA_RE.test(text) && !/(?:^|[^\p{L}])claude/iu.test(text)) {
    const say = await storeCheckReply(store);
    await saveTurn(store, history, text, say);
    return { reply: say, rest: say, actions: [{ type: 'trendyol' }], notice: null, timing: { model: 0, tier: 'aninda' } };
  }
  // Claude koprusu komutlari (ve kopru modu acikken her soru) bilgisayardaki Claude'a gider
  const bridged = skipBridge ? null : await bridgeTurn(store, text, history, { followUp });
  if (bridged?.fallback) { fallbackNotice = bridged.notice; if (!followUp) onSentence?.(bridged.notice); }
  else if (bridged) return bridged;
  // Istem iki parca: degismeyen onek (kurallar + Adil hakkinda bilgiler) onbellege girer,
  // saat, ekran, gunluk gibi her istekte degisen kisim onun arkasina gelir.
  const prevUser = [...history].reverse().find((m) => m.role === 'user')?.content || '';
  const kb = await kbContext(store, `${text} ${prevUser}`);
  let system = `Şu an: ${nowTR()} (Türkiye saati).\nAdil'in şu an kullandığı ekran sayısı: ${screens}.`;
  if (kb.relevant) system += `\n\n${kb.relevant}`;
  // Trendyol sorusunda guncel ozet (kisisel veri icermez)
  if (TY_ASK_RE.test(`${text} ${prevUser}`) && (await tyStatus(store)).configured) {
    const snap = await tySnapshot(store).catch((e) => ({ configured: true, at: Date.now(), errors: { trendyol: e.message } }));
    system += `\n\n${snapshotText(snap)}`;
  }
  const recent = journal.slice(-JOURNAL_CONTEXT);
  system += projectsContext(await loadProjects(store));
  const driveIndex = (await store.get('drive:index')) || [];
  const brief = projectsBrief(driveIndex, await loadTasks(store));
  if (brief) system += brief;
  const others = [...new Set(driveIndex.filter((f) => f.kind === 'rapor' || !f.kind).map((f) => f.project))];
  if (others.length) system += `\n\nDrive'daki diğer proje raporları: ${others.slice(0, 20).join(', ')}.`;
  const bridgeLast = await store.get('bridge:last');
  system += browserContext(await store.get('browser:last'));
  if (bridgeLast && Date.now() - bridgeLast.at < 3_600_000) system += `\n\nBilgisayardaki Claude'un (köprü) son cevabı. Soru: ${bridgeLast.q}\nCevap: ${bridgeLast.a}`;
  if (recent.length) system += `\n\nSon duyduklarım:\n${recent.map((j) => `[${j.t}] ${j.text}`).join('\n')}`;
  if (followUp) system += '\n\nBu son cümlede "Nerv" denmedi; yalnızca az önceki konuşmanın devamı olabileceği için sana iletildi. Cümle sana yöneltilmiş açık bir soru ya da istek değilse (yarım, anlamsız, senin kendi cevabının yankısı ya da başkasıyla konuşma gibi görünüyorsa) yalnızca [[SESSIZ]] yaz, başka hiçbir şey yazma. Anlamadığını söyleme, soru sorma.';
  const messages = [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }];
  const plan = await claudePlan(store, config);
  let notice = fallbackNotice;
  if (plan.reason === 'budget') notice = `Bu ayın ${BUDGET.totalUsd} dolarlık Claude bütçesi doldu, ay sonuna kadar ücretsiz modelle cevaplıyorum.`;
  else if (plan.claude && !plan.search) system += '\n\nBu ay web araması bütçesi doldu; güncel bilgi sorulursa bilginin eski olabileceğini söyle.';
  let tier = pickTier(text);
  // Butcenin %80'i gecildiyse pahali kademeler kapanir
  if (tier !== 'hizli' && (await getSpend(store)).total >= BUDGET.totalUsd * 0.8) tier = 'hizli';
  onTier?.(plan.claude ? tier : 'ucretsiz');
  const t0 = Date.now();
  let firstAt = 0;
  // "Nerv"siz devam cumlelerinde akis yok: once [[SESSIZ]] olup olmadigi bilinmeli
  const stream = onSentence && !followUp ? sentenceStream((s) => { if (!firstAt) firstAt = Date.now(); onSentence(s); }) : null;
  const lengthMode = await answerLength(store);
  const SYSTEM_PROMPT = systemPrompt(lengthMode);
  const stable = `${SYSTEM_PROMPT}${kb.core ? `\n\n${kb.core}` : ''}`;
  // Ucretsiz modele (Groq) Adil'in kisisel bilgileri varsayilan olarak gitmez; yalnizca kurallar
  // (ad ve hitap onlarin icinde). Ayarlar'da "ucretsiz modele de gonder" acilirsa bilgi tabani da gider.
  const toGroq = !plan.claude && (await kbSettings(store)).toGroq;
  const raw = plan.claude
    ? await replyWithClaude(store, config, cachedSystem(stable, system), messages, { search: plan.search, tier, onText: stream ? (d) => stream.push(d) : null })
    : await replyWithGroq(config, toGroq ? `${stable}\n\n${system}` : `${SYSTEM_PROMPT}\n\n${system.replace(kb.relevant, '').trim()}`, messages);
  const timing = { model: Date.now() - t0, tier: plan.claude ? tier : 'ucretsiz', ...(firstAt ? { first: firstAt - t0 } : {}) };
  if (followUp && SILENT_RE.test(raw)) return { reply: null, actions: [], notice, silent: true, timing };
  const { text: spoken, actions: all } = extractActions(String(raw).replace(SILENT_RE, ''));
  let reply = dropVocative(spoken);
  // Akisla okunan cumleler + kalan kisim: okunan metin cevapla birebir ayni kalsin
  let rest = reply;
  if (stream?.sent.length) {
    const tail = extractActions(stream.rest().replace(SILENT_RE, '')).text;
    rest = tail;
    reply = [...stream.sent, tail].filter(Boolean).join(' ');
  }
  const pc = all.filter((a) => a.type === 'pc');
  const actions = all.filter((a) => !['pc', 'research', 'note', 'drive', 'gorev', 'kbadd', 'kbask', 'kbdel', 'tydraft', 'tysend'].includes(a.type));
  const tySaid = await applyTyActions(store, config, all, actions);
  if (tySaid) { reply = tySaid; rest = tySaid; }
  const kbSaid = await applyKbActions(store, all, text, reply);
  if (kbSaid) {
    // Akisla okunmus cumleler tekrar okunmasin: yalnizca eklenen soru kalir
    rest = kbSaid.extra && stream?.sent.length ? kbSaid.extra : kbSaid.say;
    reply = kbSaid.say;
  }
  const drive = all.find((a) => a.type === 'drive');
  if (drive) {
    const summarize = summarizer(store, config);
    try {
      const r = drive.do === 'oku' ? await readSpeech(store, summarize, drive.project)
        : drive.do === 'projeler' ? await projectsSpeech(store, summarize)
          : drive.do === 'bekleyen' ? await expectedFor(store, summarize, drive.project)
            : await changesSpeech(store, summarize);
      reply = r.text;
      rest = r.text;
      if (r.id) actions.push({ type: 'report', source: 'drive', id: r.id });
    } catch (e) {
      if (!(e instanceof DriveError)) throw e;
      reply = e.message;
    }
  }
  const gorev = all.find((a) => a.type === 'gorev');
  if (gorev) {
    const r = await createTask(store, (await store.get('drive:index')) || [], { proje: gorev.project, baslik: gorev.title, istek: gorev.text });
    reply = r.say;
    rest = r.say;
  }
  for (const a of all) {
    if (a.type === 'research') await queueResearch(store, a.topic, a.project);
    if (a.type === 'note') await addProjectNote(store, a.project, a.text);
  }
  if (pc.length) {
    const sent = await queuePc(store, pc);
    if (!sent) notice = [notice, 'Bilgisayar yardımcısı bağlı değil; bilgisayar komutu gönderilemedi.'].filter(Boolean).join(' ');
  }
  // Hafizada ne acildigi kalsin ki "onu kapat" gibi sorular anlasilsin
  const note = all.filter((a) => ['open', 'close', 'pc'].includes(a.type)).map((a) => (a.type === 'open' ? `[[AC adres=${a.url} ekran=${a.screen} yer=${a.place}]]` : a.type === 'close' ? `[[KAPAT ekran=${a.screen === 'all' ? 'hepsi' : a.screen}]]` : `(bilgisayara gönderildi: ${a.do} ${a.name || a.path || a.url || a.dir || a.key || a.place || ''})`)).join(' ');
  await saveTurn(store, history, text, note ? `${reply} ${note}` : reply);
  return { reply, rest, actions, notice, timing };
}

/** Tarayici komutu: etkin makine ekransiz tarayicili yardimciysa oraya gider; degilse null (eski yol: gorunur pencere). */
async function browserTurn(store, text, history) {
  const it = browserIntent(text);
  if (!it) return null;
  // Tarayici sozu hicbir durumda kopruye (Claude'a) ya da modele gitmez: Nerv kisa ve dogru cevap verir
  const dev = await activeDevice(store);
  let say;
  const actions = [];
  const mode = dev?.bridge?.browser?.mode;
  if (!dev) say = 'Bağlı bir bilgisayar yardımcısı yok; Ayarlar\'dan bir makine eşleştir.';
  else if (!isOnline(dev)) say = `${dev.name} şu an bağlı değil; tarayıcı komutunu gönderemedim.`;
  else if (!mode) say = `${dev.name} yardımcısı ${dev.bridge?.version || 'eski sürüm'}; tarayıcı için 1.3 ya da üstü gerek. Ayarlar'da "Yardımcıyı güncelle"ye bas, sonra tekrar söyle.`;
  else if (mode !== 'ekransiz') {
    // Masaustu (gorunur oturum): eski davranis, sayfa o makinenin ekraninda acilir
    const url = visibleUrl(it);
    const sid = Number.isInteger(dev.bridge.browser.session) ? `, oturum ${dev.bridge.browser.session}` : '';
    if (it.op === 'sina') say = `${dev.name} ${dev.bridge?.version || ''} masaüstü kipinde${sid}; ekransız tarayıcı kapalı, sayfalar o makinenin ekranında açılır. Sunucuysa ayar dosyasına "tarayiciModu": "ekransiz" yazılabilir.`.replace(/\s+/g, ' ');
    else if (!url) say = `${dev.name} masaüstü kipinde: sayfayı ekranında açabilirim ama tıklama ve kaydırmayı orada sen yaparsın.`;
    else { await queuePc(store, [{ do: 'url', url }]); say = `${dev.name} ekranında açıyorum.`; }
  } else {
    const req = Math.random().toString(36).slice(2, 12);
    await queuePc(store, [{ do: 'tarayici', req, ...it }]);
    say = nowSay(it.op);
    actions.push({ type: 'browser', id: req, op: it.op });
  }
  await saveTurn(store, history, text, say);
  return { reply: say, rest: say, actions, notice: null, timing: { model: 0, tier: 'aninda' } };
}

/** Yardimcidan gelen sonuc metni; eski guncelleyicilerin teknik hatalari insan diline cevrilir. */
export function updateMessage(body = {}) {
  const m = String(body.message || '').slice(0, 200);
  if (body.do !== 'guncelle' || body.ok) return m;
  if (/bilinmeyen dosya/i.test(m)) return 'Güncellenemedi: bu yardımcı eski, yeni dosya listesini tanımıyor. Site düzeltildiyse tekrar dene; olmazsa sunucuda elle güncelleme komutunu çalıştır (KOPRU-KURULUM.md › Elle güncelleme).';
  if (/SHA-256|doğrulanamadı/i.test(m)) return 'Güncellenemedi: indirilen dosya doğrulanamadı, hiçbir dosya değişmedi. Birkaç dakika sonra tekrar dene.';
  if (/alınamadı|indirilemedi/i.test(m)) return `Güncellenemedi: dosyalar Nerv sitesinden indirilemedi. ${m}`;
  return `Güncellenemedi: ${m}`;
}

/** Gorunur kipte acilacak adres (yalnizca sayfa acma ve arama). */
function visibleUrl(it) {
  if (it.op === 'git') return it.url;
  if (it.op === 'ara' && it.site === 'youtube') return `https://www.youtube.com/results?search_query=${encodeURIComponent(it.q)}`;
  if (it.op === 'ara') return `https://www.google.com/search?q=${encodeURIComponent(it.q)}`;
  return null;
}

const STORE_RE = /(?:^|[^\p{L}])(?:trendyol|ma[ğg]aza)/iu;
const STORE_CHECK_RE = /(?:ba[ğg]l[ıi]|ba[ğg]lant[ıi]|[çc]al[ıi][şs][ıi]yor\s+mu|aktif\s+mi|a[çc][ıi]k\s+m[ıi])/iu;
// Siparis/soru/stok sorusu baglanti denetimi degildir: beyin guncel ozetle cevaplar
const STORE_DATA_RE = /(?:sipari[şs]|soru|stok|iade|[üu]r[üu]n|sat[ıi][şs]|ciro|kargo)/iu;
/** Trendyol baglantisini gercekten dener (tek ucuz istek) ve kisa cevap verir. */
export async function storeCheckReply(store) {
  if (!(await tyStatus(store)).configured) return "Trendyol mağazası Nerv'e bağlı değil. Ayarlar'dan satıcı numarası ve API anahtarlarını girmen gerekiyor.";
  const r = await tyTest(store);
  return r.ok ? 'Kontrol ettim: Trendyol mağazan bağlı, bağlantı çalışıyor.' : `Kontrol ettim: Trendyol bağlantısı şu an çalışmıyor. ${String(r.message || '').slice(0, 160)}`;
}

/** Son cevabin (Nerv ya da kopru, hangisi yeniyse) sesli okunmayan kismi. */
async function lastMore(store, history) {
  const last = [...history].reverse().find((m) => m.role === 'assistant');
  const bl = await store.get('bridge:last');
  const job = await store.get('bridge:job');
  const lastAt = (await store.get('turn:at')) || 0;
  let full = last?.content || '';
  // Kopru cevabi daha yeniyse onu oku (bitmis ya da hala yaziliyor)
  if (job?.text && job.at >= lastAt - 5000) full = job.result || job.text;
  else if (bl && bl.at >= lastAt) full = bl.a;
  full = full.replace(/\[\[[^\]]*\]\]|\([^)]*gönderildi[^)]*\)/g, '').trim();
  const { more } = voiceCut(speakable(full), voiceLimits(await answerLength(store)));
  return more ? more.slice(0, 3000) : '';
}

/** Kopru sorusunu yardimciya iletir. Yeni oturumda (istenirse) hafiza ozeti de eklenir. */
async function askBridge(store, text, { fresh = false } = {}) {
  const set = await bridgeSettings(store);
  const memory = set.memory ? (await kbContext(store, text)).core : '';
  return startBridge(store, (a) => queuePc(store, a), { prompt: text, fresh, memory });
}

/** Cumle kopru komutuysa isler ve Nerv'in kisa cevabini dondurur; degilse null. */
async function bridgeTurn(store, text, history, { followUp = false } = {}) {
  const job = await store.get('bridge:job');
  const running = !!job && (job.status === 'running' || job.status === 'queued');
  const mode = await effectiveMode(store);
  const it = bridgeIntent(text, { mode, running });
  if (!it) return null;
  if (it.viaMode) {
    // "Nerv"siz devam cumlesi cok kisaysa (yari kalmis soz, yanki) Claude'a gitmez; beyin [[SESSIZ]] ile eler
    if (followUp && String(text).trim().split(/\s+/).length < 3) return null;
    // Yardimci bagli degilse tek cumleyle soyle, normal beyin cevaplasin
    const pc = await activeDevice(store);
    if (!pc || !isOnline(pc)) return { fallback: true, notice: 'Sunucudaki Claude şu an bağlı değil; bu cevabı ben veriyorum.' };
  }
  let say;
  const actions = [];
  const queue = (a) => queuePc(store, a);
  if (it.op === 'panel') {
    say = 'Claude köprüsü panelini açtım.';
    actions.push({ type: 'panel', slot: 'sag', content: 'kopru' }, { type: 'bridge', overlay: true });
  } else if (it.op === 'mode') {
    await saveBridgeSettings(store, { mode: it.on });
    say = it.on ? "Köprü modu açık: sorularını bilgisayardaki Claude'a iletiyorum." : 'Köprü modu kapandı, artık ben cevaplıyorum.';
    actions.push({ type: 'bridge', status: true });
  } else if (it.op === 'stop') {
    await cancelBridge(store, queue);
    say = 'Durdurdum.';
    actions.push({ type: 'bridge', stop: true });
  } else {
    let prompt = it.prompt;
    if (it.op === 'forward') {
      const prevUser = [...history].reverse().find((m) => m.role === 'user')?.content || '';
      const prevReply = [...history].reverse().find((m) => m.role === 'assistant')?.content || '';
      prompt = prevUser || it.prompt
        ? [prevUser && `Adil'in Nerv'e sorduğu: ${prevUser}`, prevReply && `Nerv'in cevabı: ${prevReply}`, it.prompt && `Adil'in eki: ${it.prompt}`, 'Bunu sen ele al.'].filter(Boolean).join('\n')
        : '';
    }
    if (it.op === 'new' && !prompt) {
      await newTopic(store);
      say = 'Claude ile yeni konu açtım. Ne sormak istersin?';
      actions.push({ type: 'bridge', status: true });
    } else if (!prompt) {
      say = "Claude'a ne sorayım?";
    } else {
      try {
        const j = await askBridge(store, prompt, { fresh: !!it.fresh || it.op === 'new' });
        // Kopru modunda kisa: "Bakıyorum." (cevap gelince okunur)
        say = it.viaMode ? 'Bakıyorum.' : "Claude'a soruyorum.";
        actions.push({ type: 'bridge', id: j.id });
      } catch (e) {
        if (!(e instanceof BridgeError)) throw e;
        await setPending(store, { op: 'bridgefb', text: prompt });
        say = `${e.message} İstersen ben cevaplayayım; evet de.`;
      }
    }
  }
  await saveTurn(store, history, text, say);
  return { reply: say, rest: say, actions, notice: null, timing: { model: 0, tier: 'kopru' } };
}

async function saveTurn(store, history, text, reply) {
  const next = [...history, { role: 'user', content: text, t: stamp() }, { role: 'assistant', content: reply, t: stamp() }];
  await store.set('history', next.slice(-HISTORY_TURNS));
  await store.set('turn:at', Date.now());
}

// ---- Sesle hafiza: hatirla / unut ---------------------------------------------
// Nerv kendiliginden kalici bilgi eklemez: yalnizca Adil acikca isterse ya da "hatirlayayim mi?" sorusuna evet derse.

const REMEMBER_RE = /(^|[^\p{L}])(hat[ıi]rla|not\s+al|not\s+et|kaydet|akl[ıi]nda\s+tut|unutma|ezberle|haf[ıi]zana\s+(al|ekle|yaz|kaydet))(?=$|[^\p{L}])/iu;
const NO_RE = /^\s*(n[eö]r[vf]\W*)?(hay[ıi]r|vazge[çc]|iptal|silme|ekleme|kaydetme|hat[ıi]rlama|gerek\s+yok|bo[şs]\s*ver|dur)/iu;
const YES_ADD_RE = /^\s*(n[eö]r[vf]\W*)?(evet|olur|tamam|ekle|kaydet|hat[ıi]rla|aynen|elbette|tabii|l[üu]tfen)/iu;
const YES_DEL_RE = /^\s*(n[eö]r[vf]\W*)?(evet|olur|tamam|sil|onayl[ıi]yorum|aynen|elbette|tabii|unut)/iu;

const YES_SEND_RE = /^\s*(n[eö]r[vf]\W*)?(evet|onayl[ıi]yorum|onayla|onay|g[öo]nder|tamam|olur)/iu;

/** Urun taslagi komutlari. Model gonderemez: [[URUN_GONDER]] yalnizca onay sorusu dogurur. */
async function applyTyActions(store, config, all, actions) {
  const draft = all.find((a) => a.type === 'tydraft');
  const send = all.find((a) => a.type === 'tysend');
  if (!draft && !send) return null;
  try {
    if (draft) {
      const d = await draftFromText(store, draft.text, tyExtractor(store, config), { fresh: draft.fresh });
      actions.push({ type: 'trendyol', draft: d.id });
      if (!send) return draftSpeech(d);
    }
    const id = await store.get('ty:current');
    if (!id) return 'Açık bir ürün taslağı yok. Önce ürünü anlat.';
    const prep = await prepareSend(store, id);
    await setPending(store, { op: 'tysend', draftId: id, token: prep.token });
    return `Trendyol'a gönderilecek: ${prep.summary}. Onaylıyor musun?`;
  } catch (e) {
    if (e instanceof TyError) return e.message;
    throw e;
  }
}

/** Taslak cikarimi icin model (dusunen kademe; harcamaya yazilir). */
function tyExtractor(store, config) {
  return async (system, user) => {
    const plan = await claudePlan(store, config);
    if (!plan.claude) throw new TyError('Ürün taslağını sesle çıkarmak için Claude gerekli (bütçe dolmuş ya da anahtar yok). Trendyol panelinden elle doldurabilirsin.');
    return replyWithClaude(store, config, system, [{ role: 'user', content: user }], { tier: 'dusun', maxTokens: 4000, keepLines: true });
  };
}

const preview = (t, n = 90) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };

async function answerPending(store, text) {
  const p = await getPending(store);
  if (!p) return null;
  const short = String(text).trim().split(/\s+/).length <= 7;
  if (short && NO_RE.test(text)) { await setPending(store, null); return 'Peki, vazgeçtim.'; }
  if (short && p.op === 'tysend' && YES_SEND_RE.test(text)) {
    await setPending(store, null);
    try {
      await submitDraft(store, p.draftId, p.token, { via: 'ses' });
      return "Trendyol'a gönderdim. Sonucu gelince haber veririm.";
    } catch (e) {
      if (e instanceof TyError) return e.message;
      throw e;
    }
  }
  if (short && p.op === 'add' && YES_ADD_RE.test(text)) {
    await setPending(store, null);
    const item = await addItem(store, p.item);
    return `Hatırlayacağım: ${item.title}.`;
  }
  if (short && p.op === 'del' && YES_DEL_RE.test(text)) {
    await setPending(store, null);
    const gone = [];
    for (const id of p.ids) { try { gone.push((await removeEntry(store, id)).title); } catch { /* zaten silinmis */ } }
    return gone.length ? `Sildim: ${gone.join(', ')}.` : 'O kayıt zaten silinmiş.';
  }
  await setPending(store, null); // baska konuya gecildi
  return null;
}

/** Cevaptaki hafiza komutlarini isler; sesli cevabi degistirmesi gerekirse yeni metni dondurur. */
async function applyKbActions(store, all, text, reply) {
  const del = all.find((a) => a.type === 'kbdel');
  if (del) {
    const kb = await loadKb(store);
    const found = del.ids.map((id) => kb.items.find((i) => i.id === id) || kb.docs.find((d) => d.id === id)).filter(Boolean);
    if (!found.length) return { say: 'Hafızada böyle bir kayıt bulamadım.' };
    await setPending(store, { op: 'del', ids: found.map((x) => x.id) });
    return { say: `Şunu sileceğim: ${found.map((x) => `${x.title}${x.text ? ` (${preview(x.text)})` : ''}`).join('; ')}. Sileyim mi?` };
  }
  const add = all.find((a) => a.type === 'kbadd');
  const ask = all.find((a) => a.type === 'kbask');
  if (add && REMEMBER_RE.test(text)) {
    const body = { kind: add.kind, title: add.title, text: add.text };
    let item;
    if (add.id) { try { item = await updateItem(store, add.id, body); } catch { item = null; } }
    if (!item) item = await addItem(store, body);
    return reply ? null : { say: `Hatırlayacağım: ${item.title}.` };
  }
  const offer = ask || add; // Adil istemeden eklenmek istenen bilgi: once sorulur
  if (offer) {
    await setPending(store, { op: 'add', item: { kind: offer.kind, title: offer.title, text: offer.text } });
    const base = String(reply || '').replace(/\s*(Not ettim|Hatırlayacağım|Kaydettim)[^.!?]*[.!?]?\s*$/iu, '').trim();
    if (/hat[ıi]rlayay[ıi]m\s+m[ıi]/iu.test(base)) return base === reply ? null : { say: base };
    const extra = `Bunu hatırlayayım mı: ${offer.title || preview(offer.text, 60)}?`;
    return { say: base ? `${base} ${extra}` : extra, extra };
  }
  return null;
}

// ---- Gunluk gundem --------------------------------------------------------

const AGENDA_PROMPT = `Görevin: bugünün dünya gündemini çıkarmak. Web aramasıyla güvenilir haber kaynaklarına bak.
Tam 20 madde yaz. Her madde tek kısa Türkçe cümle olsun ve sonunda parantez içinde kaynağın adı bulunsun.
Biçim kesinlikle şöyle, başka hiçbir şey yazma:
1. Madde cümlesi. (Kaynak adı)
2. ...
Konular dünyadan ve Türkiye'den genel gündem olsun: siyaset, ekonomi, piyasalar, teknoloji, bilim, spor, önemli olaylar. Yorum ekleme.`;

/** "1. Cumle. (Kaynak)" satirlarini maddelere cevirir. */
export function parseAgenda(text) {
  const items = [];
  for (const line of String(text || '').split(/\n+/)) {
    const m = line.match(/^\s*(\d{1,2})[.)]\s*(.+?)\s*$/);
    if (!m) continue;
    let body = m[2].replace(/\*\*/g, '').trim();
    let source = '';
    const s = body.match(/\(([^()]{2,60})\)\s*\.?\s*$/);
    if (s) { source = s[1].replace(/^kaynak:\s*/i, '').trim(); body = body.slice(0, s.index).trim(); }
    if (body) items.push({ text: body, source });
  }
  return items.slice(0, 20);
}

/**
 * Bugunun gundemini dondurur; yoksa uretir (gunde bir kez). Cron da bunu cagirir.
 * @returns {Promise<{day:string, at:number, items:{text:string, source:string}[]} | {pending:true}>}
 */
export async function getAgenda(store, config) {
  const day = dayKey();
  const cached = await store.get('agenda');
  if (cached?.day === day) return cached;
  if (!config?.anthropicKey) throw new AgendaError('Gündem için Claude anahtarı gerekli.');
  const plan = await claudePlan(store, config);
  if (!plan.search) throw new AgendaError('Bu ayın arama bütçesi doldu, gündem bugün hazırlanamadı.');
  // Ayni anda iki kez uretilmesin
  const lock = await store.get('agendaLock');
  if (lock?.day === day && Date.now() - lock.at < 3 * 60 * 1000) return { pending: true };
  await store.set('agendaLock', { day, at: Date.now() });
  try {
    const raw = await replyWithClaude(store, config, AGENDA_PROMPT, [
      { role: 'user', content: `Bugün ${nowTR()}. Bugünün 20 maddelik dünya gündemini çıkar.` },
    ], { search: true, maxUses: 6, maxTokens: 6000, keepLines: true });
    // Metin parcalari birlesirken satir sonlari kaybolabilir; numaralardan bol
    const items = parseAgenda(raw.replace(/(?<=[).!?])[ \t]+(?=\d{1,2}[.)]\s)/g, '\n'));
    if (items.length < 10) throw new AgendaError('Gündem çıkarılamadı, biraz sonra tekrar dene.');
    const agenda = { day, at: Date.now(), items };
    await store.set('agenda', agenda);
    return agenda;
  } finally {
    await store.set('agendaLock', { day, at: 0 });
  }
}

class AgendaError extends Error {}

const AGENDA_ASK_RE = /g[üu]ndem/iu;
const AGENDA_VERB_RE = /(oku|s[öo]yle|neler|ne var|nedir|anlat|listele|s[ıi]rala)/iu;

function agendaSpeech(agenda) {
  return `Bugünün gündemi. ${agenda.items.map((it, i) => `${i + 1}. ${it.text}`).join(' ')}`;
}

// ---- Ses parcasi ---------------------------------------------------------

/**
 * Ses parcasini yaziya cevirir; Nerv'e seslenildiyse cevap uretir.
 * send verilirse ara olaylar (duyulan metin, cumleler) akisla gonderilir.
 */
async function hear(store, config, wav, { active, screens, keep, speakerOk = false, safe = false }, send = null) {
  const tStt = Date.now();
  const text = await transcribe(config, wav, { safe });
  const timing = { stt: Date.now() - tStt };
  if (isHallucination(text)) return { text: '', addressed: false, timing };
  const lastReply = [...((await store.get('history')) || [])].reverse().find((m) => m.role === 'assistant')?.content;
  if (lastReply && !containsWake(text) && echoesReply(text, lastReply)) return { text: '', addressed: false, echo: true, timing };
  // Cevaptan sonraki "Nerv"siz devam suresinde nezaket sozlerine (ya da yankiya benzeyen kisa parcalara) cevap verilmez
  const wake = containsWake(text);
  // "Hatirlayayim mi / sileyim mi" sorulduysa kisa "evet / hayir" da cevap sayilir
  let addressed = wake || (active && (!isSmallTalk(text) || !!(await getPending(store)) || (await pendingApprovals(store)).length > 0));
  send?.({ type: 'heard', text, addressed, wake, timing: { ...timing } });
  const memory = await loadMemory(store);
  let reply = null;
  let actions = [];
  let notice = null;
  let rest = null;
  if (addressed && AGENDA_ASK_RE.test(text) && AGENDA_VERB_RE.test(text)) {
    const agenda = await getAgenda(store, config).catch((e) => ({ error: e.message }));
    reply = agenda.items ? agendaSpeech(agenda) : agenda.pending ? 'Gündem hazırlanıyor, bir dakika sonra tekrar sor.' : agenda.error;
    rest = reply;
  } else if (addressed) {
    let silent;
    let t;
    ({ reply, rest, actions, notice, silent, timing: t } = await converse(store, config, text, memory, screens, {
      followUp: !wake,
      onSentence: send ? (s) => send({ type: 'say', text: s }) : null,
      onTier: send ? (tier) => send({ type: 'tier', tier }) : null,
      via: 'ses',
      speakerOk,
    }));
    Object.assign(timing, t);
    if (silent) addressed = false; // Nerv'e soylenmemis: cevap yok, gunluge yazilir
  }
  if (!addressed && keep) {
    await store.set('journal', [...memory.journal, { t: stamp(), text }].slice(-JOURNAL_LINES));
  }
  return { text, addressed, reply, rest, actions, notice, timing };
}

// ---- Uc noktalar ---------------------------------------------------------

/**
 * @param {Request} req
 * @param {{get(key:string):Promise<any>, set(key:string, value:any):Promise<void>, setIfNew?(key:string, value:any):Promise<boolean>}} store
 */
export async function handle(req, store) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');
  try {
    const config = await store.get('config');

    if (path === '/api/status' && req.method === 'GET') {
      const auth = await checkPassword(store, config, req);
      return json({ configured: !!config, authorized: auth.ok, ...(auth.locked ? { locked: auth.locked } : {}), brain: config?.anthropicKey ? 'claude' : 'groq', ...(auth.ok ? { spend: await getSpend(store) } : {}) });
    }

    if (path === '/api/setup' && req.method === 'POST') {
      // Ilk kurulum serbesttir; sonraki degisiklikler mevcut sifreyi ister.
      if (config) {
        const auth = await checkPassword(store, config, req);
        if (auth.locked) return lockedError(auth.locked);
        if (!auth.ok) return json({ error: 'Şifre yanlış.' }, 401);
      }
      const body = await req.json().catch(() => ({}));
      const password = String(body.password || '');
      const groqKey = String(body.groqKey || config?.groqKey || '').trim();
      const anthropicKey = String(body.anthropicKey ?? config?.anthropicKey ?? '').trim();
      if (password.length < 8) return json({ error: 'Şifre en az 8 karakter olmalı.' }, 400);
      if (!groqKey) return json({ error: 'Groq anahtarı gerekli.' }, 400);
      try {
        groqModelCache = null;
        await groqModels(groqKey);
      } catch (e) {
        return json({ error: 'Groq anahtarı çalışmadı. Anahtarı kontrol et.' }, 400);
      }
      const salt = randomBytes(16).toString('hex');
      const next = { salt, passHash: hashPassword(password, salt), groqKey, anthropicKey, createdAt: config?.createdAt || Date.now() };
      if (!config && store.setIfNew) {
        if (!(await store.setIfNew('config', next))) return json({ error: 'Kurulum zaten yapılmış.' }, 409);
      } else {
        await store.set('config', next);
      }
      return json({ ok: true });
    }

    if (!config) return json({ error: 'Kurulum yapılmamış.' }, 409);

    // Bilgisayar yardimcisinin kendi uc noktalari: sifre degil cihaz anahtari ister
    if (['/api/pc/poll', '/api/pc/result', '/api/pc/hello', '/api/pc/bridge', '/api/pc/approval', '/api/pc/dev', '/api/pc/browser'].includes(path)) {
      const dev = await deviceFromRequest(store, req);
      if (!dev) return json({ error: 'Cihaz anahtarı geçersiz.' }, 401);
      if (path === '/api/pc/poll' && req.method === 'GET') {
        let commands = await takeQueue(store, dev);
        const hold = pollHoldMs(url.searchParams.get('wait'));
        if (!commands.length && hold && (await waitQueue(dev.id, hold))) commands = await takeQueue(store, dev);
        return json({ commands });
      }
      if (path === '/api/pc/approval' && req.method === 'GET') return json(await approvalStatus(store, dev, url.searchParams.get('id') || ''));
      if (req.method !== 'POST') return json({ error: 'Bulunamadı.' }, 404);
      const body = await req.json().catch(() => ({}));
      if (path === '/api/pc/result') {
        const entry = { t: stamp(), pc: dev.name, id: String(body.id || '').slice(0, 20), do: String(body.do || '').slice(0, 20), ok: !!body.ok, message: updateMessage(body) };
        await store.set('pclog', [...((await store.get('pclog')) || []), entry].slice(-50));
        if (body.do === 'gorev_yaz') await taskResult(store, String(body.file || '').slice(0, 120), !!body.ok, String(body.message || ''));
        return json({ ok: true });
      }
      if (path === '/api/pc/hello') {
        const info = helloInfo(body);
        const br = browserHello(body.bridge?.browser);
        if (br) info.browser = br;
        await deviceHello(store, dev, info);
        if (info.beyin) await flushTasks(store); // bekleyen gorevler Drive klasorune yazilsin
        return json({ ok: true });
      }
      if (path === '/api/pc/approval') return json(await createApproval(store, dev, body));
      if (path === '/api/pc/dev') return json(await devPart(store, body, dev.id));
      if (path === '/api/pc/browser') return json(await saveBrowserResult(store, body));
      return json(await bridgePart(store, body, dev.id));
    }

    // Google'in yonlendirmesi sifre tasimaz; tek kullanimlik "state" ile dogrulanir
    if (path === '/api/drive/callback' && req.method === 'GET') {
      try {
        await finishAuth(store, url.searchParams);
        return CALLBACK_PAGE(true, 'Nerv artık "Nerv Raporlar" klasörünü okuyabilir (yalnızca okuma). Bu sekmeyi kapatabilirsin.');
      } catch (e) {
        if (e instanceof DriveError) return CALLBACK_PAGE(false, e.message);
        throw e;
      }
    }

    // Urun gorselleri herkese acik (Trendyol bu adresten ceker); adres tahmin edilemez
    if (path.startsWith('/api/img/') && req.method === 'GET') {
      const img = await loadImage(store, path.slice('/api/img/'.length));
      if (!img) return new Response('yok', { status: 404 });
      return new Response(img.bytes, { headers: { 'content-type': img.type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
    }

    const auth = await checkPassword(store, config, req);
    if (auth.locked) return lockedError(auth.locked);
    if (!auth.ok) return json({ error: 'Şifre yanlış.' }, 401);

    // Ses parcasi: yaziya cevir, gunluge yaz, Nerv'e seslenildiyse cevap ver.
    if (path === '/api/hear' && req.method === 'POST') {
      const wav = new Uint8Array(await req.arrayBuffer());
      if (wav.length < 2000) return json({ text: '', addressed: false });
      // 16 kHz 16 bit WAV: saniyede 32 KB. 24 MB ≈ 12,5 dakika (Groq'un dosya siniri 25 MB). Eskiden 4 MB (~2 dk) idi, uzun konusmalar atiliyordu.
      if (wav.length > MAX_HEAR_BYTES) return json({ error: 'Konuşma 12 dakikadan uzun; lütfen bölerek anlat.' }, 413);
      const opts = {
        active: url.searchParams.get('active') === '1',
        screens: Math.min(9, Math.max(1, Number(url.searchParams.get('screens')) || 1)),
        keep: url.searchParams.get('journal') !== '0',
        // Sayfa, sesi kayitli profille karsilastirdi ve esigi gecti (Nerv'in kendi sesi/yankisi gonderilmez)
        speakerOk: url.searchParams.get('spk') === '1',
        // Guvenli mod: 1.0 oncesi yaziya cevirme (model listesi + eski ipucu)
        safe: url.searchParams.get('safe') === '1',
      };
      if (!/ndjson/.test(req.headers.get('accept') || '')) return json(await hear(store, config, wav, opts));
      // Akis: once duyulan metin, sonra cevap cumle cumle, en sonda kalan her sey
      const { readable, writable } = new TransformStream();
      const w = writable.getWriter();
      const enc = new TextEncoder();
      const send = (o) => w.write(enc.encode(`${JSON.stringify(o)}\n`)).catch(() => {});
      (async () => {
        try {
          const out = await hear(store, config, wav, opts, send);
          await send({ type: 'done', ...out });
        } catch (e) {
          const r = errorResponse(e);
          await send({ type: 'error', status: r.status, ...(await r.json()) });
        } finally {
          await w.close().catch(() => {});
        }
      })();
      return new Response(readable, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }

    // Yazi ile konusma: Siri kisayolu ve ileride baska cihazlar icin.
    if (path === '/api/chat' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const text = String(body.text || '').trim();
      if (!text) return json({ error: 'Metin boş.' }, 400);
      const screens = Math.min(9, Math.max(1, Number(body.screens) || 1));
      const { reply, actions, notice, timing } = await converse(store, config, text, await loadMemory(store), screens);
      return json({ text, reply, actions, notice, timing });
    }

    if (path === '/api/memory' && req.method === 'GET') return json(await loadMemory(store));

    // Trendyol (tek magaza): okuma + yalnizca onayli urun acma
    if (path === '/api/trendyol' || path.startsWith('/api/trendyol/')) {
      try {
        const seg = path.split('/').slice(3);
        const body = async () => req.json().catch(() => ({}));
        if (path === '/api/trendyol' && req.method === 'GET') {
          const status = await tyStatus(store);
          const snapshot = status.configured ? await tySnapshot(store, { force: url.searchParams.get('yenile') === '1' }) : null;
          if (status.configured && (await listDrafts(store)).some((x) => x.status === 'gönderildi')) await checkBatches(store).catch(() => {});
          return json({ status, snapshot, drafts: await listDrafts(store), log: (await readLog(store)).slice(0, 30) });
        }
        if (path === '/api/trendyol' && req.method === 'DELETE') { await removeTy(store); return json({ status: await tyStatus(store) }); }
        if (path === '/api/trendyol/settings' && req.method === 'POST') return json({ status: await saveTy(store, await body()) });
        if (path === '/api/trendyol/test' && req.method === 'POST') return json({ ...(await tyTest(store)), status: await tyStatus(store) });
        if (path === '/api/trendyol/announce' && req.method === 'GET') return json(await takeAnnouncements(store));
        if (path === '/api/trendyol/categories' && req.method === 'GET') return json({ categories: await searchCategories(store, url.searchParams.get('q') || '') });
        if (seg[0] === 'categories' && seg[2] === 'attributes' && req.method === 'GET') return json({ attributes: await categoryAttributes(store, seg[1]) });
        if (path === '/api/trendyol/brands' && req.method === 'GET') return json({ brands: await searchBrands(store, url.searchParams.get('q') || '') });
        if (path === '/api/trendyol/cargo' && req.method === 'GET') return json({ providers: await cargoProviders(store) });
        if (path === '/api/trendyol/log' && req.method === 'GET') return json({ log: await readLog(store) });
        if (path === '/api/trendyol/images' && req.method === 'POST') return json(await saveImage(store, new Uint8Array(await req.arrayBuffer()), url.origin));
        if (path === '/api/trendyol/drafts' && req.method === 'GET') return json({ drafts: await listDrafts(store) });
        if (path === '/api/trendyol/drafts' && req.method === 'POST') {
          const b = await body();
          const d = b.text ? await draftFromText(store, String(b.text).slice(0, 4000), tyExtractor(store, config), { fresh: true }) : await newDraft(store);
          return json({ draft: d, missing: missingFields(d), errors: validateDraft(d) });
        }
        if (seg[0] === 'drafts' && seg[1]) {
          const id = seg[1];
          if (!seg[2] && req.method === 'GET') { const d = await getDraft(store, id); const { sendToken, ...pub } = d; return json({ draft: pub, missing: missingFields(d), errors: validateDraft(d) }); }
          if (!seg[2] && req.method === 'PUT') { const d = await updateDraft(store, id, await body()); const { sendToken, ...pub } = d; return json({ draft: pub, missing: missingFields(d), errors: validateDraft(d) }); }
          if (!seg[2] && req.method === 'DELETE') { await deleteDraft(store, id); return json({ drafts: await listDrafts(store) }); }
          if (seg[2] === 'fill' && req.method === 'POST') { const d = await draftFromText(store, String((await body()).text || '').slice(0, 4000), tyExtractor(store, config), { draftId: id }); const { sendToken, ...pub } = d; return json({ draft: pub, missing: missingFields(d), errors: validateDraft(d) }); }
          // Ekrandaki "Trendyol'a gonder": once belirtec + ozet, Adil onaylayinca gonderim
          if (seg[2] === 'prepare' && req.method === 'POST') return json(await prepareSend(store, id));
          if (seg[2] === 'send' && req.method === 'POST') { const d = await submitDraft(store, id, String((await body()).token || ''), { via: 'ekran' }); return json({ draft: { ...d, sendToken: undefined } }); }
        }
      } catch (e) {
        if (e instanceof TyError) return json({ error: e.message }, e.status);
        throw e;
      }
    }

    // Kalici bilgi tabani ("Adil hakkinda")
    if (path === '/api/kb' || path.startsWith('/api/kb/')) {
      try {
        const id = path.split('/')[3] === 'doc' ? path.split('/')[4] : path.split('/')[3];
        const cleanId = String(id || '').replace(/[^a-z0-9]/gi, '');
        if (path === '/api/kb' && req.method === 'GET') return json(await kbStatus(store));
        if (path === '/api/kb' && req.method === 'POST') return json({ item: await addItem(store, await req.json().catch(() => ({}))) });
        if (path === '/api/kb' && req.method === 'DELETE') {
          if (url.searchParams.get('onay') !== 'hepsi') return json({ error: 'Hepsini silmek için onay gerekli.' }, 400);
          await clearKb(store);
          return json(await kbStatus(store));
        }
        if (path === '/api/kb/export' && req.method === 'GET') {
          return new Response(JSON.stringify(await exportKb(store), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="nerv-hafiza-${dayKey()}.json"` } });
        }
        if (path === '/api/kb/settings' && req.method === 'POST') return json({ settings: await saveKbSettings(store, await req.json().catch(() => ({}))) });
        if (path === '/api/kb/doc' && req.method === 'POST') return json({ doc: await addDoc(store, await req.json().catch(() => ({})), kbSummarizer(store, config)) });
        if (path.startsWith('/api/kb/doc/') && req.method === 'GET') {
          const doc = (await loadKb(store)).docs.find((d) => d.id === cleanId);
          return doc ? json({ ...doc, text: await docText(store, doc) }) : json({ error: 'Belge bulunamadı.' }, 404);
        }
        if (cleanId && req.method === 'PUT') {
          const body = await req.json().catch(() => ({}));
          if (cleanId.startsWith('b')) return json({ doc: await updateDoc(store, cleanId, body, kbSummarizer(store, config)) });
          return json({ item: await updateItem(store, cleanId, body) });
        }
        if (cleanId && req.method === 'DELETE') { await removeEntry(store, cleanId); return json(await kbStatus(store)); }
      } catch (e) {
        if (e instanceof KbError) return json({ error: e.message }, e.status);
        throw e;
      }
    }

    // Arastirmalar ve projeler
    if (path === '/api/research' && req.method === 'GET') return json({ jobs: (await store.get('research:index')) || [] });
    if (path === '/api/research/announce' && req.method === 'GET') {
      const ids = (await store.get('research:announce')) || [];
      if (!ids.length) return json({ done: [] });
      await store.set('research:announce', []);
      const jobs = await Promise.all(ids.map((id) => store.get(`research:${id}`)));
      return json({ done: jobs.filter(Boolean).map((j) => ({ id: j.id, topic: j.topic, summary: j.summary })) });
    }
    if (path.startsWith('/api/research/') && req.method === 'GET') {
      const job = await store.get(`research:${path.slice('/api/research/'.length).replace(/[^a-z0-9]/gi, '')}`);
      return job ? json(job) : json({ error: 'Araştırma bulunamadı.' }, 404);
    }
    if (path === '/api/projects' && req.method === 'GET') {
      const all = await loadProjects(store);
      const index = (await store.get('drive:index')) || [];
      const beyin = projectStates(index).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime))).map((f) => ({ id: f.id, project: f.project, updated: f.updated || f.modifiedTime, ozet: String(f.ozet || '').slice(0, 300), bekleyen: String(f.bekleyen || '').slice(0, 200) }));
      const tasks = (await loadTasks(store)).slice(-10).reverse().map((t) => ({ file: t.file, proje: t.proje, baslik: t.baslik, state: t.state, durum: t.durum, error: t.error || null }));
      return json({ projects: Object.entries(all).map(([key, p]) => ({ key, name: p.name, notes: p.notes.length, research: (p.research || []).length, last: p.notes.at(-1)?.text?.slice(0, 120) || '' })), beyin, tasks });
    }
    // Nerv-Beyin: Drive degisikliklerini izler (son tarama eskiyse yeniden tarar), bekleyen gorevleri
    // yazabilen makineye gonderir ve tamamlanan gorevleri bir kez bildirir.
    if (path === '/api/beyin/announce' && req.method === 'GET') {
      await syncIfStale(store, summarizer(store, config), BEYIN.staleMs);
      await flushTasks(store);
      return json({ done: await takeTaskAnnouncements(store), dev: await takeDevAnnouncements(store) });
    }
    // Bildirimler (Web Push): abonelik, tercihler, deneme; sayfa gorunurken bildirim gitmesin diye "buradayim"
    if (path === '/api/push' && req.method === 'GET') return json(await pushStatus(store));
    if (path === '/api/push/here' && req.method === 'POST') {
      const subs = (await pushSubs(store)).length;
      if (subs) await markHere(store);
      return json({ ok: true, subs });
    }
    if (path === '/api/push/subscribe' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      const origin = new URL(req.url).origin;
      if (origin.startsWith('https://')) await store.set('push:origin', origin);
      try { return json({ ok: true, ...(await addSub(store, b)), ...(await pushStatus(store)) }); } catch (e) { return json({ error: e.message }, 400); }
    }
    if (path === '/api/push/remove' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      await removeSub(store, String(b.id || ''));
      return json(await pushStatus(store));
    }
    if (path === '/api/push/prefs' && req.method === 'POST') {
      await savePushPrefs(store, await req.json().catch(() => ({})));
      return json(await pushStatus(store));
    }
    if (path === '/api/push/test' && req.method === 'POST') {
      const r = await notify(store, { kind: 'deneme', title: 'Nerv', body: 'Bildirimler çalışıyor.', url: '/', tag: 'deneme' }, { force: true, origin: new URL(req.url).origin.startsWith('https://') ? new URL(req.url).origin : undefined });
      return json({ ...r, ...(await pushStatus(store)) });
    }
    // Gelistirme paneli ve ekran dugmeleri (guvenlik dosyasi degistiyse yayin onayi yalnizca buradan)
    if (path === '/api/dev' && req.method === 'GET') return json(await devStatus(store));
    if (path === '/api/dev/diff' && req.method === 'GET') return json({ diff: String((await store.get('dev:diff')) || '') });
    if (path === '/api/dev/decide' && req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      return json({ say: await decideDev(store, { id: String(b.id || ''), ok: b.ok === true, via: 'ekran' }), ...(await devStatus(store)) });
    }
    if (['/api/dev/publish', '/api/dev/rollback', '/api/dev/cancel'].includes(path) && req.method === 'POST') {
      const say = path.endsWith('publish') ? await requestPublish(store) : path.endsWith('rollback') ? await requestRollback(store) : await cancelDev(store);
      return json({ say, ...(await devStatus(store)) });
    }
    if (path.startsWith('/api/projects/') && req.method === 'GET') {
      const p = (await loadProjects(store))[path.slice('/api/projects/'.length)];
      return p ? json(p) : json({ error: 'Proje bulunamadı.' }, 404);
    }

    // Dogal ses: cumle basina mp3. Hata ya da kota dolunca sayfa cihaz sesine duser.
    if (path === '/api/tts' && req.method === 'GET') return json(await ttsStatus(store));
    if (path === '/api/tts/settings' && req.method === 'POST') {
      try {
        await saveTts(store, await req.json().catch(() => ({})));
        return json(await ttsStatus(store));
      } catch (e) {
        if (e instanceof TtsError) return json({ error: e.message }, e.status);
        throw e;
      }
    }
    if (path === '/api/tts' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      try {
        const { audio, cached } = await synthesize(store, body.text, body.voice);
        return new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=604800', 'x-nerv-cached': cached ? '1' : '0' } });
      } catch (e) {
        if (e instanceof TtsError) return json({ error: e.message, fallback: e.fallback }, e.status);
        throw e;
      }
    }

    // Google Drive (salt okunur proje raporlari)
    if (path.startsWith('/api/drive')) {
      try {
        if (path === '/api/drive' && req.method === 'GET') return json(await driveStatus(store));
        if (path === '/api/drive' && req.method === 'POST') { await saveDrive(store, await req.json().catch(() => ({}))); return json(await driveStatus(store)); }
        if (path === '/api/drive' && req.method === 'DELETE') { await disconnectDrive(store); return json(await driveStatus(store)); }
        if (path === '/api/drive/connect' && req.method === 'POST') return json({ url: await authUrl(store, `${url.origin}/api/drive/callback`, randomBytes(24).toString('base64url')) });
        if (path === '/api/drive/check' && req.method === 'POST') {
          const r = await syncDrive(store, summarizer(store, config), { force: true });
          return json({ changed: r.changed.map((f) => ({ id: f.id, name: f.name, project: f.project, summary: f.summary })), skipped: r.skipped, busy: !!r.busy });
        }
        if (path === '/api/drive/reports' && req.method === 'GET') return json({ reports: (await store.get('drive:index')) || [], status: await driveStatus(store) });
        if (path.startsWith('/api/drive/reports/') && req.method === 'GET') {
          const f = await store.get(`drive:file:${path.slice('/api/drive/reports/'.length).replace(/[^\w-]/g, '')}`);
          return f ? json(f) : json({ error: 'Rapor bulunamadı.' }, 404);
        }
      } catch (e) {
        if (e instanceof DriveError) return json({ error: e.message }, 400);
        throw e;
      }
    }

    // Bir site panel icinde (iframe) acilabilir mi? X-Frame-Options ve CSP frame-ancestors'a bakar.
    if (path === '/api/frameable' && req.method === 'GET') return json(await frameable(url.searchParams.get('url')));

    if (path === '/api/agenda' && req.method === 'GET') {
      try {
        return json(await getAgenda(store, config));
      } catch (e) {
        if (e instanceof AgendaError) return json({ error: e.message }, 503);
        throw e;
      }
    }

    // Bilgisayar yardimcisi yonetimi (Ayarlar ekranindan, sifreyle)
    if (path === '/api/pc' && req.method === 'GET') return json(await pcStatus(store));
    if (path === '/api/browser' && req.method === 'GET') return json(await browserState(store));
    if (path === '/api/browser/shot' && req.method === 'GET') {
      const img = await browserShot(store, url.searchParams.get('n'));
      if (!img) return json({ error: 'Görüntü yok (yalnızca son birkaç görüntü saklanır).' }, 404);
      return new Response(img, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
    }
    if (path === '/api/pc/pair' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      try {
        return json(await pairDevice(store, body.name)); // anahtar yalnizca bir kez gosterilir
      } catch (e) { return json({ error: e.message }, 409); }
    }
    if (path === '/api/pc/active' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      try { await setActive(store, String(body.id || '')); } catch (e) { return json({ error: e.message }, 404); }
      return json(await pcStatus(store));
    }
    // Is modu: makine basina, sifre yeniden girilerek acilir (sayfada onay penceresi de var)
    if (path === '/api/pc/mode' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.work === true && !passwordOk(config, String(body.password || ''))) return json({ error: 'Şifre yanlış; iş modu açılmadı.' }, 403);
      try { await setWorkMode(store, String(body.id || ''), body.work === true); } catch (e) { return json({ error: e.message }, 404); }
      return json(await pcStatus(store));
    }
    // Guven duzeyi: yalnizca sayfadan, "rahat" icin sifre yeniden girilir. Model ya da ses degistiremez (sohbet yolunda yok).
    if (path === '/api/pc/trust' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.level === 'rahat' && !passwordOk(config, String(body.password || ''))) return json({ error: 'Şifre yanlış; güven düzeyi değişmedi.' }, 403);
      try { await setTrust(store, String(body.id || ''), String(body.level || '')); } catch (e) { return json({ error: e.message }, 400); }
      return json(await pcStatus(store));
    }
    // Yardimciyi guncelle: yalnizca sayfadaki dugmeyle. Yardimci dosyalari Nerv'in kendi sitesinden indirir,
    // SHA-256 ile dogrular ve yeniden baslar. Sessiz/otomatik guncelleme yok.
    if (path === '/api/pc/update' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      try { await queueTo(store, String(body.id || ''), [{ do: 'guncelle' }]); } catch (e) { return json({ error: e.message }, 404); }
      return json({ ok: true });
    }
    if (path === '/api/prefs' && req.method === 'GET') return json(await getPrefs(store));
    if (path === '/api/prefs' && req.method === 'POST') return json(await savePrefs(store, await req.json().catch(() => ({}))));
    if (path === '/api/pc/rules' && req.method === 'DELETE') {
      await removeRule(store, url.searchParams.get('id') || '', url.searchParams.get('key') || '');
      return json(await pcStatus(store));
    }
    if (path === '/api/pc' && req.method === 'DELETE') {
      await removeDevice(store, url.searchParams.get('id') || null);
      return json({ ok: true });
    }

    // Claude koprusu (bilgisayardaki Claude Code, Adil'in aboneligiyle)
    if (path === '/api/bridge' || path.startsWith('/api/bridge/')) {
      const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
      try {
        if (path === '/api/bridge' && req.method === 'GET') return json(await bridgeStatus(store));
        if (path === '/api/bridge/read' && req.method === 'GET') return json(await bridgeRead(store, url.searchParams.get('id') || '', Number(url.searchParams.get('from')) || 0));
        if (path === '/api/bridge/ask' && req.method === 'POST') {
          const job = await askBridge(store, String(body.text || ''), { fresh: !!body.fresh });
          return json({ job: { id: job.id, q: job.q, status: job.status } });
        }
        if (path === '/api/bridge/approve' && req.method === 'POST') {
          await decideApproval(store, String(body.id || ''), { allow: body.allow === true, remember: body.remember === true, via: 'ekran' });
          return json(await bridgeStatus(store));
        }
        if (path === '/api/bridge/cancel' && req.method === 'POST') return json({ ok: await cancelBridge(store, (a) => queuePc(store, a)) });
        if (path === '/api/bridge/new' && req.method === 'POST') { await newTopic(store); return json(await bridgeStatus(store)); }
        if (path === '/api/bridge/settings' && req.method === 'POST') { await saveBridgeSettings(store, body); return json(await bridgeStatus(store)); }
      } catch (e) {
        if (e instanceof BridgeError) return json({ error: e.message }, 409);
        throw e;
      }
      return json({ error: 'Bulunamadı.' }, 404);
    }

    if (path === '/api/memory' && req.method === 'DELETE') {
      await store.set('history', []);
      await store.set('journal', []);
      return json({ ok: true });
    }

    return json({ error: 'Bulunamadı.' }, 404);
  } catch (e) {
    return errorResponse(e);
  }
}

function errorResponse(e) {
  {
    if (e instanceof UpstreamError && e.status === 429) return json({ error: 'Ücretsiz kullanım sınırına takıldık, biraz sonra tekrar dene.' }, 429);
    if (e instanceof UpstreamError && (e.status === 401 || e.status === 403)) return json({ error: 'Groq anahtarı çalışmıyor. Ayarlardan yeniden kurulum gerekebilir.' }, 502);
    if (e instanceof UpstreamError) return json({ error: 'Groq servisi (konuşmayı yazıya çeviren) hata verdi.', detail: e.message.slice(0, 200) }, 502);
    if (e instanceof Anthropic.PermissionDeniedError) return json({ error: 'Claude anahtarının bu modele izni yok.', detail: String(e.message).slice(0, 200) }, 502);
    if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.NotFoundError) return json({ error: 'Claude isteği kabul etmedi.', detail: String(e.message).slice(0, 200) }, 502);
    if (e instanceof Anthropic.APIConnectionError) return json({ error: 'Claude servisine ulaşılamadı, biraz sonra tekrar dene.' }, 502);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Claude anahtarı geçersiz.' }, 502);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'Claude kullanım sınırına takıldık, biraz sonra tekrar dene.' }, 429);
    console.error('nerv hata:', e);
    // Cloudflare ucretsiz plan gunluk sinirlari (istek, satir yazma): nedenini acikca soyle
    if (isQuota(e)) return quotaResponse(e);
    return json({ error: 'Beyinde bir hata oldu.', detail: String(e?.message || e).slice(0, 200), code: 'beyin' }, 500);
  }
}
