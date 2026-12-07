# Nerv + Google Drive kurulumu (salt okunur)

Bu kurulumla Nerv, Google Drive'ındaki **"Nerv-Beyin"** klasörünü yalnızca **okur** (1.1'den önce varsayılan ad "Nerv Raporlar" idi; Ayarlar'da bu eski ad kayıtlıysa Nerv kendiliğinden "Nerv-Beyin"e geçer, başka bir ad yazdıysan o kalır).
Nerv bu klasörde bir rapor değişince eskisiyle karşılaştırır, neyin değiştiğini birkaç cümleyle özetler ve sorunca sesli söyler.
Bulut tarafı Drive'a hiçbir şey yazmaz, silmez, paylaşmaz. Google'a da yalnızca okuma izni (`drive.readonly`) istenir.
Görev dosyalarını bilgisayar yardımcısı, bilgisayardaki Google Drive klasörüne yazar (KOPRU-KURULUM.md › Nerv-Beyin).

Kurulum yaklaşık 15 dakika sürer. Bir kez yapılır.

> **Önemli kural:** İstemci kimliği, gizli anahtar ve yenileme anahtarı **yalnızca Nerv'in Ayarlar ekranına** yazılır.
> Bunları sohbete, e-postaya ya da başka bir yere yapıştırma.

---

## 0. Drive'daki klasör: Nerv-Beyin

Klasörün biçimini içindeki `BENI-OKU.md` anlatır. Nerv şunları okur:

- `projeler/<proje-adi>/durum.md`: her Claude projesinin kendi durum raporu. Nerv her konuşmada bunların kısa özetini
  (proje adı, güncelleme tarihi, özet, "Adil'den beklenen") bilir; ayrıntıyı soruya göre okur. Projeler panelinde görünür.
- `projeler/<proje-adi>/` içindeki diğer dosyalar: o projenin raporu.
- `gorevler/*.md`: Nerv üzerinden projelere iletilen görevler. Bir görevin `Durum:` satırı "tamamlandı" olunca Nerv bir kez haber verir.
- Kökteki `BENI-OKU.md` rapor sayılmaz. Kökteki başka alt klasörler eski düzende okunur (alt klasör adı = proje adı).

Okunan dosya türleri: Google Dokümanlar, Google E-Tablolar, Google Slaytlar, `.md`, `.txt`, `.csv`, `.json`.
PDF ve Word dosyaları şimdilik okunmaz (panelde "okunamayan tür" diye görünür).

Sesli komutlar:
- "Nerv, projelerde ne var?" → tüm projelerin kısa durumu.
- "Nerv, projelerde ne değişti?" → son sorduğundan beri değişen raporlar.
- "Nerv, Vestoy projesinde benden ne bekleniyor?" → o projenin "Adil'den beklenen" bölümü (proje söylemezsen hepsi).
- "Nerv, Vestoy projesinin raporunu oku" → durum raporu.
- "Nerv, şunu Vestoy projesine ilet: …" → `gorevler/` altına görev dosyası. Proje adı belirsizse Nerv sorar.

Nerv, sayfa dinlerken Drive'ı 10 dakikada bir yeniden tarar (değişiklikleri ve biten görevleri yakalamak için).

## 1. Google Cloud projesi aç

1. **console.cloud.google.com** adresine Drive'ın olduğu Google hesabıyla gir.
2. İlk kez giriyorsan hizmet şartlarını okuyup kabul et.
3. Üstteki proje seçiciye tıkla → **Yeni Proje** (New Project).
4. Proje adı: `Nerv` → **Oluştur** (Create). Oluşunca üstteki seçiciden **Nerv** projesini seçili hale getir.

## 2. Google Drive API'yi aç

1. Sol üstteki menü (☰) → **API'ler ve Hizmetler** (APIs & Services) → **Kitaplık** (Library).
2. Arama kutusuna `Google Drive API` yaz, çıkan sonuca tıkla.
3. **Etkinleştir** (Enable) düğmesine bas.

> Bunu atlarsan Nerv "Google Drive API etkin değil" der.

## 3. İzin ekranını (Google Auth Platform) ayarla

1. Menü (☰) → **Google Auth Platform** → **Branding** (Marka).
2. "Google Auth Platform not configured yet" yazıyorsa **Get Started** (Başlayın) düğmesine bas:
   1. **App name** (Uygulama adı): `Nerv`. **User support email**: kendi e-postan. **Next**.
   2. **Audience** (Hedef kitle): **External** (Harici) seç. Kişisel Gmail hesabında tek seçenek budur. **Next**.
   3. **Contact information**: kendi e-postan. **Next**.
   4. **I agree to the Google API Services: User Data Policy** kutusunu işaretle → **Continue** → **Create**.
3. Sol menüden **Data Access** (Veri erişimi) → **Add or Remove Scopes** (Kapsam ekle/kaldır).
   1. Listede `.../auth/drive.readonly` satırını bul ve işaretle (filtre kutusuna `drive.readonly` yazabilirsin).
      Listede yoksa alttaki **Manually add scopes** kutusuna `https://www.googleapis.com/auth/drive.readonly` yapıştır → **Add to table**.
   2. **Update** → sayfanın altında **Save**.
   3. Bu kapsam Google'ın "kısıtlı" (restricted) sınıfındadır. Kişisel kullanımda (100 kişiden az) doğrulama gerekmez; yalnızca bağlanırken bir uyarı görürsün (5. adım).
4. Sol menüden **Audience** (Hedef kitle) → **Test users** → **Add users** → kendi Gmail adresini yaz → **Save**.

## 4. İstemci kimliği oluştur

1. Sol menüden **Clients** (İstemciler) → **Create Client** (İstemci oluştur).
2. **Application type**: **Web application** (Web uygulaması).
3. **Name**: `Nerv sunucu` (yalnızca konsolda görünür).
4. **Authorized redirect URIs** (Yetkili yönlendirme URI'leri) altında **Add URI** → tam olarak şunu yaz:

   ```
   https://nerv.ahmettetik-tr.workers.dev/api/drive/callback
   ```

   "Authorized JavaScript origins" kısmına bir şey yazma. "Use this client for an AI-powered agent" kutusunu işaretleme.
5. **Create** (Oluştur).
6. Açılan pencerede **Client ID** ve **Client secret** görünür.
   **Gizli anahtar (Client secret) yalnızca bu pencerede bir kez görünür** (Google Haziran 2025'ten beri sonradan göstermiyor).
   İki yol var:
   - En kolayı: Nerv'i başka bir sekmede aç ve ikisini **doğrudan Nerv Ayarlar'a** yapıştır (6. adım), sonra bu pencereyi kapat.
   - Ya da **Download JSON** ile dosyayı indir; Nerv'e girdikten sonra dosyayı sil.
   - Kaybedersen: aynı istemciye girip **Add secret** ile yenisini oluştur, eskisini sil.

## 5. 7 gün tuzağı: uygulamayı "In production" yap

Google, **Testing** durumundaki uygulamalara **7 gün geçerli** yenileme anahtarı verir.
Testing'de kalırsan Nerv her hafta "Google bağlantısının süresi dolmuş" der ve yeniden bağlanman gerekir.

Kalıcı çözüm:

1. Menü → **Google Auth Platform** → **Audience** (Hedef kitle).
2. **Publishing status** (Yayın durumu) altında **Publish app** (Uygulamayı yayınla) → **Confirm**.
3. Durum **In production** olur. Uygulama doğrulanmamış kalır, bu kişisel kullanım için sorun değildir:
   - Bağlanırken "Google bu uygulamayı doğrulamadı" uyarısı çıkar.
   - Uygulamayı kendin yaptığın için **Gelişmiş** (Advanced) → **Nerv'e git (güvenli değil)** ile devam edersin.
   - Doğrulanmamış uygulamaya en fazla 100 kişi bağlanabilir; sen tek kişisin.
4. **Yayınladıktan sonra Nerv'de bir kez daha "Google ile yeniden bağlan" de.** Testing'deyken alınmış anahtar yine 7 günde biter.

Yenileme anahtarı ayrıca şu durumlarda geçersiz olur: Google hesabından Nerv'in iznini kaldırırsan, anahtar 6 ay hiç kullanılmazsa (Nerv her sabah baktığı için olmaz), ya da aynı istemciyle çok sayıda yeniden bağlanırsan (en eskiler düşer). Hepsinde çözüm aynı: Ayarlar → **Google ile yeniden bağlan**.

## 6. Nerv'e bağla

1. Nerv'i aç → sağ üstte **Ayarlar**.
2. **Google Drive raporları (salt okunur)** bölümüne gel:
   1. **İstemci kimliği (Client ID)**: 4. adımdaki `....apps.googleusercontent.com` ile biten değer.
   2. **Gizli anahtar (Client secret)**: 4. adımdaki gizli anahtar.
   3. **Klasör adı**: `Nerv-Beyin` (başka bir ad verdiysen onu yaz).
   4. **Kaydet**. Kutular boşalır; bilgiler artık yalnızca Nerv sunucusunda durur, sayfada bir daha gösterilmez.
3. **Google ile bağlan** düğmesine bas. Yeni sekmede Google açılır:
   1. Hesabını seç.
   2. "Google bu uygulamayı doğrulamadı" çıkarsa **Gelişmiş** → **Nerv'e git (güvenli değil)**.
   3. "Nerv, Google Drive dosyalarınızın tümünü görme ve indirme izni istiyor" kutusunu **işaretle** → **Devam**.
   4. "Google Drive bağlandı ✓" sayfası çıkar. Sekmeyi kapat, Nerv'e dön.
4. Ayarlar'da **Şimdi kontrol et**. "N rapor değişmiş" ya da "Değişiklik yok" yazar.
5. Ana ekranda bir panelin köşesindeki seçim kutusundan **Raporlar**'ı seç (ya da "Nerv, sağ panelde raporları göster" de).

"Yenileme anahtarını elle gir" bölümü yalnızca yedek yoldur; normalde gerekmez.

## 7. Kullanım

- **"Nerv, projelerde ne değişti?"** → Son sorduğundan beri değişen raporları söyler: "2 raporda değişiklik var. Mağaza: sipariş sayısı 120'den 180'e çıktı…"
- **"Nerv, Mağaza projesinin son raporunu oku"** → Raporun tarihini ve metnini okur (uzunsa ilk kısmını), tamamını ekranda açar.
- **Raporlar paneli** → Son değişen 8 rapor ve kısa özetleri. **Oku** ile tam metin ve değişiklik özeti açılır.
- Nerv her sabah 07:00'de gündemle birlikte klasöre bakar. Ayrıca sen sorduğunda bakar (2 dakikada bir defadan sık değil).

Maliyet: Her **değişen** rapor için bir kısa Claude özeti yapılır (bir kuruştan az). Değişmeyen dosya tekrar indirilmez ve özetlenmez. Bir taramada en fazla 8 dosya Claude ile özetlenir. Harcama aylık 50 $ sınırına dahildir.

## Sorun giderme

| Nerv'in dediği | Çözüm |
|---|---|
| Google bağlantısının süresi dolmuş | 5. adımı yap (In production), sonra Ayarlar → Google ile yeniden bağlan. |
| Google Drive API etkin değil | 2. adımı yap. |
| "Nerv-Beyin" adında klasör bulamadım | Klasör adını kontrol et; Ayarlar'daki klasör adıyla birebir aynı olmalı. |
| Google istemci kimliği ya da gizli anahtar yanlış | Ayarlar'a ikisini yeniden yaz ve kaydet. Gizli anahtar kaybolduysa 4. adımdaki "Add secret". |
| Google'da "redirect_uri_mismatch" hatası | 4. adımdaki yönlendirme adresini birebir (sonunda `/` olmadan) kontrol et. |
| Google'da "Access blocked / erişim engellendi" | Testing'deysen 3.4'teki test kullanıcısına kendi adresini ekle ya da 5. adımı yap. |
| Drive okuma izni verilmedi | Bağlanırken izin kutusunu işaretlemeyi unuttun; yeniden bağlan. |

Bağlantıyı tamamen kaldırmak için: Ayarlar → **Drive bağlantısını kaldır** (Google'daki izin de geri alınır).
İzni Google tarafından da görebilir/kaldırabilirsin: myaccount.google.com → Güvenlik → Üçüncü taraf uygulamalar.

---

## Yedek yol (tasarım, henüz yapılmadı): bilgisayardaki Drive klasörünü okumak

Google Cloud kurulumunu yapmak istemezsen, bilgisayar yardımcısı (desktop/nerv-pc.mjs) aynı işi yerel klasörden yapabilir.
**Bu yol Adil seçmeden uygulanmayacak.** Tasarım:

- **Önkoşul:** Bilgisayarda "Google Drive for desktop" kurulu ve `Nerv-Beyin` klasörü eşitleniyor (ör. `G:\Drive'ım\Nerv-Beyin`).
- **Sınır:** Google Dokümanlar/E-Tablolar yerel diskte içerik değil, yalnızca `.gdoc`/`.gsheet` kısayolu olarak durur; **bu yolla yalnızca `.md`, `.txt`, `.csv`, `.json` dosyaları okunabilir.** Raporlar Markdown/metin olarak yazılıyorsa sorun yok.
- **Kurulum:** `kur.bat` bir kez klasör yolunu sorar; yol yardımcının ayar dosyasına yazılır. Sunucu bu yolu değiştiremez.
- **Okuma:** Yardımcı 5 dakikada bir yalnızca bu klasörü ve bir alt seviyesini tarar; dosya boyutu ve değişiklik zamanı değişenleri okur (en fazla 2 MB). Her yol `realpath` ile çözülür ve klasörün dışına çıkıyorsa (kısayol, `..`) okunmaz. Yazma, silme, çalıştırma yoktur; dosyalar yalnızca okunur.
- **Gönderme:** Değişen dosyanın metni, mevcut cihaz anahtarıyla yeni bir `/api/pc/files` ucuna gönderilir. Sunucu aynı fark + özet + sesli cevap hattını kullanır (Raporlar paneli ve sesli komutlar aynen çalışır).
- **Eksisi:** Bilgisayar kapalıyken güncellenmez; Docs içeriği okunmaz.
