# Nerv'e doğal ses kurulumu

Nerv anahtar olmadan da konuşur, ama cihazın sesiyle (robotik). Doğal, insan gibi ses için iki seçenek var.
İkisinde de **anahtar yalnızca Nerv'in Ayarlar ekranına** yazılır; sohbete, e-postaya yazma.

| | Microsoft Azure (önerilen) | Google Cloud |
|---|---|---|
| Türkçe sesler | Ahmet, Emel; HD önizleme: Aydın, Elif; çok dilli: Andrew, Brian, Ava, Emma | 30 Chirp 3 HD sesi (Charon, Fenrir, Orus, Kore, Aoede, Leda…) |
| Ücretsiz | Ayda 500.000 karakter (F0 katmanı) | Ayda 1.000.000 karakter (Chirp 3 HD) |
| Not | Basit anahtar + bölge | Faturalandırma hesabı açık olmalı; basit API anahtarının kabul edildiği Google belgelerinde yazmıyor, "Dinle" ile denenir |

Nerv kısa cevaplarla ayda yaklaşık 100-300 bin karakter okur; ücretsiz kota yeter.
Nerv kotanın %95'ine gelince ve sağlayıcı hata verirse kendiliğinden cihaz sesine geçer, para harcatmaz.
Aynı cümle (ör. "Not ettim.") bir kez üretilir, sonra önbellekten çalınır ve kotadan düşmez.

## A) Microsoft Azure AI Speech (önerilen)

1. **azure.microsoft.com/free** adresinden ücretsiz Azure hesabı aç (Microsoft hesabınla). Kimlik doğrulaması için kart ve telefon istenebilir; F0 katmanı ücretsizdir.
2. **portal.azure.com** adresine gir.
3. Üstteki arama kutusuna **Speech** yaz → **Speech services** (Konuşma hizmetleri) → **+ Create** (Oluştur).
4. Formu doldur:
   - **Subscription**: ücretsiz aboneliğin.
   - **Resource group**: **Create new** → `nerv`.
   - **Region**: **West Europe** (Türkiye'ye yakın).
   - **Name**: `nerv-ses` (dünyada tek olmalı; olmazsa sonuna rakam ekle).
   - **Pricing tier**: **Free F0**. (Bunu seçmezsen ücretli katman açılır.)
5. **Review + create** → **Create**. Bir dakika sonra **Go to resource**.
6. Sol menüde **Keys and Endpoint** (Anahtarlar ve Uç Nokta): **KEY 1**'in yanındaki kopyala simgesine bas. Aynı sayfadaki **Location/Region** değerini not et (ör. `westeurope`).
7. Nerv → **Ayarlar** → **Nerv'in sesi**:
   - **Kaynak**: Microsoft Azure (doğal ses)
   - **Anahtar**: KEY 1'i yapıştır
   - **Bölge**: `westeurope`
   - **Ses**: beğendiğini seç → **Dinle**. Beğenmezsen başka ses seçip tekrar **Dinle**.
8. "Son hata: Azure anahtarı ya da bölgesi yanlış" yazarsa 6. adımdaki anahtarı ve bölgeyi kontrol et.

## B) Google Cloud Text-to-Speech

Drive için açtığın Google Cloud projesini kullanabilirsin.

1. **console.cloud.google.com** → üstten **Nerv** projesini seç.
2. Menü (☰) → **Faturalandırma** (Billing): projeye bir faturalandırma hesabı bağlı olmalı (ücretsiz kota için de gerekir).
3. Menü → **API'ler ve Hizmetler** → **Kitaplık** → `Cloud Text-to-Speech API` → **Etkinleştir**.
4. Menü → **API'ler ve Hizmetler** → **Kimlik bilgileri** (Credentials) → **+ Kimlik bilgisi oluştur** → **API anahtarı**.
5. Anahtarın yanındaki düzenleye bas → **API kısıtlamaları** → **Anahtarı kısıtla** → yalnızca **Cloud Text-to-Speech API** → **Kaydet**.
6. Nerv → **Ayarlar** → **Nerv'in sesi** → **Kaynak**: Google Cloud → anahtarı yapıştır → ses seç → **Dinle**.
7. "Google anahtarı kabul edilmedi" derse Azure'u kullan (A yolu).

Not: Chirp 3 HD seslerinde hız Google tarafında ayarlanamıyor; Nerv'deki **Hız** sürgüsü sesi tarayıcıda hızlandırır, her iki sağlayıcıda da çalışır.

## Anahtar yoksa

Nerv cihazdaki en doğal Türkçe sesi seçer:
- **Windows / Edge**: "Microsoft … Online (Natural) - Turkish" sesleri otomatik seçilir (Chrome'da bunlar yok, Edge kullan).
- **iPhone**: Ayarlar › Erişilebilirlik › Seslendirilen İçerik › Sesler › Türkçe → listedeki sesin **Gelişmiş** sürümünü indir. Sonra Nerv Ayarlar'da **Ses** listesinden onu seç.
