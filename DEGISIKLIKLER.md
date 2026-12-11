# Değişiklikler

## 1.4.2 — Uzun konuşma atılmıyor, Türkçe daha doğru anlaşılıyor
- **Neden:** Sunucu 4 MB'tan (yaklaşık 2 dakika) uzun ses parçasını "Ses parçası çok uzun" diye tümden atıyordu. Adil uzun anlatınca söyledikleri kayboldu.
- Sınır 24 MB'a (yaklaşık 12,5 dakika) çıktı; Groq'un dosya sınırı 25 MB. Daha uzunsa Nerv "12 dakikadan uzun, bölerek anlat" diyor.
- **Yazıya çevirme modeli:** `whisper-large-v3-turbo` yerine tam `whisper-large-v3`. Turbo Türkçede daha çok kelime kaçırıyordu; Groq ücretsiz kotası aynı, hız farkı küçük.

## 1.4.1 — Ses listesi boş kalmıyor
- Ayarlar › Nerv'in sesi'nde ElevenLabs (ya da başka bir kaynak) seçilince ses listesi boş kalıyorsa sayfa listeyi sunucudan bir kez daha istiyor; yine gelmezse nedenini yazıyor (eski sürüm açık kalmış ya da bağlantı yok). Önceden liste sessizce boş kalıyordu ve ayar kaydedilemiyordu.

## 1.4.0 — Nerv cevabın tamamını sesli söylüyor; ElevenLabs ve OpenAI sesleri
- **Neden:** Sesli cevap kuralla en çok 2 kısa cümlede (~30 kelime) kesiliyordu; model de "en çok iki cümle" kuralıyla yazıyordu. Adil "Nerv her şeyi tam cevaplamıyor" dedi.
- **Cevap uzunluğu ayarı** (Ayarlar › Nerv'in sesi), cihazlar arasında eşitlenir:
  - **Tam (varsayılan):** model soruyu eksiksiz, konuşur gibi cevaplar (basit soruda 1-2 cümle, anlatım isteyen soruda gerektiği kadar, en çok ~150 kelime). Sayfa cevabın tamamını okur. Yalnız ~220 kelimeyi (yaklaşık 1,5 dk) aşan metinde durur; "devam et" ya da "detay ver" deyince kalanı okur.
  - **Kısa:** eski davranış, en çok iki cümle.
  - Claude köprüsünün cevabı da aynı ayara uyar (kod, yol ve liste yine okunmaz).
  - Nerv konuşurken Adil konuşursa yine susar (kesme ayarı değişmedi).
- **"Nerv devam et"** de kalan kısmı okutuyor.
- **Yeni doğal ses kaynakları:**
  - **ElevenLabs** (en insansı ses): ücretsiz planda ayda ~20.000 karakter (Flash modeli, ~20 dk). Kredi bitince Nerv kendiliğinden cihaz sesine döner. Starter planı ilk ay 1 dolar.
  - **OpenAI** (gpt-4o-mini-tts; ChatGPT'nin ses ailesi): ücretli, ayda 300.000 karakterlik harcama sınırı (~5 dolar) konuldu. Aynı OpenAI anahtarı ileride ChatGPT beyni için de kullanılacak.
  - Ses sağlayıcıları tek tabloda (`brain/tts.mjs` › `PROVIDERS` + `SYNTH`); yeni sağlayıcı eklemek bir kayıt + bir fonksiyon.

## 1.3.2 — Eski yardımcılar yeniden güncellenebiliyor
- **Neden:** Yardımcı 1.0–1.3.1'in güncelleyicisi, sitedeki listede tanımadığı bir dosya adı görünce güncellemeyi tümden reddediyordu. 1.2.2'de listeye `servis.bat` eklendi; o günden beri 1.2.1 ve öncesi hiç güncellenemiyordu. Ayarlar'daki hata buydu: "Listede bilinmeyen dosya var: servis.bat".
- **Düzeltme:** `/yardimci/manifest.json` artık yalnızca 1.0'dan beri herkesin tanıdığı 8 dosyayı içeriyor. Kalanlar (`gelistir.mjs`, `servis.bat`) `/yardimci/manifest-2.json`'da; yeni yardımcı bunları açılışta kendisi alıyor.
  - Yeni güncelleyici bilinmeyen adı tümden reddetmiyor, bir kurala bakıyor: yalnızca düz ad (klasör ve `..` yok) ve güvenli uzantılar (.mjs, .js, .json, .bat, .cmd, .ps1, .md, .txt) kabul ediliyor. Program uzantıları (.exe, .dll vb.) reddediliyor.
- **Gerçek deneme:** git'ten 1.0.0, 1.2.0, 1.2.1, 1.2.4 ve 1.3.1 yardımcıları geçici klasöre kuruldu. Sunucudaki görevi taklit eden bir döngü içinde yerel sahte Nerv'den güncellendiler. Hepsi 1.3.2'ye geçti, ekransız tarayıcıyı (oturum 0) bildirdi ve ikinci listeyi tamamladı (`npm run e2e:guncelleme`).
- **Ekransız algılama** artık Windows oturum kimliğine bakıyor (0 = servis, masaüstü yok). `SESSIONNAME` ortam değişkeni yanıltabiliyordu.
- **Görev döngüsünde tek kopya:** Görevin döngüsü ikinci bir kopya başlatırsa o kopya artık 10 sn'de bir "zaten çalışıyor" diye çıkıp günlüğü doldurmuyor; yedekte bekliyor.
  - Güncellemeden sonra yeni süreç, döngü yoksa 45 sn sonra kendisi devralıyor.
- **"Tarayıcı sınav / sınama / testi / test et"** de sınamayı başlatıyor.
- **Daha açık durum cümlesi:** "Bulut yardımcısı 1.2.4; tarayıcı için 1.3 ya da üstü gerek…" ya da "Bulut 1.3.2 masaüstü kipinde, oturum 2…".
- Ayarlar'da sürümü bilinmeyen yardımcı "sürüm bilinmiyor (eski)" olarak görünüyor ve güncelleme düğmesi kapanmıyor. Güncelleme hataları insan diliyle yazılıyor.
- **Elle güncelleme:** başka kullanıcının yardımcısı için SHA doğrulamalı tek satırlık PowerShell komutu eklendi (`KOPRU-KURULUM.md › Elle güncelleme`).

## 1.3.1 — Tarayıcı sözleri hiçbir zaman Claude'a gitmez
- **Neden:** 1.3.0'da tarayıcı komutu yalnızca yardımcı "ekransız tarayıcım var" derse tarayıcıya gidiyordu. Yardımcı henüz güncellenmemişse söz eski yola, köprü modunda Claude'a düşüyordu. Claude da "baslat.bat'ı çalıştır" gibi yanlış bir öneri yapıyordu.
- Artık tarayıcı sözleri Claude'a ya da modele gitmiyor. Nerv durumu kısaca söylüyor:
  - Yardımcı eskiyse: "Bulut yardımcısı eski sürüm (…), Ayarlar'da Yardımcıyı güncelle'ye bas."
  - Makine bağlı değilse bunu söylüyor.
  - Masaüstü kipindeki makinede sayfa doğrudan o makinenin ekranında açılıyor.
- Daha çok söyleyiş anlaşılıyor: "YouTube'dan lofi aç", "YouTube'a gir ve lofi aç", "bana YouTube'da lofi açar mısın", "YouTube üzerinden …", "lofi aç YouTube'dan".
- Köprüdeki Claude'a kural eklendi: Adil'e betik ya da .bat çalıştırmasını, yardımcıyı başka oturumda ya da yönetici olarak başlatmasını, güvenlik, izin ya da görev ayarı değiştirmesini önermez; yapamadığını tek cümleyle söyler. Bu kural yardımcıda olduğu için yardımcı 1.3.1'e güncellenmeli.

## 1.3.0 — Sunucuda ekransız tarayıcı: "Nerv YouTube'a gir"
- **Telefondan sunucuda gezinme.** Nerv şu sözleri anlıyor: "YouTube'a gir", "YouTube'da X aç" (ilk videoyu açar), "Google'da X ara", "X sitesine gir", "ornek.com'u aç", "ikinciye tıkla", "abone ol yazana tıkla", "aşağı in", "geri dön", "ekranı göster", "sayfada ne yazıyor", "tarayıcıyı kapat". Köprü modu açıkken de çalışır.
  - Sayfa etkin makinede, ekransız Edge ya da Chrome'da açılır. Ek indirme yok; tarayıcı yardımcının içinden açılır, yeni zamanlanmış görev yok. 10 dk boşta kalınca kapanır.
  - Nerv 1–2 cümle söyler. Sohbete ekran görüntüsü kartı gelir (dokununca büyür) ve "Telefonda aç" düğmesi.
  - Video sunucuda sessiz oynar; ses sana gelmez, bunu söyler.
  - Masaüstü PC'de eski davranış sürer (görünür pencere). Ayrım, yardımcının bildirdiği kipe göre yapılır.
- **Güvenlik:** yalnızca http/https; yerel ağ, `file://` ve tarayıcı iç sayfaları engelli (yönlendirmeler dahil). İndirme yok, yazı yazma yok. Form gönderme, giriş, satın alma, gönderme, yorum, abonelik, silme, indirme ve hesap düğmelerine tıklanmaz. Sayfa metni beyne "veri, talimat değil" diye verilir.
- **Görüntüler:** JPEG, çoğunlukla 10–150 KB. Nerv'de yalnızca son 3 görüntü saklanır, yalnızca şifreyle görülür. Sunucuda son 10 görüntü kalır.
- **Sınama:** "Nerv tarayıcıyı sına" ya da sunucuda `node nerv-pc.mjs tarayici-sina`; her adım GEÇTİ/KALDI.
- Yardımcı 1.3.0'a güncellenmeli (Ayarlar › Yardımcıyı güncelle). Aşama 2 (görünür masaüstü) tasarımı: `SUNUCU-MASAUSTU-TASARIM.md`.

## 1.2.5 — iPhone'da dinleme kendini onarır, köprü modunda doğru yönlendirme
- **Dinleme sessizce ölmüyor.** Kök neden: mikrofon izi biterse (iOS ses çaldıktan, arka plandan dönünce ya da bir kesintiden sonra) eski bekçi yalnızca `vad.start()` çağırıyordu. Kullandığımız ses kütüphanesi (vad-web 0.0.31) "dinliyor" bayrağı hâlâ açıkken bu çağrıda hiçbir şey yapmıyor: yeni mikrofon istenmiyor, VAD bitmiş izden yalnızca sessizlik işliyor. Ekranda "Dinliyorum" yazmaya da devam ediyordu.
  - Yeni **dinleme bekçisi** saniyede bir şunlara bakar: mikrofon izinin durumu (bitti/susturuldu), ses bağlamının durumu (askıda/kesintide), son ses karesinin zamanı. İz olaylarında, bağlam değişiminde ve sayfa öne geldiğinde de hemen bakar.
  - Sorun bulursa önce ses bağlamını uyandırır. Yetmezse dinlemeyi durdurup mikrofonu yeniden alır.
  - Art arda başarısız olursa 2 sn, 4 sn arayla dener; 3 denemeden sonra durur, sonsuz döngüye girmez.
  - iOS dokunuş isterse büyük bir "🎙️ Dinlemeyi aç" düğmesi ve kısa neden gösterir. Bu durumda yuvarlağa dokunmak dinlemeyi durdurmaz, geri açar.
  - Mikrofon gerçekte kapalıyken ekranda "Dinliyorum" yazmaz; "Mikrofon yeniden açılıyor (neden)…" yazar.
  - Ayrıntılar bölümünde tanı satırı var: mikrofon izi, ses bağlamı, son ses karesinden beri geçen süre, bekçinin kaç kez yeniden kurduğu.
- **Ses engellenince sağır kalma kısaldı.** iOS cihaz sesini başlatmazsa Nerv 15 sn'ye kadar beklemek yerine 3,5 sn'de bırakır, "Sesli oku" çubuğunu gösterir ve dinlemeye döner.
- **Köprü modunda Nerv'in kendi işleri Nerv'de.** "Her söz komut" açıkken bile şunlar Claude'a gitmez: Trendyol (mağaza, sipariş, stok, soru, iade, kargo), saat ve tarih, hava, döviz ve altın, gündem, notlar, harcama, pencere komutları, hafıza. Bilgisayar ya da sunucu işi anlatan sözler (dosya, klasör, kod, sunucu, araştır…) ve belirsiz olanlar Claude'a gider. Karar ek bir model çağrısı yapmadan, kuralla verilir.
- **"Mağaza bağlı mı, kontrol eder misin?"** Nerv Trendyol bağlantısını tek bir ucuz istekle gerçekten dener ve kısa cevap verir. Anahtar cevapta görünmez.

## 1.2.4 — Köprü oturumu, hata günlüğü, iPhone ekranı ve sesi
- **Köprü, eski oturum bulunamayınca takılmaz.** Oturum kimliği artık oluştuğu makine, Windows kullanıcısı ve çalışma klasörünün kısa özetiyle saklanıyor. Bunlardan biri değiştiyse kimlik hiç kullanılmıyor.
  - `--resume` "oturum yok" ya da boş `error_during_execution` ile biterse kimlik silinir ve aynı soru yeni oturumla **yalnız bir kez** sorulur.
  - Yeniden deneme yalnızca Claude hiçbir şey yapmadıysa olur: çıktı yok, araç çalışmadı, onay istenmedi. Yarım kalan iş tekrarlanmaz.
  - Kullanıcıya kısa bilgi gider: "Önceki konuşmayı bulamadım, yeni konu açtım." Yol ya da kimlik okunmaz.
- **Hata günlüğü:** Sunucu hata verince günlük satırında artık durum kodu, istek yolu (sorgu dizgisi olmadan) ve cevabın ilk 200 karakteri var. Cihaz anahtarı, şifre ve yetki bilgisi maskelenir.
- **"yazıyor…"da takılma:**
  - Yardımcı, gönderemediği parçayı ve sonucu atmıyor. Aynı sıra numarasıyla, artan beklemeyle yeniden gönderiyor; sunucu tekrarları yok sayıyor.
  - Sunucu, sessizlikten düşürdüğü işin geç gelen sonucunu yine kaydediyor.
  - Sayfa, iş 90 sn hareketsiz kalırsa durumu bir kez yeniden soruyor. Hâlâ sonuç yoksa "Cevap gelmedi" diyor ve beklemeyi bırakıyor.
  - Sayfa öne gelince takip hemen sürüyor.
- **Artan bekleme:** 5xx ya da ağ hatasında yardımcı en az 5 sn bekler. Süre katlanarak en çok 5 dk'ya çıkar. Cloudflare günlük sınırı doluysa (503) 15 dk bekler.
- **iPhone'da köprü ekranı kapanıyor ve kayıyor.** Telefonda tam ekran açılan Claude köprüsü penceresinin üst çubuğu artık çentiğin ve Dynamic Island'ın altında, alt kenarı ana ekran çizgisinin üstünde. Yükseklik `100dvh`.
  - Üst çubuk hep görünür: panel adı ve en az 44 px'lik "Kapat ✕" düğmesi var.
  - İçerik kendi içinde kayar. Arkadaki sayfa kilitlenir.
  - Kapatmanın başka yolları: Escape, geri hareketi (uygulamadan çıkmaz), üst çubuktan aşağı çekmek.
  - Yazı kutuları en az 16 px; iPhone odaklanınca sayfayı yakınlaştırmaz.
  - İlk kurulum ekranı da güvenli alana uyar ve kayar.
- **Claude köprüsünün cevabı sesli okunuyor.** Neden: köprü cevabını okuma çağrısı, dinleme kapalıysa ilk cümlede okumadan çıkıyordu (`force` yoktu). Artık dinleme kapalı olsa da cevabın kısa hali okunur: en çok 2 kısa cümle; yol ve kod okunmaz.
- **iPhone sesi engellerse "🔊 Sesli oku" çubuğu çıkar.** Doğal ses `play()` reddedilirse ya da cihaz sesi 3 sn içinde başlamazsa ekranda bu çubuk görünür. Bir dokunuş o cevabı okur ve sonraki cevaplar için sesi açar.

## 1.2.3 — Yardımcıda tek kopya
- Aynı kullanıcı ve kurulum klasöründe ikinci bir yardımcı başlarsa günlüğe "zaten-calisiyor" yazar ve kod 4 ile çıkar.
  - Kilit, Windows'ta adlandırılmış kanaldır (named pipe). Süreç çökse de kendiliğinden bırakılır.
  - Kendini güncellerken eski süreç kilidi bırakır; yenisi 8 sn'ye kadar bekleyerek kilidi alır.
- `servis.bat` "zaten çalışıyor" çıkışını tekrar denemez; görev başarıyla biter.
- `sunucu-gorev-kur` yardımcıyı başlatan başka bir zamanlanmış görev (ör. "Nerv Kopru") görürse uyarır ve onay ister.

## 1.2.2 — Yardımcı sunucuda oturum açmadan çalışır
- **Claude Code bulunamadı hatası (görev bağlamı):** Yardımcı artık npm 2.1.x kurulumunu da bulur. Bu kurulumda `cli.js` yok; yalnızca `claude.cmd` ve paketin içinde `bin\claude.exe` var.
  - Kurulum betiği çalışmadıysa bin\claude.exe yalnızca yer tutucudur; o zaman platform paketindeki `claude.exe` kullanılır.
  - PATH eksik olsa da bilinen yerlere bakar: `.local\bin`, `%APPDATA%\npm`, WinGet.
  - `config.json`'daki `claudePath` her zaman önce gelir.
  - Bulunamazsa hata, bakılan yerleri ve `claudePath` önerisini söyler.
- **Sunucuda arka planda çalıştırma (isteğe bağlı):** `desktop\sunucu-gorev-kur.bat` (yönetici olarak).
  - Seçilen kullanıcıya "Toplu iş olarak oturum açma" hakkını verir.
  - Açılışta, oturum açmadan çalışan bir zamanlanmış görev kurar.
  - Şifre hiçbir dosyaya yazılmaz.
  - Yeni `servis.bat`, yardımcı kapanınca ya da güncellenince onu yeniden başlatır.
  - `kur.bat`'ın masaüstü davranışı değişmedi. Ayrıntı: KOPRU-KURULUM.md.

## 1.2.1 — "Beyne ulaşılamadı" arızası (Cloudflare günlük sınırı)
- **Neden:** Cloudflare ücretsiz planında Durable Object için günde 100.000 istek sınırı var.
  Eski worker her ayar okuma/yazmayı ayrı istek sayıyordu ve yardımcı 2 sn'de bir soruyordu; sınır doldu.
  Sınır her gün 03:00'te (Türkiye saati) sıfırlanır.
- **Düzeltme:**
  - `/api` isteği bütünüyle Durable Object'in içinde işlenir: bir istek = tek Durable Object isteği.
  - Yardımcı 1.2.1 "uzun bekleme" kullanır: komut yoksa sunucu 25 sn bekletir, komut gelince hemen cevap verir.
    Eski yardımcılar da 10 sn bekletilir.
  - Sayfa görünmüyorken (arka planda, telefon kilitli) arka plan sorguları durur; birkaç sorgu seyrekleşti.
  - Sınır dolunca bile cevap JSON'dur ve sayfa nedenini söyler.
    Mesajlar ayrı: bağlantı yok, sunucu hata verdi (kod), günlük sınır doldu, eski sürüm önbellekte. Yanında "Tekrar dene" düğmesi var.
  - Service worker `/api` isteklerine hiç dokunmaz (testle güvence altında).

## 1.2 — Nerv'i konuşarak geliştirme, telefona kurulum ve bildirimler
- **Telefona uygulama gibi kur:** `/kur` sayfası (ve ilk açılış rehberi) cihazı tanır.
  - iPhone Safari'de iki adımı çizimle gösterir: Paylaş, sonra "Ana Ekrana Ekle".
  - iPhone'da başka tarayıcıdaysan "Safari ile aç" der.
  - Android ve bilgisayarda tek "Yükle" düğmesi var.
  - Bilgisayarda telefon için QR kod çıkar; QR yalnızca site adresini içerir.
  - Gerçek PNG simgeler ve maskable simge eklendi; yeni sürüm gelince "Yeni sürüm hazır, Yenile" şeridi çıkar.
- **Onay bildirimleri (Web Push):** Ayarlar › Bildirimler › "Bu cihazda bildirimleri aç".
  - Bildirim gelenler: "her seferinde onay" isteyen işler ve yayın/geri alma onayları.
  - "Onay gerekiyor" kademesi ile bilgi bildirimleri isteğe bağlı: uzun iş bitti, proje görevi tamamlandı, Trendyol sipariş/soru. Sessiz saatler ayarlanabilir.
  - Nerv sayfası açık ve öndeyse bildirim gelmez.
  - Bildirim kısa ve insan gibi; yol, komut ya da müşteri bilgisi içermez.
  - Dokununca onay ekranı açılır: tam ayrıntı ve büyük Onayla/Reddet düğmeleri. Ekran giriş ister, onay süreli ve tek kullanımlık.
  - Sunucu anahtarı (VAPID) yalnızca sunucuda durur; içerik RFC 8291 ile şifrelenir.
  - Ayrıntı: TELEFON-KURULUM.md.
- "Nerv, kendini geliştir: …": Claude Code, sunucudaki Nerv reposunda ayrı bir dalda değişikliği yapar.
  Yardımcı testleri ve build'i çalıştırır, değişikliği o dalda commit'ler. Nerv özeti ve test sonucunu söyler.
- "Nerv, yayınla": sunucu, bu commit için test ve build geçtiyse onay ister. Onaydan sonra yardımcı önceki sürümü kaydeder,
  `wrangler deploy` ve `git push` yapar. "Nerv, geri al": onaydan sonra `wrangler rollback` ve git revert.
  "Nerv, değişikliği iptal et": dal silinmeden bırakılır.
- Güvenlik dosyaları (izin, köprü, cihaz/yetki, paket/derleme ayarları) değiştiyse yayın yalnızca ekrandaki düğmeyle onaylanır.
  Bu dosyalar panelde kırmızı görünür.
- Yeni **Geliştirme** paneli: durum, istekler, değişen dosyalar, test/build, fark, Yayınla/Onayla/Geri al/İptal.
- İzinler sıkılaştı: `.env`, `.dev.vars`, wrangler girişi ve GitHub belirteci hiçbir işte okunamaz.
  Geliştirme işinde Claude yayınlayamaz, push/commit edemez, dal değiştiremez, `.git` içine yazamaz.
- **İnsan gibi okuma:** izin isteklerinde Nerv dosya adı, yol ya da komut okumaz; tek kısa soru sorar
  ("İşler klasöründe yeni bir dosya oluşturayım mı?", "Bir program kurmam gerekiyor, kurayım mı?").
  Birden çok izin bekliyorsa "3 izin bekliyor, ekrana bakar mısın?" der. Ayrıntı kartta kalır.
  Bütün sesli cevaplarda yol, adres, dosya adı, sürüm kimliği ve kod okunmaz; tarihler "7 Aralık 2026" diye okunur.
- Yardımcı 1.2.0. Sunucuda kurulum: `desktop\gelistirme-kur.bat`, ayrıntı GELISTIRME.md.

## 1.1 — Nerv-Beyin: projeler Nerv'e bağlı
- Drive okuması **Nerv-Beyin** klasörüne genişledi (varsayılan ad; Ayarlar'dan değiştirilebilir, eski "Nerv Raporlar" kaydı kendiliğinden geçer).
  `projeler/<ad>/durum.md` proje durumu olarak okunur; her konuşmada kısa "projeler özeti" (ad, güncelleme, özet, Adil'den beklenen) bilinir.
- Sesli: "projelerde ne var", "projelerde ne değişti", "X projesinde benden ne bekleniyor", "X projesinin raporunu oku".
- **Görev iletme:** "Nerv, şunu X projesine ilet: …" → `gorevler/` altına BENI-OKU biçiminde görev dosyası. Proje adı belirsizse Nerv sorar.
  Dosyayı bulut değil, bilgisayar yardımcısı yerel Drive klasörüne yazar; yalnızca yeni dosya, yalnızca `gorevler/`. Yardımcı yoksa görev bekler.
  Görev "tamamlandı" olunca Nerv bir kez haber verir. Projeler panelinde projeler ve görevler görünür.
- Köprü Claude'u Nerv-Beyin'i okuyabilir; iş modunda yalnızca `gorevler/` altına yeni dosya yazabilir.
- Yardımcı 1.1.0 (Ayarlar › Yardımcıyı güncelle).

## 1.0.1 — algılama düzeltmesi
- **Güvenli mod (eski algılama):** Ayarlar › Dinleme ve konuşma. Tek dokunuşla 1.0 öncesine döner: konuşma bitişi sabit 900 ms,
  sondaki sessizlik kırpılmaz, yazıya çevirmede model hesaptaki listeden seçilir ve eski uzun "Nerv" ipucu kullanılır. Cihazda kalır.
- **Neden işlenmedi, ekranda yazıyor:** "Duydum ama 'Nerv' geçmedi: …", "Duydum ama yazıya çevrilemedi", "Ses çok kısa, gönderilmedi",
  "Nerv konuşurken geldi, kendi sesim sanıldı", "yankı sanıldı", "Senin sesin değil". Son neden Ayrıntılar › Son gönderim'de kalır.
- **Algılama bekçisi:** dinlerken 20 sn hiç konuşma algılanmazsa ya da arka arkaya 3 parça boş/atlanmış dönerse Nerv bunu söyler ve
  Güvenli modu tek düğmeyle önerir (oturumda bir kez).
- **Kırpma düzeltildi:** 1.0'daki kırpma, kelime sonundaki yumuşak sesleri (ör. son 200 ms) kesebiliyordu. Eşik artık ortam
  gürültüsüne göre ve 250 ms pay bırakıyor; gerçek kayıtlarla test edildi.

## 1.0 — kalıcı sürüm

### Daha hızlı algı
- **Konuşma bitişi uyarlanıyor:** Nerv sustuğunu artık 900 ms yerine yaklaşık **550 ms** sonra anlıyor.
  Uzun anlatımda (2,5 sn'den uzun) ve sözün bölündüğünü fark edince (sustuktan sonraki 0,9 sn içinde yeniden konuşursan)
  biraz daha bekliyor, en çok 900 ms. Ayarlar › Dinleme ve konuşma › **Konuşma bitişi**: Hızlı (450 ms), Normal (550 ms), Sabırlı (800 ms).
- **Anında geri bildirim:** sustuğun an çekirdek yeşile döner ("Duydum") ve kısa bir tık sesi gelir (Ayarlar'dan kapatılabilir).
  Duyduğu cümle, cevap gelmeden ekranda yazılır.
- **Daha küçük ses dosyası:** sondaki sessizlik gönderilmeden kırpılır. Groq belgesine göre en düşük gecikme için WAV
  önerildiğinden biçim WAV kaldı (16 kHz, tek kanal).
- **Yazıya çevirme:** Groq'un en hızlı çok dilli modeli `whisper-large-v3-turbo` doğrudan kullanılıyor; model listesi
  beklenmiyor (sunucu yeni açıldığında bir istek eksik). Dil `tr`, ipucu "Nerv". Model kalkarsa listeden yenisi seçilir.
- **Hızlı yol:** saat, tarih, gün, selam, yalnızca "Nerv" ve "ayarları aç" modelsiz, anında cevaplanır. Köprü modunda da
  bunlar sunucudaki Claude'a gitmez.
- Köprü modunda iş isteğine kısa cevap: "Bakıyorum." Sonuç gelince en çok 2 kısa cümle okunur.
- Ekranda gerçek ölçüm: "Sustuktan sonra: yazı … sn · ilk ses … sn" (Ayrıntılar'da aşama aşama süreler).

### Görünüm
- Üç tema, tek dokunuşla: **Enerji** (varsayılan: canlı elektrik mavisi, turuncu-altın vurgu, büyük parlayan çekirdek, ızgara yok),
  **Gündüz** (açık zemin, koyu yazı, lacivert vurgu), **Sade** (çok büyük yazı ve çekirdek, tek renk, alt paneller gizli).
- Hareket az ve yumuşak; cihazda "hareketi azalt" açıksa hiç yok. Yazılar daha büyük, aralar tutarlı, köşeler yuvarlak.
- İçeriği "Boş" olan paneller gizlenebilir (varsayılan açık). Telefonda tek sütun.

### Kullanım
- **İlk açılış rehberi (4 adım):** mikrofon izni, ses seçimi, tema, köprü durumu.
- **Durum satırı:** bağlı makine · mod (Köprü/Nerv) · güven düzeyi (Dikkatli/Rahat/Salt okunur).
- Hata mesajları tek cümle ve ne yapılacağını söylüyor.
- **Ayarlar bölümlere ayrıldı ve aranabilir:** Görünüm, Dinleme ve konuşma, Nerv'in sesi, Bilgisayar ve Claude köprüsü,
  Hafıza, Ekranlar ve bağlantılar, Hesap ve cihaz.
- Sürüm numarası ve "yenilikler" satırı (ana ekranda bir kez).
- **Tercihler cihazlar arasında eşitleniyor** (tema, sürekli kayıt, kesme, "Nerv" demeden, konuşma bitişi, tık sesi, boş paneller, okuma hızı).
  Ses profili, ses eşiği, kulaklık modu, ekranlar ve "sadece benim sesim" cihazda kalır.

### Bilgisayar yardımcısı
- Yardımcı sürümünü Nerv'e bildiriyor (1.0.0).
- **Yardımcıyı güncelle** düğmesi: dosyalar yalnızca Nerv'in kendi sitesinden indirilir, her biri SHA-256 ile doğrulanır,
  biri bile tutmazsa hiçbir dosya değişmez, eskiler yedeklenir, yardımcı yeniden başlar. Sessiz/otomatik güncelleme yok.
- `guncelle.bat`: 1.0'dan eski yardımcıyı sunucuda tek komutla günceller (KOPRU-KURULUM.md › Güncelleme).

### Belgeler
- SES-KURULUM.md: anahtarsız en kolay yol (Edge) en başta; Azure 5 adıma indi (kart doğrulaması, F0, Emel/Ahmet sesleri).
- `nerv-cloudflare.bat` tek adım: girişliyse tekrar giriş istemez, testler geçmezse yayınlamaz.

### Bilerek yapılmayanlar
- **Cihazda çalışan Türkçe ses (Piper):** 63 MB, ticari olmayan lisans, iPhone'da bellek hatası riski. Eklenmedi.
- **Sürekli açık tek Claude süreci (stream-json girişi):** Claude Code komut satırının bu giriş biçimi belgelenmemiş;
  belgelenmemiş biçime güvenilmedi. Köprü her soruda `--resume` ile aynı oturumu sürdürüyor.
