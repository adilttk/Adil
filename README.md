# Nerv

Adil'in kişisel sesli yardımcısı. Sürekli dinler, **yalnızca Adil'in sesini** işler, "Nerv" diye seslenince sesli cevap verir.

Sürüm **1.0**. Neler değişti: [DEGISIKLIKLER.md](DEGISIKLIKLER.md).

## Nasıl çalışır

```
Mikrofon ─► Konuşma algılama ─► Ses izi kontrolü ─► (Adil ise) Bulut beyni ─► Sesli cevap
            (cihazda)           (cihazda)            yazıya çevirme + cevap
                                 Adil değilse ses
                                 cihazda silinir
```

- **Kulak ve ağız** (`web/`): iPhone'da Safari'de açılan sayfa. Konuşmayı algılar (Silero VAD), konuşanın ses izini çıkarır (GE2E modeli, 5,7 MB) ve kayıtlı profille karşılaştırır. İkisi de telefonda çalışır. Eşiğin altında kalan ses hiçbir yere gönderilmez.
- **Beyin** (`brain/`, `netlify/functions/`): Şifreyle korunan bulut servisi. Sesi yazıya çevirir (Groq Whisper), hafızayı tutar, cevabı üretir (varsayılan ücretsiz Groq modeli, istenirse Claude).
- Beyin cihazdan bağımsızdır. İleride takılabilir cihaz ya da başka bir uygulama aynı uç noktalara bağlanır.

## Uç noktalar

Hepsi `Authorization: Bearer <şifre>` başlığı ister.

| Uç | Ne yapar |
|---|---|
| `GET /api/status` | Kurulum ve şifre durumunu döner |
| `POST /api/setup` | İlk kurulum: şifre, Groq anahtarı, isteğe bağlı Claude anahtarı |
| `POST /api/hear?active=0\|1&journal=0\|1` | Gövdede WAV ses. Yazıya çevirir, "Nerv" geçiyorsa cevap üretir |
| `POST /api/chat` | `{"text": "..."}` alır, `{"reply": "..."}` döner (Siri kısayolu bunu kullanır) |
| `GET /api/memory`, `DELETE /api/memory` | Sohbet geçmişini ve günlüğü okur ya da siler |
| `GET/POST /api/kb`, `PUT/DELETE /api/kb/<id>`, `POST /api/kb/doc`, `GET /api/kb/doc/<id>`, `GET /api/kb/export`, `DELETE /api/kb?onay=hepsi`, `POST /api/kb/settings` | Kalıcı hafıza (Adil hakkında): kayıtlar, belgeler, dışa aktarma. Her sohbette istem önbelleğiyle gönderilir; uzun belgelerin yalnızca soruyla ilgili parçaları gider |
| `GET/DELETE /api/trendyol`, `POST /api/trendyol/settings`, `POST /api/trendyol/test`, `GET /api/trendyol/announce`, `/api/trendyol/drafts[/id[/fill|prepare|send]]`, `POST /api/trendyol/images` | Trendyol: okuma, bildirim, onaylı ürün açma. Ayrıntı: [TRENDYOL.md](TRENDYOL.md). `GET /api/img/<id>` şifresiz (Trendyol ürün görselini oradan çeker) |
| `GET /api/pc`, `POST /api/pc/pair` `{name}`, `POST /api/pc/active` `{id}`, `POST /api/pc/mode` `{id, work, password}`, `DELETE /api/pc/rules?id&key`, `DELETE /api/pc[?id=]` | Bilgisayar yardımcıları (birden çok makine; komutlar etkin olana gider). Yardımcının kendi uçları (`/api/pc/poll`, `/result`, `/hello`, `/bridge`, `/approval`) şifre değil cihaz anahtarı ister |
| `GET/POST /api/prefs` | Cihazlar arası tercihler (tema, dinleme ayarları). Ses profili, eşik, kulaklık modu gibi cihaza özel ayarlar burada yok |
| `POST /api/pc/update` `{id}` | Seçilen makineye "yardımcıyı güncelle" isteği koyar. Yardımcı dosyaları `/yardimci/manifest.json` listesiyle indirir, SHA-256 ile doğrular |
| `GET /api/bridge`, `GET /api/bridge/read?id&from`, `POST /api/bridge/ask`, `/approve`, `/cancel`, `/new`, `/settings` | Claude köprüsü: soruyu etkin makinedeki Claude Code'a iletir, cevabı parça parça verir. Ayrıntı: [KOPRU-KURULUM.md](KOPRU-KURULUM.md) |
| `GET/POST/DELETE /api/drive`, `POST /api/drive/connect`, `POST /api/drive/check`, `GET /api/drive/reports[/id]` | Google Drive raporları (salt okunur). Kurulum: [DRIVE-KURULUM.md](DRIVE-KURULUM.md). `GET /api/drive/callback` şifre istemez, tek kullanımlık `state` ile doğrulanır |

## Kilitli ekran: "Hey Siri, Nerv" kısayolu

iPhone, ekran kapalıyken web sayfasının mikrofonunu keser. O durumda Kısayollar uygulamasında şu adımlarla bir kısayol oluştur ve adını **Nerv** koy:

1. **Metin Dikte Et** (dil: Türkçe)
2. **URL İçeriğini Al**: adres `https://SITE-ADRESI/api/chat`, yöntem POST, başlıklar `Authorization: Bearer ŞİFREN`, istek gövdesi JSON, alan `text` = Dikte Edilen Metin
3. **Sözlük Değerini Al**: anahtar `reply`
4. **Metni Seslendir**

Sonra "Hey Siri, Nerv" demen yeterli.

## Geliştirme

```
npm install
npm run build      # dist/ klasörünü üretir
npm run dev        # http://localhost:8788
npm test           # ses izi testleri
npm run e2e        # gerçek tarayıcı + sahte mikrofonla uçtan uca test
```

## Bilinen sınırlar

- iPhone'da sürekli dinleme, sayfa açık ve ekran açıkken çalışır.
- Ses tanıma testleri sentetik seslerle yapıldı. Gerçek seslerde eşik Ayarlar'dan ince ayar isteyebilir.
- Kısa parçalar (0,7 saniyeden kısa) güvenilir tanınamadığı için atlanır.
- Hafıza şimdilik son 40 mesaj ve son 400 "duyulan" satırdan oluşur.

## Lisanslar

Silero VAD (MIT), onnxruntime-web (MIT), @ricky0123/vad-web (ISC), Resemblyzer GE2E ağırlıkları (Apache-2.0).
