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

1. Sunucuda Node.js LTS ve Claude Code'u kur. Claude Code'a bir kez giriş yap (yukarıdaki 2. ve 3. adım).
2. Nerv › Ayarlar › Bilgisayar yardımcısı bölümünde makine adına "Bulut sunucu" yaz ve **Cihaz anahtarı oluştur**'a bas.
   Her makinenin anahtarı ayrıdır. Aynı adla yeniden oluşturursan yalnızca o makinenin eski anahtarı geçersiz olur.
3. `desktop` klasörünü sunucuya kopyala. `kur.bat`'ı çalıştır, anahtarı yapıştır, köprü klasörünü seç.
4. Ayarlar'daki listede makinelerin yanındaki düğmeyle **etkin** olanı seç. Komutlar ve Claude köprüsü yalnızca etkin makineye gider.

Sunucu için notlar:
- Gelen port gerekmez. Yardımcı yalnızca dışarı, Nerv adresine bağlanır. Yalnızca Tailscale ile erişilen, gelen portları kapalı bir sunucuda çalışır.
- Bellek kullanımı düşüktür. Boştayken yalnızca yardımcı çalışır. Claude süreci soru gelince açılır, cevap bitince kapanır. Aynı anda en çok bir tane çalışır.
- Yardımcı kullanıcı oturumu açıldığında başlar (Başlangıç klasöründeki kısayol). Sunucu yeniden başlayınca oturum açılmazsa yardımcı da çalışmaz; otomatik oturum açma ya da zamanlanmış görev sonraki adımdır.
- Pencere taşıma, ses ve medya tuşları masaüstü oturumu ister. Uzak masaüstü kapalıyken bunlar çalışmayabilir. Claude köprüsü masaüstü istemez.

## Denenmeyenler

- Bu bilgisayarda (geliştirme makinesi) Claude Code komut satırı kurulu değil. Bu yüzden gerçek bir `claude -p` çağrısı yapılmadı.
  Bütün akış sahte bir `claude` süreciyle denendi (`test/fixtures/fake-claude.mjs`). Aynı olay biçimini basar; argümanları, klasörü ve ortamı kaydeder.
- `--verbose` ile `stream-json`'ın birlikte gerekip gerekmediği ve `system/init` olayının alan adları belgelerde yalnızca SDK türlerinden çıkarıldı.
  Ayrıştırıcı iki duruma da dayanıklı: parça parça metin gelmezse tamamlanmış mesajı, o da yoksa `result` alanını kullanır.
- Giriş yapılmamışsa Claude hata metnini `result` içinde verir. Nerv bunu panelde ve sesle "Claude cevap veremedi: …" diye söyler.
