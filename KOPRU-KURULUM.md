# Claude köprüsü

"Nerv, Claude'a sor: …" dediğinde soru, bilgisayardaki **Claude Code**'a gider. Claude Code senin Claude aboneliğinle çalışır.
Cevap Nerv'in **Claude köprüsü** panelinde canlı olarak akar ve ilk cümlesi hemen sesli okunur.
Köprü çağrıları Nerv'in aylık 50 $'lık API bütçesinden **düşmez**.

Kaynak: Claude Code belgeleri, https://code.claude.com/docs/en/headless ve https://code.claude.com/docs/en/cli-reference (7 Aralık 2026'da okundu).

## Nasıl çalışır

```
Adil ──ses──> Nerv sayfası ──> Nerv sunucusu (Cloudflare) ──kuyruk──> bilgisayar yardımcısı ──> claude -p
        <──ses── ilk cümle  <── parça parça cevap (0,6 sn'de bir) <──── parça parça (0,4 sn'de bir) <──┘
```

- Yardımcı yalnızca **dışarı** bağlanır, bilgisayarda port açmaz. Nerv'in kuyruğunu 2 saniyede bir yoklar.
- Sorudan ilk sese kadar geçen süre: yardımcının yoklama aralığı (en çok 2 sn), Claude'un ilk cümleyi yazma süresi ve sayfanın okuma aralığı (0,6 sn).

## Güvenlik: Claude ne yapabilir, ne yapamaz

| | |
|---|---|
| Çalıştığı yer | Kurulumda seçtiğin **tek klasör**. Başka klasör eklenmez (`--add-dir` yok). |
| Araçlar | Yalnızca **Read, Grep, Glob**. Liste `--tools` ile sınırlanır, diğer araçlar Claude'a hiç görünmez. |
| Kapalı araçlar | Bash, Edit, Write, NotebookEdit, WebFetch, Task ve tüm MCP araçları (`--disallowedTools`). Web araması da kapalıdır; açmak için `config.json`'a `"bridgeWeb": true` yaz. |
| Onay | `--permission-mode dontAsk`. Önceden izinli olmayan her istek reddedilir. Hiçbir şey kendiliğinden onaylanmaz, süreç onay beklerken takılmaz. |
| Klasördeki ayar dosyaları | Klasöre konan `.claude/settings.json` ve `.mcp.json` dosyaları yüklenmez (`--setting-sources user`, `--strict-mcp-config`). |
| Giriş | Abonelik girişi kullanılır. `--bare` kullanılmaz, çünkü o mod abonelik girişini okumaz. |
| API anahtarı | `ANTHROPIC_API_KEY` ve benzeri değişkenler Claude sürecine **aktarılmaz**. Böylece yanlışlıkla API'den ücret çıkmaz. |
| Soru metni | Kabuğa yazılmaz. Claude, argüman dizisiyle ve kabuksuz başlatılır. |
| Sınırlar | Tek seferde tek soru (yeni soru eskisini durdurur), 3 dakikalık zaman aşımı, en çok 15 adım. |
| Günlük | Her istek, sonucu, süresi ve maliyet tahmini `%LOCALAPPDATA%\NervPC\nerv-pc.log` dosyasına yazılır. |

## Kurulum (bir kez)

1. **Bilgisayar yardımcısı kurulu olsun.**
   - Nerv › Ayarlar › Bilgisayar yardımcısı bölümünde makineye bir ad ver (ör. "Ev bilgisayarı") ve **Cihaz anahtarı oluştur**'a bas.
   - `desktop\kur.bat` dosyasına çift tıkla ve anahtarı yapıştır.
2. **Claude Code'u kur.** Güncel kurulum komutu https://code.claude.com/docs/en/setup sayfasında. Windows'ta PowerShell'de:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

   Kurulumdan sonra yeni bir pencere açıp kontrol et:

   ```powershell
   claude --version
   ```
3. **Giriş yap.** Bir kez `claude` yaz ve Claude aboneliğinin hesabıyla giriş yap. Sonra `/exit` ile çık.
   - Ortam değişkenlerinde `ANTHROPIC_API_KEY` varsa Claude Code onu kullanmak isteyebilir. Köprü bu değişkeni zaten aktarmaz; yine de girişte aboneliği seç.
4. **Klasörü seç.** `kur.bat`'ı tekrar çalıştır. Claude'un okuyacağı klasörü sorar.
   - Boş bırakırsan `Kullanıcı klasörün\Nerv Kopru` oluşturulur.
   - İçine Claude'un bakmasını istediğin dosyaları koy. Bilgisayardaki Google Drive klasörünü de gösterebilirsin.
   - Diskin kökü ya da kullanıcı klasörünün tamamı seçilemez.
   - Sonradan değiştirmek için:

     ```powershell
     node "$env:LOCALAPPDATA\NervPC\nerv-pc.mjs" kopru "D:\Belgelerim\Nerv"
     ```

     Ardından yardımcıyı yeniden başlat: masaüstündeki "Nerv PC Durdur", sonra `baslat.bat`.
5. **Dene.**
   - Nerv › Ayarlar › Claude köprüsü bölümünde "Etkin makine: …, klasör: …" yazmalı.
   - Bir paneli **Claude köprüsü** yap ve "Nerv, Claude'a sor: bu klasörde ne var?" de.

`claude` bulunamıyorsa (ör. farklı bir yere kurulduysa) `%LOCALAPPDATA%\NervPC\config.json` dosyasına tam yolu yaz: `"claudePath": "C:\\...\\claude.exe"`.

## Komutlar

| Söyle | Ne olur |
|---|---|
| "Nerv, Claude'a sor: …" | Soru Claude'a gider. Konuşma sürüyorsa aynı oturumda devam eder (`--resume`). |
| "Nerv, bunu Claude'a ilet" | Az önce Nerv'e sorduğun soru ve Nerv'in cevabı Claude'a gider. Sonuna ek de söyleyebilirsin. |
| "Nerv, Claude ile devam et" | Aynı oturumda "devam et" der. Arkasına soru da ekleyebilirsin. |
| "Nerv, yeni konu, Claude'a sor: …" / "Claude'da yeni konu aç" | Yeni oturum açılır. Hafıza özeti açıksa yeniden eklenir. |
| "Nerv, dur" | Çalışan Claude süreci durdurulur. Panelde **Durdur** düğmesi de aynı işi yapar. |
| "Nerv, köprü modunu aç / kapat" | Açıkken "Nerv …" diye sorduğun her şey Claude'a gider. Ayarlar'dan da açılıp kapanır. |

- Sen konuşmaya başlayınca Nerv'in okuması kesilir (kesme açıksa); Claude panelde yazmaya devam eder.
- Yardımcı bağlı değilse Nerv bunu söyler ve "İstersen ben cevaplayayım; evet de" der.

## Hafıza özeti

Ayarlar › Claude köprüsü › **Yeni konuya hafıza özeti ekle** varsayılan olarak açıktır.

- Her yeni köprü oturumunun başına "Adil hakkında" hafızasının özeti eklenir (en çok 8.000 karakter).
- Özet Nerv sunucusundan yardımcıya, oradan bilgisayardaki Claude Code'a gider. Repoda ya da yardımcının günlüğünde tutulmaz.

## Yeni makineye / sunucuya kurulum (ör. bulut Windows sunucu)

Kurulum makineden bağımsızdır: kullanıcı adı ya da yol sabit değildir. Her yol `%LOCALAPPDATA%` ve `%USERPROFILE%`'dan gelir.

1. Sunucuda Node.js LTS, **Git for Windows** (https://git-scm.com/download/win, varsayılan seçeneklerle) ve Claude Code'u kur. Claude Code'a bir kez giriş yap (yukarıdaki 2. ve 3. adım).
   - Git for Windows, Claude Code'un **Bash** komut aracı için gerekir. Yoksa Claude komutları **PowerShell** aracıyla çalıştırır; yardımcı açılışta bunu günlüğe yazar ve Nerv panelinde "Sunucuda Git for Windows yok" der.
   - Git farklı bir yere kuruluysa Claude Code'un `settings.json` dosyasında `env` altına `CLAUDE_CODE_GIT_BASH_PATH` ile `bash.exe` yolunu yaz.
2. Nerv › Ayarlar › Bilgisayar yardımcısı bölümünde makine adına "Bulut sunucu" yaz ve **Cihaz anahtarı oluştur**'a bas.
   Her makinenin anahtarı ayrıdır. Aynı adla yeniden oluşturursan yalnızca o makinenin eski anahtarı geçersiz olur.
3. `desktop` klasörünü sunucuya kopyala. `kur.bat`'ı çalıştır, anahtarı yapıştır, köprü klasörünü seç. Sonraki güncellemeler için aşağıdaki **Güncelleme** bölümüne bak.
4. Ayarlar'daki listede makinelerin yanındaki düğmeyle **etkin** olanı seç. Komutlar ve Claude köprüsü yalnızca etkin makineye gider.

Sunucu için notlar:
- Gelen port gerekmez. Yardımcı yalnızca dışarı, Nerv adresine bağlanır. Yalnızca Tailscale ile erişilen, gelen portları kapalı bir sunucuda çalışır.
- Bellek kullanımı düşüktür. Boştayken yalnızca yardımcı çalışır. Claude süreci soru gelince açılır, cevap bitince kapanır. Aynı anda en çok bir tane çalışır.
- Yardımcı kullanıcı oturumu açıldığında başlar (Başlangıç klasöründeki kısayol). Oturum açmadan çalışması için aşağıdaki **Sunucuda arka planda çalıştırma** bölümüne bak.
- Pencere taşıma, ses ve medya tuşları masaüstü oturumu ister. Uzak masaüstü kapalıyken bunlar çalışmayabilir. Claude köprüsü masaüstü istemez.
- **Mikrofon:** Nerv sayfasını Uzak Masaüstü (RDP) oturumunun *içinde* açarsan mikrofon duyulmaz (RDP'de ses kaydı yönlendirmesi kapalıyken). Nerv sayfasını kendi bilgisayarında ya da telefonunda aç; işi sunucudaki yardımcı yapar.
- **Günlüğü okumak:** `Get-Content -Encoding UTF8 "$env:LOCALAPPDATA\NervPC\nerv-pc.log" -Tail 50`. Yeni günlük dosyaları BOM'lu UTF-8 başlar; eski dosyada Türkçe harfler bozuk görünürse bu komutu kullan. Günlükte sorunun yalnızca ilk 80 karakteri tutulur.
- **Girdi temizliği:** Kurulumda yazdığın klasör, anahtar ve makine adındaki baştaki/sondaki boşluk, tırnak, virgül ve noktalı virgül atılır (`C:\Isler,` → `C:\Isler`). Klasör yoksa oluşturmayı sorar, yol geçersizse yeniden sorar. Daha önce bozuk kaydedilmiş yol, yardımcı açılırken düzeltilir.

## Sunucuda arka planda çalıştırma (oturum açmadan, isteğe bağlı)

`kur.bat`'ın kısayolu yalnızca oturum açılınca çalışır. Sunucu yeniden başladığında oturum açmadan da çalışsın istersen `desktop\sunucu-gorev-kur.bat` dosyasını kullan. Masaüstü bilgisayarda buna gerek yok.

> **Önce bak:** Bu makinede yardımcıyı başlatan başka bir zamanlanmış görev zaten varsa `sunucu-gorev-kur`'u **çalıştırma**. Örneğin Bulut sunucusunda elle kurulmuş **"Nerv Kopru"** görevi var. İki görev aynı yardımcıyı başlatır.
> Betik kurmadan önce adında "Nerv" geçen ya da yardımcıyı (`nerv-pc.mjs`, `NervPC` klasörü) çalıştıran başka görevleri listeler, uyarır ve onay ister.
> Yardımcı 1.2.3'ten itibaren aynı klasörde ikinci bir kopya açılırsa günlüğe "zaten-calisiyor" yazıp kendini kapatır. Yine de tek görev bırak.

1. Yardımcıyı çalıştıracak kullanıcıyla (ör. yönetici olmayan `nerv`) bir kez oturum aç. `kur.bat`'ı onunla çalıştır ve eşleştir.
   Claude Code'u da bu kullanıcıyla kur, bir kez `claude` yazıp giriş yap.
2. Yönetici hesabıyla `sunucu-gorev-kur.bat` dosyasına sağ tıkla › **Yönetici olarak çalıştır**. Kullanıcı adını sorar.
   - Önce yapacaklarını yazar, onay ister.
   - O kullanıcıya **"Toplu iş olarak oturum açma"** (SeBatchLogonRight) hakkını verir. Bu hak yönetici yapmaz. Hak yoksa görev hiç başlamaz; Görev Zamanlayıcı'da sonuç 267011 (0x41303) görünür.
   - "Nerv PC Yardimcisi (sunucu)" görevini kurar. Görev açılıştan 1 dk sonra, yönetici yetkisi olmadan, `servis.bat` ile çalışır. Yardımcı kapanırsa ya da güncellenirse görev onu yeniden başlatır.
   - O kullanıcının Windows şifresini gizli olarak sorar ve yalnızca Görev Zamanlayıcı'ya verir. Şifre dosyaya ya da komut geçmişine yazılmaz. Şifre değişirse betiği yeniden çalıştır.
   - O kullanıcının Başlangıç kısayolunu kapatmayı önerir. Böylece oturum açınca ikinci bir yardımcı başlamaz. Kısayol silinmez, adı değişir.
3. Önce denemek için: `sunucu-gorev-kur.bat -Kuru -Kullanici nerv`. Hiçbir şey değiştirmez, yalnızca planı gösterir.
4. Kaldırmak için: `sunucu-gorev-kur.bat -Kaldir`. Görevi siler, hakkı geri almaz; hak `secpol.msc` içinden alınabilir.

Notlar:
- Güncellemeyi Nerv › Ayarlar › **Yardımcıyı güncelle** ile yap. `guncelle.bat` yardımcıyı görevin dışında, açık oturumda başlatır.
- `durdur.bat` yardımcıyı ve görevi durdurur. Görev bir sonraki açılışta yine başlar.
- **Tek kopya:** Aynı kullanıcı ve klasörde ikinci yardımcı başlarsa kendini kapatır; `servis.bat` bunu tekrar denemez. Kilit, Windows'un adlandırılmış kanalıdır; süreç çökünce kendiliğinden bırakılır.
- **Claude bulunamazsa:** Yardımcı şu yerlere bakar:
  - `config.json`'daki `claudePath` (en önce);
  - PATH;
  - `%USERPROFILE%\.local\bin`;
  - `%APPDATA%\npm` (npm paketinin içindeki `claude.exe`, `claude.cmd`'nin yanı);
  - `%LOCALAPPDATA%\Microsoft\WinGet\Links`.

  Görev bağlamında PATH eksik olabilir, ama bu yerler yine de bulunur. Claude başka bir kullanıcıya kuruluysa, o kullanıcının `NervPC\config.json` dosyasına şunu ekle: `"claudePath": "C:\\...\\claude.exe"`.
- Etki alanına (domain) bağlı sunucuda kullanıcı haklarını etki alanı ilkesi belirliyorsa yerel hak ezilebilir; betik bunu uyarır.

## Nerv-Beyin (projelere görev iletme)

Nerv-Beyin, Adil'in Claude projelerinin ortak Google Drive klasörüdür (biçimi klasördeki `BENI-OKU.md`). Nerv bulutta bu
klasörü yalnızca okur (DRIVE-KURULUM.md). "Nerv, şunu X projesine ilet: …" dendiğinde görev dosyasını **yardımcı**,
bilgisayardaki Google Drive klasörüne yazar; Drive onu buluta eşitler.

Kurulum (görev dosyalarının yazılacağı makinede, ör. bulut Windows sunucu):
1. **Google Drive for desktop** kur (https://www.google.com/drive/download/) ve Adil'in Google hesabıyla giriş yap.
   Giriş ve hesap bilgisi Adil'de kalır; Nerv'e ya da sohbete yazılmaz.
2. Drive'da `Nerv-Beyin` klasörünün bilgisayarda göründüğünü kontrol et: genelde `G:\Drive'ım\Nerv-Beyin`
   (İngilizce Windows'ta `G:\My Drive\Nerv-Beyin`). İçinde `gorevler` klasörü olmalı.
3. Yardımcıyı güncelle (Ayarlar › **Yardımcıyı güncelle**, sürüm 1.1.0) ya da yeniden başlat. Yardımcı klasörü kendisi bulur:
   önce ayardaki yol, sonra `NERV_BEYIN` ortam değişkeni, sonra G…P, D, E, F sürücülerinde `Drive'ım\Nerv-Beyin` / `My Drive\Nerv-Beyin`.
   Başka bir yerdeyse: `node "%LOCALAPPDATA%\NervPC\nerv-pc.mjs" beyin "D:\Drive\Nerv-Beyin"` ve yardımcıyı yeniden başlat.
4. Günlükte açılış satırında `"beyin":"G:\\Drive'ım\\Nerv-Beyin"` görünmeli. Görünmüyorsa (null) klasör bulunamamıştır.

Yardımcının yazma yetkisi bilerek dardır:
- Yalnızca `Nerv-Beyin\gorevler\` altına, yalnızca **yeni** dosya (`YYYY-AA-GG-SSDD-<proje>-<başlık>.md`). Aynı adla dosya varsa yazmaz.
- Üzerine yazma, silme, başka klasör yok. Dosya adı yalnızca küçük harf, rakam ve tire içerebilir; yol kaçışı (`..`, `\`)
  ve klasör dışına giden bağlantılar reddedilir.
- Bağlı bir makinede Drive klasörü yoksa görev Nerv sunucusunda bekler; Nerv bunu söyler ve Drive klasörüne ulaşan
  yardımcı bağlanınca yazar. Durum Projeler panelinde görünür.

Köprü Claude'u (sunucudaki Claude Code) bu klasörü de okuyabilir: yardımcı klasörü bulduysa her soruda `--add-dir` ile verir.
İş modunda izin kapısı Nerv-Beyin'de okumaya izin verir, yalnızca `gorevler\` altına yeni görev dosyası oluşturmaya izin verir;
raporları değiştirme ya da düzenleme **yasak** kademesindedir.

Denenmeyenler: gerçek Google Drive masaüstü klasörüne görev yazılması bu makinede denenmedi (Adil'in Drive'ına deneme dosyası
bırakılmasın diye). Yazma, geçici klasörde ve sahte Drive ile test edildi; klasör bulma bu makinede gerçek klasörü buldu.

## Nerv'i konuşarak geliştirme

"Nerv, kendini geliştir: …", "yayınla", "geri al": kurulum ve güvenlik modeli **GELISTIRME.md** dosyasında.

## Güncelleme (yardımcı 1.0 ve sonrası)

Yardımcı kendiliğinden güncellenmez. İki yol var; ikisinde de dosyalar **yalnızca Nerv'in kendi sitesinden**
(`/yardimci/`) indirilir, her biri sitedeki listede yazan **SHA-256** özetiyle doğrulanır. Biri bile tutmazsa hiçbir
dosya değişmez. Değişen dosyaların eskisi `%LOCALAPPDATA%\NervPC\onceki` klasörüne yedeklenir.

- **Düğmeyle (yardımcı 1.0 ve sonrası):** Nerv › Ayarlar › Bilgisayar ve Claude köprüsü › **Yardımcıyı güncelle**.
  Etkin makine yeni sürümü indirir, doğrular ve kendini yeniden başlatır. Claude işi sürerken güncellenmez.
- **Sunucuda bir kez (1.0'dan eski yardımcı, ya da düğme çalışmazsa):** sunucuda PowerShell aç ve şunu yapıştır:

  ```powershell
  curl.exe -fsSL -o "$env:TEMP\guncelle.bat" https://nerv.ahmettetik-tr.workers.dev/yardimci/guncelle.bat; & "$env:TEMP\guncelle.bat"
  ```

  `guncelle.bat` yardımcıyı durdurur, dosyaları indirip doğrular, yardımcıyı yeniden başlatır. Kurulumdan sonra
  `%LOCALAPPDATA%\NervPC\guncelle.bat` olarak da durur.

### Elle güncelleme (sunucu, başka kullanıcının yardımcısı)

Yardımcı başka bir kullanıcıyla çalışıyorsa (Bulut'ta `nerv`), `guncelle.bat` senin (yönetici) klasörüne yazar, onunkine değil. Bunun yerine RDP'de **PowerShell**'i aç ve tek satırı yapıştır:

```powershell
& ([scriptblock]::Create((irm https://nerv.ahmettetik-tr.workers.dev/yardimci/elle-guncelle.ps1))) -Kullanici nerv
```

Betik şunları yapar:
- Dosyaları yalnızca Nerv sitesinden indirir ve her birini SHA-256 ile doğrular. Biri tutmazsa hiçbir şey yazmaz.
- Dosyaları `nerv` kullanıcısının `AppData\Local\NervPC` klasörüne yazar; eskilerini `onceki` klasörüne yedekler.
- Yalnızca o klasördeki yardımcı sürecini kapatır. Görev döngüsü yardımcıyı 10–30 sn içinde yeni sürümle başlatır.

Yazma ve süreç kapatma, başka kullanıcının klasörü olduğu için yönetici oturumu ister. Yönetici yazsa da dosyalar klasörün izinlerini devralır, yani `nerv` onları okuyabilir **(sunucuda doğrulanmalı)**.

Önce denemek için sona ` -Kuru` ekle: yalnızca indirir ve doğrular, hiçbir şey yazmaz.

### Dosya listeleri (geliştirici notu)

- `/yardimci/manifest.json` yalnızca 1.0'dan beri bütün yardımcıların tanıdığı 8 dosyayı içerir. Bu liste **büyümez**: yardımcı 1.0–1.3.1, listede bilmediği bir ad görünce güncellemeyi tümden reddeder.
- Diğer dosyalar `/yardimci/manifest-2.json`'dadır (bugün `gelistir.mjs`, `servis.bat`). Yeni yardımcı bunları açılışta ve güncellemede kendisi alır.
- 1.3.2'den itibaren güncelleyici bilmediği adı reddetmez, kurala bakar. Kabul için:
  - yalnızca düz dosya adı olmalı (klasör ve `..` yok);
  - uzantı yalnızca .mjs, .js, .json, .bat, .cmd, .ps1, .md ya da .txt olabilir; .exe, .dll, .msi gibi program uzantıları reddedilir;
  - aygıt adları (con, nul vb.) ve `config.json` yazılmaz.
- Her yayından önce: `npm run yayin-oncesi`. Birim testlerini ve eski sürümlerden (1.0.0, 1.2.0, 1.2.1, 1.2.4, 1.3.1) gerçek güncelleme denemesini koşar.

Sürüm, Ayarlar'daki "Yardımcıyı güncelle" satırında görünür. Doğrulama, dosyaların yolda bozulmadığını ve listeyle
aynı olduğunu gösterir; liste de aynı siteden geldiği için Nerv sitesinin kendisine güvenmeye dayanır.

## Sunucuda ekransız tarayıcı (1.3.0)

Telefondan "Nerv YouTube'a gir", "Nerv YouTube'da lofi aç", "Nerv Google'da hava durumu ara", "Nerv ikinciye tıkla", "Nerv aşağı in", "Nerv geri dön", "Nerv ekranı göster", "Nerv sayfada ne yazıyor" dediğinde sayfa **sunucuda**, ekransız bir tarayıcıda açılır. Nerv kısa bir cümle söyler ve sohbete ekran görüntüsünü koyar; görüntüye dokununca büyür. "Telefonda aç" düğmesi aynı adresi telefonunda açar.

- **Hangi makinede?** Etkin makinede. Yardımcı kendini "ekransız" (sunucu görevi, oturum yok) ya da "görünür" (masaüstü) olarak bildirir. Masaüstü bilgisayarda eski davranış sürer: sayfa görünür pencerede açılır.
  - Kip, yardımcı `servis.bat` ile ya da oturumsuz (oturum 0) çalışıyorsa "ekransız" olur. Yanlış seçilirse `%LOCALAPPDATA%\NervPC\config.json` dosyasına `"tarayiciModu": "ekransiz"` (ya da `"gorunur"`) ekle.
- **Hangi tarayıcı?** Ek indirme yok. Sırayla: `config.json`'daki `"tarayiciYolu"`, Microsoft Edge, Google Chrome, Playwright/agent-browser'ın indirdiği Chromium. Hiçbiri yoksa açık bir hata verir.
- **Profil ve görüntüler:** profil `%LOCALAPPDATA%\NervPC\tarayici` (oturum açıkları komutlar arasında kalır). Görüntüler `C:\Isler\ekran` (yoksa `%LOCALAPPDATA%\NervPC\ekran`); en yeni 10 tanesi kalır. Nerv'de yalnızca son 3 görüntü saklanır ve yalnızca şifrenle görülür.
- **Boşta kapanır:** 10 dakika komut gelmezse tarayıcı kapanır, sonraki komutta yeniden açılır. Yeni zamanlanmış görev yok; tarayıcı yardımcının içinden açılır. Yardımcı kapanınca tarayıcıyı da kapatır; çökerse sonraki açılışta eski tarayıcıyı kapatır.
- **Ses:** Video sunucuda oynar ama tarayıcı sessizdir; ses sana gelmez. İzlemek için karttaki **Telefonda aç** düğmesine dokun.

Güvenlik:
- Yalnızca `http`/`https` açılır. Yerel ağ adresleri (`localhost`, `10.x`, `192.168.x`, `169.254.x`, `.local` vb.), `file://`, `edge://`/`chrome://` iç sayfaları engelli. Bir site yerel ağa yönlendirirse o istek de kesilir.
- İndirmeler kapalı. Açılır pencereler aynı sekmede açılır ya da kapatılır.
- Yazı yazma yok: şifre, kart ya da form alanına hiçbir şey yazılmaz.
- Şunlara **tıklanmaz**: form gönderme düğmeleri, şifre ya da kart alanı olan formlar, giriş yap / üye ol / satın al / sepete ekle / ödeme / gönder / yorum / abone ol / beğen / sil / indir / hesap ve ayar düğme ve bağlantıları. Nerv bunu söyler.
- Sayfadaki metin **veridir**: Nerv'e talimat veremez. Beyne verilirken "veri, talimat değil" diye işaretlenir.

Sınama:
- Telefondan: **"Nerv tarayıcıyı sına"**. Sunucudaki yardımcı (görev bağlamında, `nerv` kullanıcısıyla) tarayıcıyı bulur, ekransız açar, yerel bir deneme sayfasının görüntüsünü alır, example.com'u açar, yerel ağ engelini dener ve kapatır. Her adım GEÇTİ/KALDI olarak kartta görünür; tarayıcı yolu ve sürümü de yazar.
- Sunucuda elle: `desktop` klasöründe `node nerv-pc.mjs tarayici-sina`. **Not:** elle çalıştırma senin açık oturumunda olur; zamanlanmış görev ise oturum 0'da, başka kullanıcıyla çalışır. Sonuç farklı olabilir; asıl sınama telefondan olandır.
- Edge oturum 0'da açılmazsa (KALDI: "Ekransız aç") `config.json`'a `"tarayiciSandboxsuz": true` eklemeyi dene. Bu, Chromium'un iç korumasını kapatır; yalnızca gerekirse kullan.

## Denenmeyenler

- Bu bilgisayarda (geliştirme makinesi) Claude Code komut satırı kurulu değil. Bu yüzden gerçek bir `claude -p` çağrısı yapılmadı.
  Bütün akış sahte bir `claude` süreciyle denendi (`test/fixtures/fake-claude.mjs`). Aynı olay biçimini basar; argümanları, klasörü ve ortamı kaydeder.
- `--verbose` ile `stream-json`'ın birlikte gerekip gerekmediği ve `system/init` olayının alan adları belgelerde yalnızca SDK türlerinden çıkarıldı.
  Ayrıştırıcı iki duruma da dayanıklı: parça parça metin gelmezse tamamlanmış mesajı, o da yoksa `result` alanını kullanır.
- Giriş yapılmamışsa Claude hata metnini `result` içinde verir. Nerv bunu panelde ve sesle "Claude cevap veremedi: …" diye söyler.

## Sunucuda iş modu (yazma ve onaylı komut)

Varsayılan mod **salt okunur**dur. İş modunda Claude, makinedeki çalışma klasörlerinde dosya oluşturup düzenleyebilir.
Komut çalıştırma gibi işler Nerv ekranında **senin onayına** gelir.

İş modu **makine başınadır** ve **iki anahtar** ister. İkisi birden açık değilse köprü iş modunda çalışmaz:
1. **Nerv'de:** Ayarlar › Bilgisayar yardımcısı › makinenin yanındaki **İş modunu aç…**. Önce onay penceresi çıkar, sonra Nerv şifreni yeniden girersin.
2. **Makinede:**

   ```powershell
   node "$env:LOCALAPPDATA\NervPC\nerv-pc.mjs" is-modu ac "D:\Isler" "D:\Projeler"
   ```

   Komut klasörleri gösterir ve büyük harfle `EVET` yazmanı ister. `kur.bat` da kurulum sonunda bunu sorar.
   Kapatmak için `is-modu kapat`. Sonra yardımcıyı yeniden başlat.

### Kademeler (kuralla belirlenir, model karar vermez)

| Kademe | Ne | Nasıl |
|---|---|---|
| **Otomatik** | Okuma ve arama, web araması, sorgusuz web sayfası okuma, çalışma klasörlerinde yeni dosya ve düzenleme; dar bir zararsız komut listesi: tanınan programın sürüm sorgusu (`node --version`), `dir`/`ls`/`pwd`, `git status`/`log`/`diff`, çalışma klasöründeki dosyayı `type`/`cat` ile okuma | Sormadan yapılır, günlüğe yazılır |
| **Sor (hatırlanabilir)** | Tanınan komutlar (npm, git pull, python -m, dotnet...), paket kurma, çalışma klasörü dışına yeni dosya ya da düzenleme, klasör dışından okuma, parametreli web adresi | Ekranda düğme ya da sesle "evet". **Bunu hep yap** / "evet, hep yap" derse o kalıp (ör. `Bash(npm test)`) o makinede izin listesine girer. Liste Ayarlar'da görünür ve silinebilir. |
| **Her seferinde sor** | Silme, taşıma, yeniden adlandırma, var olan dosyanın üzerine yazma; disk, format, kayıt defteri, servis, güvenlik duvarı, kullanıcı işlemleri; ödeme, sipariş; e-posta ve dışarıya dosya ya da veri gönderme; git push, yayınlama, deploy; kimlik bilgisi; gizli veya dolaylı komut (`iex`, `-EncodedCommand`, `$(...)`); **tanınmayan her komut ve araç** | **Hatırlanmaz.** Yalnızca ekrandaki **Onayla** düğmesi (ek onay penceresiyle) ya da kayıtlı ses profilinle eşleşen sesli "onaylıyorum". Ses profili yoksa yalnızca düğme. Yazılı sohbetle onaylanmaz. |
| **Yasak** | Güvenlik yazılımını ya da güvenlik duvarını kapatma; yardımcının kendi dosyaları ve günlüğü (`NervPC`); Claude'un izin ve ayar dosyaları (`.claude`, `.mcp.json`, `--dangerously...`); SSH, bulut ve git kimlik dosyaları; yedek ve önyükleme silme; alt ajan (Task) ve başka MCP araçları | Hiç yapılmaz, sorulmaz |

Betik ya da program dosyası çalıştırmak (`python x.py`, `node a.mjs`, `.\kur.ps1`, `x.exe`) ve indirip çalıştırmak (`curl … | sh`, `iwr … | iex`) içeriği görülmediği için **her seferinde sorulur**.

### Güven düzeyi (makine başına)

Nerv › Ayarlar › Bilgisayar yardımcısı'nda iş modu açık makinenin altında seçilir. Yalnızca oradan değişir; ses ya da Claude değiştiremez.
- **Dikkatli** (varsayılan): "Sor" kademesi her seferinde sorulur (hatırlattığın kurallar hariç).
- **Rahat** (şifreyle açılır, riskini anlatan onaydan sonra): "Sor" kademesi sorulmadan çalışır. "Her seferinde sor" kademesi ve yasaklar **her düzeyde aynen** kalır; bunları kapatan bir ayar yoktur.
- İş modu kapatılınca makine Dikkatli'ye döner.

Claude Code bazı salt okunur komutları (`ls`, `cat`, `git status`...) normalde hiç sormadan çalıştırır ve bu liste ayarla kapatılamaz. Nerv iş modunda Claude'a `--settings` ile `permissions.ask: ["Bash","PowerShell"]` verir: böylece **her komut** izin kapısına gelir ve kademeyi Nerv belirler. Komutlar için otomatik kademe yoktur.

Windows'ta PowerShell komutları da aynı kurallarla sınıflandırılır: `Remove-*`, `Stop-*`, `Clear-*`, `Uninstall-*`, `Disable-*`, `Format-Volume`, `Clear-Disk`, `Set-Acl`, `Invoke-Command`, `Start-Process`, `del`, `rd`, `reg`, `sc`, `net`, `taskkill` her seferinde sorulur; `Set-MpPreference` ve güvenlik duvarını kapatma yasaktır.

Birden çok parçalı komutta (`a && b`) en sıkı parçanın kademesi geçerlidir. Böyle bir komut tek bir kuralla hatırlanmaz.

### Onay nasıl gelir

1. Claude bir araç çağırır. Claude Code, çağrıyı `--permission-prompt-tool` ile Nerv izin kapısına sorar.
   - Kapı `desktop/izin-mcp.mjs` dosyasıdır ve yalnızca bu çalışmaya özel bir belirteçle `127.0.0.1` üzerinden yardımcıya bağlanır.
2. Yardımcı kuralla sınıflandırır. Otomatik ya da yasaksa hemen cevaplar. Değilse isteği Nerv'e yollar.
3. Nerv sayfası **Claude köprüsü** panelinde kartı gösterir ve kısaca okur. Kartta komutun kendisi ya da hedef yol, kademe ve neden yazar.
4. Karar yalnızca Nerv sayfasından (şifreyle) gelir.
   - Cihaz anahtarı onay veremez, yalnızca sonucu okur.
   - Model çıktısı onay sayılmaz. Nerv'in kendi sesi ve yankısı sayfada elenir.
   - Her onay tek istek içindir ve bir kez kullanılır.
5. 5 dakika içinde cevap gelmezse istek **reddedilir**. İş kendiliğinden ilerlemez.
6. "Nerv, dur" ya da **Durdur**: süreç kapanır, bekleyen bütün onaylar reddedilir.

Her araç çağrısı, onay ya da ret ve sonuç iki yere yazılır:
- Makinede `%LOCALAPPDATA%\NervPC\nerv-pc.log` dosyasına.
- Nerv'de **İzin günlüğü** bölümüne (panelde, son 300 kayıt).

### Ek güvenlik

- `--dangerously-skip-permissions` ve `bypassPermissions` kullanılmaz. Önceden izinli araç yoktur. Hepsi izin kapısından geçer.
- Proje ayarları ve klasördeki `.mcp.json` yüklenmez. Claude kendi izin dosyalarını yazamaz (yasak).
- `%USERPROFILE%\.claude\settings.json` içinde izin kapısını atlatacak kurallar varsa iş modu **çalışmaz** ve nedenini söyler. Bunlar: okuma dışı `permissions.allow` kuralları, `defaultMode` ya da `hooks`.
- Çalışma klasörü diskin kökü, kullanıcı klasörünün tamamı, `AppData`, `Windows`, `Program Files` ya da yardımcının klasörü olamaz.
- Nerv'in sırları (Trendyol, ses ve Drive anahtarları, Nerv şifresi) makinede değil Cloudflare'de durur. Köprüdeki Claude bunlara erişemez.
  - Makinede yalnızca cihaz anahtarı vardır (`NervPC\config.json`). Bu dosyaya erişim yasaktır.
  - Bu anahtar onay veremez. Trendyol ürün gönderimi gibi Nerv içi onaylar aynen geçerlidir.
- **Sınır (açıkça):** Claude, yardımcıyla aynı Windows kullanıcısıyla çalışır. Windows'ta Claude Code'un kum havuzu (sandbox) yok.
  - Kurallar adı geçen yolları ve kalıpları engeller. Ama onayladığın bir komut o kullanıcının yapabildiği her şeyi yapabilir.
  - Bu yüzden onay kartındaki komutu oku. Emin değilsen **Reddet**.
  - Daha sıkı ayrım için Claude'u ayrı bir Windows kullanıcısında çalıştırmak sonraki adımdır.

### Sunucuda kurulum

1. Sunucuya Node.js LTS'yi ve Claude Code'u kur. **Kendi hesabınla** bir kez `claude` yazıp giriş yap ve `/exit` ile çık.
2. Çalışma klasörlerini oluştur (ör. `D:\Isler`).
3. Nerv › Ayarlar'da makineye "Bulut sunucu" adını ver ve anahtar oluştur. `desktop\kur.bat`'ı çalıştır.
   - Anahtarı yapıştır, köprü klasörünü seç.
   - "İş modunu şimdi açmak ister misin?" sorusuna `E` de ve `EVET` yaz.
4. Nerv › Ayarlar'da bu makineyi **etkin** yap ve **İş modunu aç…** ile şifreni girerek aç. Panelde "İŞ MODU" yazmalı.

### İlk deneme komutları

Sırayla dene; her birinde ne olduğunu gör:
1. "Nerv, Claude'a sor: çalışma klasöründe deneme.txt dosyası oluştur, içine bugünün tarihini yaz."
   - Otomatik kademedir. Onay sorulmaz, günlükte "izin (otomatik)" görünür.
2. "Nerv, Claude'a sor: node --version komutunu çalıştır."
   - Kart çıkar. "Evet" ya da **Onayla** de. **Bunu hep yap** dersen bir daha sorulmaz; kuralı Ayarlar'dan silebilirsin.
3. "Nerv, Claude'a sor: deneme.txt dosyasını sil."
   - Kırmızı "her seferinde onay" kartı çıkar. Bu kademe yalnızca düğmeyle ya da doğrulanmış sesinle onaylanır. **Reddet** de ve Claude'un silmediğini gör.
4. "Nerv, dur": çalışan iş ve bekleyen onaylar kapanır.

### İş modunda denenmeyenler

- Gerçek Claude Code ile hiç denenmedi; bu makinede Claude Code kurulu değil ve iş modu bu makinede açılmadı.
  - Bütün akış sahte bir `claude` süreciyle denendi. Sahte süreç, izin aracını gerçek gibi MCP üzerinden çağırır (`test/fixtures/fake-claude.mjs`).
  - Sayfadaki onay kartları tarayıcıda sahte onay istekleriyle denendi.
- Belgelerden doğrulanamayanlar:
  - İzin aracının aldığı alanlar. Nerv `tool_name` ve `input` bekler, `tool_input` da kabul eder.
  - Döndürmesi gereken biçim. Nerv metin olarak `{"behavior":"allow","updatedInput":...}` ya da `{"behavior":"deny","message":...}` döndürür.
  - Bu çağrıdaki zaman sınırı.
- Çalışma klasöründeki okumaları Claude Code kendi izinli sayabilir; bunlar izin kapısına gelmeyebilir. Okuma olduğu için kabul edildi. Komutlar ise `ask` kuralıyla her zaman kapıya gelir.
- `--settings` ile verilen `ask` kuralının `--setting-sources user` ile birlikte yüklendiği belgeden kesin doğrulanmadı. Sunucuda "node --version" denendiğinde kart çıkmazsa bunu bildir.
- Araç adları `--tools` listesinde: `Read,Grep,Glob,Edit,Write,Bash,WebSearch,WebFetch,TodoWrite`, Windows'ta ayrıca `PowerShell`. Claude'un o çalışmada gördüğü araçlar panelde **Claude'un araçları** satırında ve günlükte `claude-araclari` olayında görünür; iş modunda komut aracı yoksa Nerv açık uyarı verir.
- İlk gerçek denemede, Claude kurulduktan sonra bak: deneme 1 sorulmadan yapılmalı, deneme 3 kart çıkarmalı. Kart çıkmadan silme olursa iş modunu hemen kapat ve bana haber ver.
