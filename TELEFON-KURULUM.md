# Telefona kurulum ve bildirimler

## iPhone (iOS 16.4 ve sonrası)

1. **Safari** ile `https://nerv.ahmettetik-tr.workers.dev/kur` adresini aç.
   - Bilgisayarda bu sayfayı açarsan çıkan QR kodu telefonun kamerasıyla okutabilirsin.
   - Telefonda Chrome gibi başka bir tarayıcı açıksa sayfa seni Safari'ye yönlendirir.
2. **Paylaş** simgesine dokun: alttaki kare ve yukarı ok. Göremezsen ··· menüsüne bak.
3. **Ana Ekrana Ekle**'yi seç, sonra **Ekle**'ye dokun.
4. Nerv'i ana ekrandaki simgeden aç ve şifreni bir kez gir. Ana ekrandaki uygulamanın hafızası Safari'den ayrıdır, bu yüzden şifre yeniden sorulur.
5. Ayarlar › Bildirimler › **Bu cihazda bildirimleri aç** düğmesine bas ve "İzin Ver" de.
6. **Deneme bildirimi gönder** ile dene. Bildirim gelmezse telefonun Ayarlar › Bildirimler › Nerv kısmına bak.

## Android ve bilgisayar

- Chrome ya da Edge ile `/kur` adresini aç ve **Yükle** düğmesine bas.
  - Düğme çıkmazsa tarayıcı menüsünden "Uygulamayı yükle" ya da "Ana ekrana ekle"yi seç.
- Bildirimleri açma adımları iPhone'dakiyle aynı (5. ve 6. adım).

## Ne zaman bildirim gelir

| Ne | Varsayılan |
|---|---|
| "Her seferinde onay" isteyen işler (silme, dışarı gönderme gibi) | Açık |
| Nerv'in yayın ve geri alma onayları | Açık |
| "Onay gerekiyor" kademesi (hatırlanabilen onaylar) | Kapalı |
| Uzun iş bitti, proje görevi tamamlandı, Trendyol siparişi/sorusu | Kapalı |

- Nerv sayfası o an açık ve öndeyse bildirim gönderilmez.
- Sessiz saatlerde hiçbir bildirim gelmez; onaylar da gelmez.
- Bildirime dokununca **onay ekranı** açılır. Tam ayrıntıyı orada görürsün; Onayla/Reddet düğmeleri de orada.
- iPhone bildirimin üstünde düğme göstermez, bu yüzden onay her zaman bu ekrandan verilir.
- Onay ekranı giriş ister. Bildirimdeki bağlantı tek başına onay vermez. Onaylar süreli ve tek seferliktir: köprü onayları 5 dakika, yayın onayları 15 dakika geçerlidir.

## Güvenlik

- Bildirim gönderme anahtarının gizli yarısı yalnızca sunucuda durur, telefona gitmez.
- Bildirim içeriği şifreli gider (RFC 8291). Yalnızca tanınan bildirim servislerine (Apple, Google, Mozilla, Microsoft) gönderilir.
- Bildirim metninde dosya yolu, komut ya da müşteri bilgisi yazmaz. Ayrıntıyı yalnızca onay ekranında görürsün.
- Yanıt vermeyen ya da silinmiş cihaz aboneliği kendiliğinden listeden çıkar.

## Denenmeyenler

- Gerçek iPhone'da ana ekrana ekleme, bildirim izni ve bildirimin gelişi denenmedi.
  - Apple'ın bildirim servisine gerçek gönderim de denenmedi.
  - Şifreleme RFC 8291'in resmi test değerleriyle birebir doğrulandı.
  - Gönderim sahte bir bildirim sunucusuyla test edildi.
  - Service worker gerçek Chrome'da kaydedildi.
- iPhone'da ana ekrandan açılan Nerv'de mikrofonun nasıl davrandığı denenmedi. Kaynaklardan da doğrulanmadı.
  - İzin her açılışta yeniden sorulabilir.
- QR kod standart test değerleriyle (hata düzeltme, biçim ve sürüm bitleri) doğrulandı, ama telefon kamerasıyla okutulmadı.
  - QR'ın altında adres yazılı da duruyor.
