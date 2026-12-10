# Aşama 2 tasarımı: sayfaları sunucunun görünür masaüstünde göstermek

Bu belge yalnızca tasarımdır, kod yok. Aşama 1 (1.3.0) ekransız tarayıcıdır: görüntü telefona gelir. Aşama 2'nin amacı, Uzak Masaüstü (RDP) ile bağlanınca Nerv'in açtığı pencereyi görmek.

Windows davranışıyla ilgili denenmemiş ya da emin olunmayan noktalar **(doğrulanmalı)** diye işaretlendi. Bunların hiçbiri Bulut sunucusunda denenmedi.

## Bugünkü durum

- Yardımcı "Nerv Kopru" göreviyle, `nerv` kullanıcısıyla, oturum açılmadan çalışıyor. Bu **oturum 0**'dır: masaüstü yoktur, açılan pencereyi kimse göremez.
- Windows 11 (sunucu sürümü değil) aynı anda tek etkileşimli oturuma izin verir **(doğrulanmalı: sunucu Windows 11 Pro/Home mu?)**. RDP ile başka kullanıcı bağlanınca açık olan oturum kesilir (kapanmaz, "bağlantısı kesik" kalır).

## Seçenekler

### A) `nerv` için otomatik oturum açma + o oturumda küçük ajan
- **Kurulum:**
  1. Sysinternals **Autologon** aracıyla `nerv` kullanıcısına otomatik oturum açma kurulur. Araç şifreyi LSA gizli kaydında şifreli tutar.
     Kayıt defterinde düz `DefaultPassword` kullanılmaz.
  2. Yardımcı "oturum açılınca, yalnızca kullanıcı oturumu açıkken" çalışan bir görevle `nerv`in masaüstünde başlar. Bugünkü kısayol yolu da olur.
     Eski oturum-0 görevi kapatılır. Aynı klasörde ikinci yardımcı zaten kendini kapatır.
  3. Yardımcı bu kipte tarayıcıyı **görünür** açar ve aynı CDP komutlarıyla sürer. Görüntü yine telefona gelir.
- **Risk:**
  - Sunucu açılınca `nerv` oturumu kendiliğinden açılır. Sağlayıcının konsoluna (VNC/seri konsol) erişen biri o oturumu görür.
  - `nerv` yönetici değil, yani zarar `nerv`in yetkisiyle sınırlı.
  - Şifre LSA'da durur; yönetici okuyabilir.
- **RDP'de ne görürsün:**
  - RDP'ye **`nerv` olarak** bağlanırsan aynı oturuma yeniden bağlanırsın; Nerv'in açtığı Edge penceresini canlı görürsün.
  - Yönetici olarak bağlanırsan `nerv` oturumu kesilir. Bu durumda pencere çizimi ve CDP ekran görüntüsünün çalışmaya devam edip etmeyeceği **doğrulanmalı**.
- **Bilinmeyen:** Bağlantısı kesik oturumda görünür Chromium'un sayfa çizmeyi yavaşlatması ya da durdurması **(doğrulanmalı)**.
  Gerekirse `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding` bayrakları denenir.

### B) RDP kopunca oturumu konsola aktarmak (`tscon`)
- **Kurulum:** A'ya ek olarak bir görev kurulur. RDP bağlantısı kesilince (olay günlüğü tetikleyicisi) `tscon <oturum> /dest:console` çalıştırır; bu yönetici yetkisi ister.
- **Risk:**
  - Yönetici yetkili bir görev daha olur.
  - Oturum konsolda kilitsiz kalır, yani sağlayıcı konsolunda açık görünür.
- **RDP'de ne görürsün:** A ile aynı. Fark: RDP kapandıktan sonra oturum "etkin" kalır, pencere çizimi sürer.
- **Bilinmeyen:** Bulut sanal makinede konsol oturumu ekransız olabilir; çözünürlük 1024×768'e düşebilir **(doğrulanmalı)**.
  Gerçekten gerekip gerekmediği A denendikten sonra anlaşılır.

### C) Ajan yönetici (Administrator) oturumunda
- **Kurulum:** Yönetici oturumunda başlangıçta çalışan bir ajan kurulur; Nerv komutları o masaüstünde pencere açar.
- **Risk (yüksek):** Telefondan gelen her tarayıcı komutu **yönetici** hesabında çalışır.
  Nerv'e ya da cihaz anahtarına erişen biri, yönetici oturumundaki tarayıcıyı sürer. O tarayıcıda açık hesaplar ve yönetici çerezleri de buna dahil.
  Ayrıca yönetici RDP'den çıkınca oturum kesilir, ajan görünmez olur.
- **RDP'de ne görürsün:** Yönetici olarak bağlanınca pencereyi görürsün.
- **Önerilmez.**

### D) Canlı ekran akışı (masaüstü yok)
- **Kurulum:** Aşama 1'in ekransız tarayıcısı `Page.startScreencast` ile saniyede 1–2 kare üretir.
  Kareler yalnızca telefonda "Tarayıcı" paneli açıkken gönderilir; Nerv'de saklanmaz, yalnızca son kare tutulur.
- **Risk:** Düşük; Aşama 1 ile aynı güvenlik kuralları geçerli.
  Maliyet riski: Cloudflare ücretsiz planında Durable Object istek ve süre sınırları var. Saniyede bir kare yükleme bu sınırı hızlı tüketebilir **(sınırlar doğrulanmalı)**.
  Bunun için seyrek kare (örn. 2–3 sn) ve panel kapanınca durma gerekir.
- **RDP'de ne görürsün:** RDP'de bir şey görmezsin; akış telefonda ya da tarayıcıda Nerv sayfasında görünür.

## Öneri

**A**: `nerv` kullanıcısına Autologon, yardımcı `nerv` oturumunda, tarayıcı görünür.

- RDP'ye `nerv` olarak bağlanınca Nerv'in ne yaptığını aynı pencerede görürsün.
- Yönetici yetkisi ajana verilmez.
- Aşama 1'in kodu (CDP, güvenlik kuralları, görüntü kartı) aynen kullanılır; değişen yalnızca "görünür aç" bayrağı ve görev türü.
- B yalnızca A denendikten sonra, RDP kapanınca pencere donuyorsa eklenir.
- D, telefondan canlı izleme istenirse ayrı bir iş olarak sonra yapılır.

A'ya geçmeden önce sunucuda bakılacaklar:
1. Windows sürümü (Home/Pro/Server) ve aynı anda kaç RDP oturumuna izin verdiği.
2. Bağlantısı kesik oturumda görünür Edge'in ekran görüntüsü verip vermediği.
3. Sağlayıcının konsolunu kimlerin görebildiği.
