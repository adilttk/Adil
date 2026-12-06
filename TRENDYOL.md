# Nerv + Trendyol

Nerv, Trendyol mağazanı (tek mağaza) okur ve **yalnızca senin onayınla** yeni ürün açar.
Başka hiçbir şeyi değiştirmez: fiyat, stok, soru cevabı, kargo bildirimi bu sürümde yok.

Kaynak: Trendyol Marketplace API v2.0 belgeleri, https://developers.trendyol.com/v2.0/ (7 Aralık 2026'da okundu).

## Kurulum

1. Trendyol satıcı paneli › **Hesap Bilgilerim** › **Entegrasyon Bilgileri**. Bu sayfayı yalnızca ana kullanıcı görür.
2. Oradaki **Satıcı ID**, **API Key** ve **API Secret** değerlerini Nerv › **Ayarlar** › **Trendyol mağazası** bölümüne yapıştır.
   Ortam: **Canlı mağaza**. Sonra **Kaydet ve dene**'ye bas.
3. Anahtarlar yalnızca Nerv sunucusunda (Cloudflare Durable Object) saklanır. Sayfaya geri gösterilmez, sohbete yazılmaz.
4. Bir panelin köşesinden **Trendyol**'u seç ya da "Nerv, sağ panelde Trendyol'u aç" de.

**Test ortamı (stage):** Trendyol, test ortamı için IP izni ister (en fazla 7 IP). Cloudflare Workers sabit çıkış IP'si vermediği için Nerv test ortamına bağlanamaz.
Canlı ortamda IP izni gerekmez (belge: "No IP authorization is required in the prod environment").

## Okunanlar (yalnızca GET)

| Ne | Uç nokta |
|---|---|
| Siparişler (son 14 gün) | `GET /integration/order/sellers/{id}/v2/orders` |
| Satıştaki ürünler ve stok | `GET /integration/product/sellers/{id}/products/approved` |
| Onay bekleyen ve reddedilen ürünler | `GET /integration/product/sellers/{id}/products/unapproved` |
| Cevap bekleyen müşteri soruları | `GET /integration/qna/sellers/{id}/questions/filter` |
| İşlem bekleyen iade talepleri | `GET /integration/order/sellers/{id}/claims` |

Adres: `https://apigw.trendyol.com`. Kimlik: Basic (API Key:API Secret). Zorunlu başlık: `User-Agent: {satıcıId} - SelfIntegration`.

**Sorabileceklerin:** "bugün kaç sipariş var", "dünkü ciro ne", "cevapsız soru var mı", "stoku biten ne var", "reddedilen ürün var mı".

**Hız sınırları:** Sipariş servisi, listeleme sınırına göre dakikada 30-100 istekle sınırlı. Nerv özeti en fazla dakikada bir, ürün listesini 5 dakikada bir, kategori ağacını haftada bir, adresleri günde bir yeniler. Adres servisi saatte 1 istekle sınırlı.

**Gizlilik:** Trendyol cevaplarından yalnızca izin verilen alanlar alınır: tutarlar, durumlar, tarihler, ürün adları, barkodlar, sipariş numaraları, soru metinleri. Müşterinin adı, e-postası, telefonu, adresi, TC kimlik ve vergi numarası, kargo takip bilgisi ve iade notu hiçbir yere kaydedilmez. Yapay zekaya da gönderilmez.

## Bildirim

Cloudflare'de 10 dakikada bir çalışan zamanlanmış görev (cron `*/10 * * * *`) yeni sipariş ve yeni müşteri sorusu olup olmadığına bakar. Gönderilen ürünlerin sonucunu da kontrol eder.
Nerv sayfası açıksa ekrana yazar. **Bildirimi sesli de söyle** açıksa okur. İkisi de Ayarlar'dan kapatılabilir. İlk kontrol sessizdir; o an var olanları yeni saymaz.

## Ürün açma (tek yazma işlemi)

1. **Taslak**
   - Sesle: "Nerv, Trendyol'da ürün aç: ... beyaz porselen kupa, 350 ml, 199,90 lira, 15 adet ...". Nerv taslağı kurar ve eksikleri söyler. Eksikleri sesle ya da Trendyol panelindeki taslak ekranından tamamlarsın.
   - Ekrandan: Trendyol paneli › **+ Yeni ürün**.
   - Kategori, Trendyol'un kategori ağacındaki en alt kategorilerden seçilir. Zorunlu özellikler (renk, hacim, beden...) o kategoriye göre gelir.
   - Marka, Trendyol'daki marka listesinde aranır. Trendyol marka adında büyük/küçük harfe dikkat eder.
   - Gönderim ve iade adresi Trendyol'daki varsayılan adreslerinden alınır.
2. **Görseller**
   - Telefondan fotoğraf seçersen sayfa onu 1200x1800 beyaz zeminli JPEG'e çevirir. Nerv sunucusu tahmin edilemez, herkese açık bir https adresiyle sunar (`/api/img/...`). Trendyol görseli oradan çeker.
   - İstersen başka bir https adresi de ekleyebilirsin. En fazla 8 görsel eklenebilir.
3. **Gönderim**
   - **Ekrandan:** **Trendyol'a gönder** düğmesi özeti gösterir ve onay ister.
   - **Sesle:** "Nerv, taslağı gönder" dersen Nerv özeti okur ve "Onaylıyor musun?" diye sorar. Sen "onayla" ya da "gönder" dediğinde gönderir.
   - Sunucu her gönderim için tek kullanımlık, 10 dakika geçerli, taslağın o haline bağlı bir onay belirteci ister. Taslak onaydan sonra değişirse onay geçersiz olur. Yapay zekâ kendi başına gönderemez: yalnızca onay sorusunu başlatabilir.
4. **Sonuç**
   - Trendyol toplu işlem sonucu izlenir. Nerv "ürün onaya gitti" ya da "kabul etmedi: neden" diye haber verir.
   - Her gönderim ve sonucu sunucuda günlüğe yazılır, Trendyol panelinde görünür.

Uç noktalar:
- Ürün açma: `POST /integration/product/sellers/{id}/v2/products`
- Toplu işlem sonucu: `GET .../products/batch-requests/{batchRequestId}`
- Kategori ağacı: `GET /integration/product/product-categories`
- Kategori özellikleri ve değerleri: `.../categories/{id}/attributes`
- Marka arama: `.../brands/by-name`
- Adresler: `GET /integration/sellers/{id}/addresses`

## Belgelerden doğrulanamayanlar (ilk gerçek denemede bak)

- **Özellik alan adları:** Trendyol'un iki belgesi farklı yazıyor.
  - Rehber sayfası: `attributeValueId` / `customAttributeValue`
  - Referans şema: `attributeValueIds` / `attributeValue`
  - Nerv rehberdeki biçimi gönderir. İlk ürün "özellik" hatasıyla reddedilirse bu biçim değişmeli.
- **Stok kodu ve desi:** Biri zorunlu, diğeri isteğe bağlı diyor. Nerv ikisini de zorunlu tutar.
- **Görsel dosya biçimi ve boyut sınırı:** Belgede yalnızca https ve 1200x1800 yazıyor. Trendyol'un `workers.dev` adresinden görsel çekmeyi kabul ettiği denenmedi. Kabul etmezse görseli başka bir https adresine koyup adresini ekle.
- **Sipariş ve iade tarih parametrelerinin birimi:** Milisaniye varsayıldı. İade servisinin en büyük sayfa boyutu belgede yok.
- **`agreedDeliveryDate`:** "Kargoya verme son tarihi" olarak yorumlandı.
- **10 dakikalık cron:** Cloudflare ücretsiz planda hesap başına cron sayısı sınırlı. Nerv 2 tane kullanır.

## İleride: diğer yazma işlemleri (tasarım notu, uygulanmadı)

Her yazma, ürün açmadaki gibi çalışacak:
- Önce ekranda ya da sesle tam özet gösterilir.
- Adil'in açık onayı alınır. Onay, tek kullanımlık ve o işin o haline bağlı bir belirteçle verilir.
- Sunucu belirteçsiz isteği reddeder. Yapılan her iş ve sonucu günlüğe yazılır.
- Kod tarafında her uç için ayrı, adı açık tek bir fonksiyon olur. Testler başka yazma ucu olmadığını doğrular.

| İşlem | Trendyol ucu (belgeden doğrulanmalı) | Onay özeti |
|---|---|---|
| Fiyat ve stok güncelleme | `POST /integration/inventory/sellers/{id}/products/price-and-inventory` | "ORN100: fiyat 199,90 → 179,90 TL, stok 15 → 30" |
| Müşteri sorusunu cevaplama | `POST /integration/qna/sellers/{id}/questions/{soruId}/answers` | Soru + Nerv'in önerdiği cevap metni. Adil değiştirebilir, "gönder" der. |
| Kargo / fatura bildirimi | sipariş paketi güncelleme uçları | Paket numarası, yeni durum, takip numarası |

- Toplu değişiklikler (ör. "bütün kupalara yüzde 10 indirim") önce liste halinde gösterilir. Tek onayla en fazla belirli sayıda kalem gider.
- Fiyatta belirli bir oranın üzerinde düşüş (ör. %30) ikinci bir onay ister.
- Bu uçlar eklenene kadar Nerv bu işleri yapamaz ve sorulursa bunu söyler.
