# Nerv'i konuşarak geliştirme

Nerv'e söylediğin değişikliği, sunucudaki Claude Code Nerv'in kendi reposunda yapar. Testleri ve build'i
yardımcı çalıştırır. Yayın ve geri alma yalnızca senin onayınla olur.

## Komutlar

| Söylediğin | Ne olur |
|---|---|
| "Nerv, kendini geliştir: …" | Claude, repoda **ayrı bir dalda** (`nerv/gelistir-…`) iş modunda çalışır. Sonra yardımcı `npm test` ve `npm run build` çalıştırır ve değişikliği o dalda commit'ler. Nerv iki cümlelik özetle test sonucunu söyler. Geliştirme panelinde değişen dosyalar, test/build durumu, kısa fark ve "Farkı gör" vardır. Yayınlanmamış bir değişiklik varken yeniden "kendini geliştir" dersen aynı dalda devam eder. |
| "Nerv, yayınla" | Sunucu önce koşullara bakar: **bu commit için** testler ve build geçmiş mi? Geçmediyse reddeder. Geçtiyse onay kartı çıkar (notlar ve dosyalar). Onaylarsan yardımcı sırayla şunları yapar: şu anki yayın sürümünü kaydeder, dalı ana dala ileri sarar, build alır, `wrangler deploy` ve `git push`. |
| "Nerv, geri al" | Onay ister. Onaylarsan `wrangler rollback <önceki sürüm>` yapılır, git'e de bir geri alma (revert) commit'i girilip gönderilir. |
| "Nerv, değişikliği iptal et" | Yayınlanmamış değişiklik bırakılır. Dal **silinmez**, ana dala dönülür. Çalışan iş varsa Claude durdurulur. |

Onay sorulduğunda "evet" ya da "hayır" diyebilirsin. Ekrandaki Geliştirme kartında Onayla/Reddet düğmeleri de var.
Panel eklemek için: "sağ panelde geliştirmeyi göster".

## Güvenlik

- **Güvenlik dosyaları değiştiyse yayın sesle onaylanmaz.** Bunlar izin/köprü/yardımcı dosyaları, cihaz-yetki-ayar kodu,
  `scripts/`, `cloudflare/`, `package.json`, `wrangler` ayarı, `.github`, ayrıca `core.mjs` içindeki şifre/yetki satırları.
  Yazıyla da onaylanmaz; yalnızca ekrandaki Geliştirme kartındaki düğmeyle onaylanır. Bu dosyalar panelde kırmızı görünür.
- Claude yardımcının kendi dosyalarına dokunamaz: `%LOCALAPPDATA%\NervPC` ile repodaki `kopru.mjs`, `izin.mjs`, `izin-mcp.mjs`, `nerv-pc.mjs`
  (bilinçli sınır). Bu dosyalarda bir değişiklik gerekirse onu Claude'a bu sohbette yaptır. Yardımcı ancak
  Ayarlar › "Yardımcıyı güncelle" ile, senin ekran onayınla güncellenir.
- Geliştirme işinde Claude şunları yapamaz: yayınlama, rollback, secret, git push/commit, dal değiştirme, `.git` içine yazma.
  Bunları yalnızca yardımcı, onaydan sonra sabit komutlarla yapar.
- Claude şunları okuyamaz: `.env`, `.dev.vars`, wrangler girişi ve GitHub CLI belirteci.
- Aynı anda tek geliştirme işi çalışır. Sunucuda **iş modu** açık olmalıdır (Nerv Ayarlar › Bilgisayar).

## Bilinen riskler

- Testler ve build, Claude'un yazdığı kodu sunucudaki kullanıcının yetkisiyle çalıştırır. Test dosyalarını Claude
  da değiştirebilir. Yayından önce panelden **Farkı gör** ile bak.
- Repo klasörüne (`C:\Isler\nerv`) şifre, `.env` ya da `.dev.vars` koyma. Claude'un okuması yasak, ama en güvenlisi orada hiç olmaması.
- Kendi bilgisayarından `nerv-cloudflare.bat` ile yayınlamadan önce o klasörde `git pull` yap. Yoksa sunucudan yayınlanan
  değişikliğin üstüne eski kodu yayınlarsın.
- `wrangler rollback` yalnızca kodu geri alır. Durable Object/veri değişikliklerini geri almaz.

## Sunucuda kurulum (bir kez)

1. Yardımcıyı güncelle: Nerv Ayarlar › Bilgisayar › **Yardımcıyı güncelle** (1.2.0). Sonra yardımcıyı yeniden başlat.
2. Repodaki `desktop\gelistirme-kur.bat` dosyasını sunucuya kopyala ve çalıştır. Dosya şunları yapar:
   - repoyu `C:\Isler\nerv` klasörüne indirir (dal `claude/project-thread-tamc8l`; başka dal için ilk parametre);
   - `npm ci` ve testleri çalıştırır;
   - Cloudflare girişi yoksa tarayıcıyı açar: girişi **sen** yaparsın;
   - yardımcıya reponun yerini bildirir; büyük harflerle `EVET` yazman istenir.
   GitHub girişini ilk `git push`'ta Git kendi penceresinde sorar. Şifreni sohbete ya da Nerv'e yazma.
3. Nerv Ayarlar › Bilgisayar: sunucu için **İş modu**nu aç.
4. Yardımcıyı yeniden başlat (`durdur.bat`, sonra `baslat.bat`).
5. Dene: "Nerv, kendini geliştir: saat paneline saniye ekle" → bitince "Nerv, yayınla" → "evet".

## Denenmeyenler

- Gerçek Claude, gerçek `wrangler deploy`/`rollback` ve GitHub'a push denenmedi. Bunlar sahte komutlarla test edildi.
  Gerçek git ise yerel bir deneme reposunda denendi: dal, commit, ileri sarma, push ve revert.
- Sunucuda `gelistirme-kur.bat` çalıştırılmadı.
