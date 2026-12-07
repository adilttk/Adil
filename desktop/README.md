# Nerv bilgisayar yardımcısı (ilk sürüm)

Windows'ta çalışan küçük Node programı. Nerv'e dışarı doğru bağlanır (port açmaz),
Nerv'in kuyruğa bıraktığı komutları 2 saniyede bir çeker ve yalnızca izin listesindekileri yapar.

Yapabildikleri: program açma (izin listesi `APPS` + config.json `apps`), klasör/dosya açma
(program ve betik dosyaları hariç), siteyi bilgisayarın tarayıcısında açma, öndeki pencereyi
ekrana/yarıya taşıma, ses aç/kıs/sessiz, medya tuşları, ekranı kilitleme.

Bu sürümde kapalı: dosya silme/taşıma, komut çalıştırma, yazı yazma, ödeme ve şifre işleri.

Claude köprüsü (`kopru.mjs`, isteğe bağlı): "Nerv, Claude'a sor" denince soruyu bu bilgisayardaki Claude Code'a
(`claude -p`) salt okunur ve yalnızca seçilen tek klasörde sorar, cevabı parça parça Nerv'e yollar. Ayrıntı: ../KOPRU-KURULUM.md.

Birden çok makine (ev bilgisayarı, bulut sunucu) eşleşebilir; her birinin anahtarı ayrıdır, komutlar Ayarlar'da "etkin" seçilene gider.

Kurulum: Node.js LTS kurulu olmalı. Nerv > Ayarlar > Bilgisayar yardımcısı > "Cihaz anahtarı oluştur",
sonra `kur.bat` dosyasına çift tıkla ve anahtarı yapıştır. Nerv şifresi bilgisayarda saklanmaz;
sunucuda da anahtarın yalnızca özeti tutulur.

Durdurma: masaüstündeki "Nerv PC Durdur", pencerede Ctrl+C ya da Nerv Ayarlar'dan "bağlantıyı kaldır".
Günlük: `%LOCALAPPDATA%\NervPC\nerv-pc.log` (her komut ve sonucu).
Deneme: `node nerv-pc.mjs --kuru` hiçbir şey yapmadan ne yapacağını yazar.

Bulut Windows sunucuya taşımak için aynı klasörü oraya kopyalayıp `kur.bat` çalıştırmak yeter.

İş modu (`izin.mjs`, `izin-mcp.mjs`, isteğe bağlı, makine başına): Claude çalışma klasörlerinde yazabilir; komut, silme, gönderme gibi işler kurala göre Nerv ekranında Adil'in onayına gider. Hem Nerv Ayarlar'da hem makinede (`node nerv-pc.mjs is-modu ac <klasör>`) açılmadıkça çalışmaz. Ayrıntı: ../KOPRU-KURULUM.md "Sunucuda iş modu".
