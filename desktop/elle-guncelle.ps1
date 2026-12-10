# Nerv PC yardimcisini elle gunceller (otomatik guncelleme tutmazsa). Yonetici ya da yardimcinin kendi
# kullanicisiyla calistirilabilir. Dosyalari YALNIZCA Nerv sitesinden indirir, SHA-256 ile dogrular, hepsi
# dogrulanmadan hicbir seyi yazmaz; eskilerini "onceki" klasorune yedekler; sonra calisan yardimciyi kapatir
# (sunucudaki gorevin dongusu 10 sn icinde yeni dosyalarla yeniden baslatir).
#
# Tek satir (PowerShell):
#   & ([scriptblock]::Create((irm https://nerv.ahmettetik-tr.workers.dev/yardimci/elle-guncelle.ps1))) -Kullanici nerv
param(
  [string]$Kullanici = $env:USERNAME,
  [string]$Sunucu = 'https://nerv.ahmettetik-tr.workers.dev',
  [switch]$Kuru,
  [string]$Hedef = ''   # yalnizca deneme icin: hedef klasor elle
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if ($Sunucu -notmatch '^https://' -and $Sunucu -notmatch '^http://127\.0\.0\.1:\d+$') { throw 'Sunucu https ile baslamali.' }

# Hedef klasor: o kullanicinin %LOCALAPPDATA%\NervPC (profil yolu kayit defterinden; varsayim yok)
if ($Hedef) { $hedef = $Hedef } else {
$sid = (New-Object Security.Principal.NTAccount($Kullanici)).Translate([Security.Principal.SecurityIdentifier]).Value
$profil = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath
$hedef = Join-Path $profil 'AppData\Local\NervPC'
}
if (-not (Test-Path (Join-Path $hedef 'config.json'))) { throw "$hedef icinde config.json yok; bu kullanicida yardimci eslestirilmemis." }
Write-Host "Hedef: $hedef"

$taban = "$Sunucu/yardimci/"
$liste = @()
foreach ($m in 'manifest.json', 'manifest-2.json') {
  try { $j = Invoke-RestMethod -UseBasicParsing -Uri ($taban + $m) -Headers @{ 'Cache-Control' = 'no-cache' } } catch { if ($m -eq 'manifest.json') { throw } else { continue } }
  if (-not $surum) { $surum = $j.version } elseif ($j.version -ne $surum) { continue }
  $liste += $j.files
}
Write-Host "Sitedeki surum: $surum ($($liste.Count) dosya)"

# 1) Indir ve dogrula (diske yazmadan)
$sha = [Security.Cryptography.SHA256]::Create()
$inen = @{}
foreach ($f in $liste) {
  if ($f.name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$' -or $f.name -match '\.\.' -or $f.name -notmatch '\.(mjs|js|json|bat|cmd|ps1|md|txt)$') { throw "Guvenli olmayan dosya adi: $($f.name)" }
  # Metin dosyalari bayt bayt alinir (PowerShell 5.1 .Content metni yanlis kodlamayla cozebilir)
  $gecici = [IO.Path]::GetTempFileName()
  Invoke-WebRequest -UseBasicParsing -Uri ($taban + $f.name) -OutFile $gecici
  $bayt = [IO.File]::ReadAllBytes($gecici)
  Remove-Item $gecici -Force
  $h = -join ($sha.ComputeHash($bayt) | ForEach-Object { $_.ToString('x2') })
  if ($h -ne $f.sha256) { throw "$($f.name) dogrulanamadi (SHA-256 tutmuyor); hicbir dosya degistirilmedi." }
  $inen[$f.name] = $bayt
}
Write-Host 'Tum dosyalar dogrulandi.'
if ($Kuru) { Write-Host 'Kuru calisma: hicbir sey yazilmadi.'; return }

# 2) Yedekle ve yaz. Dosyalar hedef klasorun ICINDE olusturulur (gecici .yeni dahil) ve ayni klasorde yeniden
#    adlandirilir; baska klasorden tasima yapilmaz, boylece ACL hedef klasorden kalitimla gelir.
$yedek = Join-Path $hedef 'onceki'
New-Item -ItemType Directory -Force $yedek | Out-Null
foreach ($ad in $inen.Keys) {
  $yol = Join-Path $hedef $ad
  if (Test-Path $yol) { Copy-Item $yol (Join-Path $yedek $ad) -Force }
  [IO.File]::WriteAllBytes("$yol.yeni", $inen[$ad])
  Move-Item "$yol.yeni" $yol -Force
}
Write-Host "Yazildi: $($inen.Keys -join ', ')"
# Yalniz NervPC klasorunde kalitimla gelen izinleri geri yukle (yonetici yazsa da yardimcinin kullanicisi erissin)
& icacls.exe $hedef /reset /T /Q | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Warning "icacls izinleri sifirlayamadi (kod $LASTEXITCODE); devam ediliyor." } else { Write-Host 'Izinler klasorden kalitimla yeniden uygulandi.' }

# 3) Calisan yardimciyi kapat (yalnizca bu klasordeki nerv-pc.mjs); gorevin dongusu yeniden baslatir
$kalip = (Join-Path $hedef 'nerv-pc.mjs')
$surecler = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($kalip) }
foreach ($p in $surecler) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Host "Kapatilan yardimci sureci: $(@($surecler).Count). Gorev dongusu varsa 10-30 sn icinde $surum ile yeniden baslar."
Write-Host 'Dongu yoksa: o kullanicinin oturumunda baslat.bat ya da Gorev Zamanlayici''da gorevi calistir.'
