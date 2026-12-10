# Nerv'e doğal ses kurulumu

**Anahtarsız en kolay yol:** Windows'ta Nerv'i **Microsoft Edge** ile aç. Edge'in "Online (Natural)" Türkçe sesleri
ücretsizdir ve Nerv onları kendiliğinden seçer (Chrome'da bu sesler yok). iPhone için en altta "Anahtar yoksa" bölümüne bak.

Daha da doğal, her cihazda aynı ses için dört seçenek var: Azure (önerilen, ücretsiz katman kalıcı), ElevenLabs (en insansı, kartsız ücretsiz deneme), OpenAI (ücretli, ucuz) ve Google.
İkisinde de **anahtar yalnızca Nerv'in Ayarlar ekranına** yazılır; sohbete, e-postaya yazma.

| | Microsoft Azure (önerilen) | Google Cloud |
|---|---|---|
| Türkçe sesler | Ahmet, Emel; HD önizleme: Aydın, Elif; çok dilli: Andrew, Brian, Ava, Emma | 30 Chirp 3 HD sesi (Charon, Fenrir, Orus, Kore, Aoede, Leda…) |
| Ücretsiz | Ayda 500.000 karakter (F0 katmanı) | Ayda 1.000.000 karakter (Chirp 3 HD) |
| Not | Basit anahtar + bölge | Faturalandırma hesabı açık olmalı; basit API anahtarının kabul edildiği Google belgelerinde yazmıyor, "Dinle" ile denenir |

Nerv kısa cevaplarla ayda yaklaşık 100-300 bin karakter okur; ücretsiz kota yeter.
Nerv kotanın %95'ine gelince ve sağlayıcı hata verirse kendiliğinden cihaz sesine geçer, para harcatmaz.
Aynı cümle (ör. "Not ettim.") bir kez üretilir, sonra önbellekten çalınır ve kotadan düşmez.

## A) Microsoft Azure AI Speech (önerilen) — 5 adım, yaklaşık 10 dakika

Önce bil: Azure ücretsiz hesap açarken **kart ve telefon doğrulaması** ister (para çekmez). 30 gün sonra hesap
"kullandıkça öde"ye geçirilmezse kapanır; geçirsen de **F0 (ücretsiz) katmanı** ücretsiz kalır, ayda 500.000 karakter.

1. **azure.microsoft.com/free** → Microsoft hesabınla ücretsiz hesap aç.
2. **portal.azure.com** → üstteki arama kutusuna **Speech** yaz → **Speech services** → **+ Create**.
   - Portal bazen bunun yerine **Azure AI services / Foundry** kaynağı açtırır; o da olur, aynı anahtarı verir.
   - **Resource group**: **Create new** → `nerv` · **Region**: **West Europe** · **Name**: `nerv-ses` (olmazsa sonuna rakam ekle)
   - **Pricing tier**: **Free F0** (mutlaka bunu seç).
3. **Review + create** → **Create** → bir dakika sonra **Go to resource**.
4. Sol menü **Resource Management › Keys and Endpoint**: **KEY 1**'i kopyala. Bölge: `westeurope`.
5. Nerv → **Ayarlar › Nerv'in sesi** → Kaynak: **Microsoft Azure** → Anahtar: KEY 1 → Bölge: `westeurope`
   → Ses: **tr-TR-EmelNeural** (kadın) ya da **tr-TR-AhmetNeural** (erkek) → **Dinle**.

"Son hata: Azure anahtarı ya da bölgesi yanlış" yazarsa 4. adımdaki anahtarı ve bölgeyi kontrol et.
Anahtarı yalnızca Nerv Ayarlar'a yaz; sohbete, e-postaya yazma.

## C) ElevenLabs (en insansı ses, kartsız ücretsiz deneme)

Ücretsiz plan ayda yaklaşık 20.000 karakter okur (aşağı yukarı 20 dakika konuşma). Kart istemez.
Biterse Nerv kendiliğinden cihaz sesine (ya da yeniden Azure'a geçersen Azure'a) döner, para çekmez.

1. **elevenlabs.io** → **Sign up** (Google hesabınla girebilirsin).
2. Sol altta profil → **API Keys** (ya da **Developers › API Keys**) → **Create API key**.
   - Ad: `nerv` · İzinler: **Text to Speech** açık olsun (diğerleri kapalı kalabilir) → **Create** → anahtarı kopyala.
3. Nerv → **Ayarlar › Nerv'in sesi** → Kaynak: **ElevenLabs** → anahtarı yapıştır → Ses: **Brian** ya da **George** (erkek), **Sarah** (kadın) → **Dinle**.

"Sunucudan gelen isteği engelledi" yazarsa ElevenLabs ücretsiz hesabı Cloudflare'dan gelen isteği kabul etmiyor demektir; Azure'u kullan.

## D) OpenAI (ChatGPT'nin sesleri, ücretli ama ucuz)

Ücretsiz kota yok. Nerv ayda en çok 300.000 karakter okutur (~5 dolar), sonra cihaz sesine döner.
Aynı anahtar ileride ChatGPT'yi Nerv'e bağlarken de kullanılacak.

1. **platform.openai.com** → giriş yap → **Settings › Billing** → en az 5 dolar yükle (ChatGPT Plus aboneliği API'yi kapsamaz).
2. **API keys** → **Create new secret key** → Ad: `nerv` → anahtarı kopyala (`sk-` ile başlar).
3. Nerv → **Ayarlar › Nerv'in sesi** → Kaynak: **OpenAI** → anahtarı yapıştır → Ses: **Cedar** (erkek) ya da **Marin** (kadın) → **Dinle**.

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

## Neden cihazda çalışan (indirilen) ses yok?

Denendi, eklenmedi: Türkçe Piper sesi 63 MB ve ticari olmayan lisanslı (CC BY-NC-SA), yazıyı sese çeviren parça
yaklaşık 18 MB daha ekliyor ve iPhone Safari'de bellek hatası riski var. Edge'in ücretsiz doğal sesi ya da Azure F0 daha iyi sonuç veriyor.
