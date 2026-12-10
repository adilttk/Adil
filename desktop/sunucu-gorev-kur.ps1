# Nerv PC yardimcisi - sunucuda oturum acmadan calistirma (zamanlanmis gorev).
# sunucu-gorev-kur.bat tarafindan YONETICI olarak calistirilir. Masaustu kurulumu (kur.bat) degismez.
#
# Ne yapar (her adimi once ekrana yazar ve onay ister):
#  1. Secilen kullaniciya "Toplu is olarak oturum acma" hakki verir (SeBatchLogonRight). Bu hak olmadan
#     yonetici olmayan kullanicinin zamanlanmis gorevi hic baslamaz (sonuc 267011 = 0x41303).
#  2. "Nerv PC Yardimcisi (sunucu)" gorevini kurar: bilgisayar acilinca, oturum acilmasa da, o kullanici
#     adina servis.bat'i calistirir. servis.bat yardimci kapanirsa yeniden baslatir (guncelleme dahil).
#  3. Isterse o kullanicinin Baslangic klasorundeki "Nerv PC" kisayolunu kapatir (iki kopya calismasin).
#
# Sifre: yalnizca gizli olarak okunur, dogrudan Gorev Zamanlayici'ya verilir. Dosyaya, gunluge ya da komut
# gecmisine yazilmaz. Sifre degisirse bu betigi yeniden calistir.
#
# Kullanim:  sunucu-gorev-kur.bat                 (sorar)
#            sunucu-gorev-kur.bat -Kullanici nerv
#            sunucu-gorev-kur.bat -Kaldir          (gorevi siler; hakki geri almaz)
#            sunucu-gorev-kur.bat -Kuru -Kullanici nerv   (hicbir sey degistirmez, yalniz plani yazar)
param(
  [string]$Kullanici,
  [switch]$Kuru,
  [switch]$Kaldir
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Nerv PC Yardimcisi (sunucu)'

function Write-Step([string]$m) { Write-Host ''; Write-Host "  $m" -ForegroundColor Cyan }
function Stop-WithError([string]$m) {
  if ($Kuru) { Write-Warning "$m (kuru calisma: devam ediliyor)"; return }
  Write-Host ''; Write-Host "  HATA: $m" -ForegroundColor Red
  exit 1
}
function Confirm-Step([string]$q) {
  if ($Kuru) { Write-Host "  $q  [kuru calisma: yapilmadi]"; return $false }
  $a = Read-Host "  $q (E/H)"
  return ($a -match '^\s*[EeYy]')
}
function Find-OtherHelperTasks($tasks, [string]$own) {
  # Adinda Nerv gecen ya da eylemi yardimciyi (nerv-pc.mjs, NervPC klasoru, servis/baslat.bat) calistiran gorevler
  return @($tasks | Where-Object {
    $_ -and $_.TaskName -ne $own -and (
      $_.TaskName -match 'Nerv' -or
      @($_.Actions | Where-Object { "$($_.Execute) $($_.Arguments) $($_.WorkingDirectory)" -match 'nerv-pc|NervPC|servis\.bat|baslat\.bat' }).Count -gt 0)
  })
}
function Test-Admin {
  $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

Write-Host ''
Write-Host '  Nerv PC yardimcisi - sunucuda arka planda calistirma' -ForegroundColor White
Write-Host '  ----------------------------------------------------'
if ($Kuru) { Write-Host '  KURU CALISMA: hicbir sey degistirilmeyecek.' -ForegroundColor Yellow }

if (-not $Kuru -and -not (Test-Admin)) {
  Stop-WithError 'Bu betik yonetici olarak calismali. sunucu-gorev-kur.bat dosyasina sag tikla > "Yonetici olarak calistir".'
}

# --- Kaldirma ---------------------------------------------------------------
if ($Kaldir) {
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if (-not $t) { Write-Host "  '$TaskName' gorevi yok; yapilacak bir sey yok."; exit 0 }
  if (Confirm-Step "'$TaskName' gorevi durdurulup silinsin mi?") {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host '  Gorev silindi. "Toplu is olarak oturum acma" hakki geri alinmadi;'
    Write-Host '  istersen secpol.msc > Yerel Ilkeler > Kullanici Haklari Atamasi bolumunden kaldir.'
  }
  exit 0
}

# --- 1. Kullanici -------------------------------------------------------------
if (-not $Kullanici) {
  $Kullanici = Read-Host '  Yardimci hangi Windows kullanicisiyla calissin? (bos birakirsan: nerv)'
  if (-not $Kullanici.Trim()) { $Kullanici = 'nerv' }
}
$Kullanici = $Kullanici.Trim()
$account = if ($Kullanici.Contains('\')) { $Kullanici } else { "$env:COMPUTERNAME\$Kullanici" }
$sid = $null
try {
  $sid = (New-Object Security.Principal.NTAccount($account)).Translate([Security.Principal.SecurityIdentifier]).Value
} catch {
  Stop-WithError "'$account' adinda bir kullanici bulunamadi."
}

# --- 2. Yardimci klasoru -------------------------------------------------------
$profileDir = $null
if ($sid) { $profileDir = (Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $sid } | Select-Object -First 1).LocalPath }
if (-not $profileDir) {
  Stop-WithError "'$account' bu bilgisayarda hic oturum acmamis (profil klasoru yok). Once bu kullaniciyla bir kez oturum ac ve kur.bat'i onunla calistir."
  $profileDir = Join-Path 'C:\Users' $Kullanici
}
$helper = Join-Path $profileDir 'AppData\Local\NervPC'
foreach ($f in 'nerv-pc.mjs', 'config.json') {
  if (-not (Test-Path (Join-Path $helper $f))) {
    Stop-WithError "$helper icinde $f yok. Once '$account' kullanicisiyla oturum acip desktop\kur.bat ile yardimciyi kur ve esles."
  }
}

# --- 3. Node.js ----------------------------------------------------------------
$node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) {
  $node = Read-Host '  node.exe bulunamadi. Tam yolunu yaz (or. C:\Program Files\nodejs\node.exe)'
  $node = $node.Trim().Trim('"')
}
if (-not $node -or -not (Test-Path $node)) { Stop-WithError "node.exe bulunamadi: $node" }
if ($node -and $node -like 'C:\Users\*' -and $node -notlike "$profileDir\*") {
  Write-Warning "node.exe baska bir kullanicinin klasorunde ($node). '$account' bunu calistiramayabilir; Node.js'i 'tum kullanicilar icin' (Program Files) kur."
}

# --- 4. Claude Code (bilgi) ------------------------------------------------------
$claudeYerleri = @(
  (Join-Path $profileDir '.local\bin\claude.exe'),
  (Join-Path $profileDir 'AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe')
)
$claude = $claudeYerleri | Where-Object { Test-Path $_ } | Select-Object -First 1
$cfgClaude = $null
try { $cfgClaude = (Get-Content -Raw -Encoding UTF8 (Join-Path $helper 'config.json') | ConvertFrom-Json).claudePath } catch { }
if ($cfgClaude) { Write-Host "  Claude Code: config.json'daki claudePath kullanilacak: $cfgClaude" }
elseif ($claude) { Write-Host "  Claude Code bulundu: $claude" }
else {
  Write-Warning "Claude Code '$account' kullanicisinin bilinen yerlerinde bulunamadi. Kopru icin o kullaniciyla Claude Code'u kur ve bir kez 'claude' yazip giris yap, ya da config.json'a claudePath ekle (KOPRU-KURULUM.md)."
}

# --- Plan -----------------------------------------------------------------------
$servis = Join-Path $helper 'servis.bat'
$startupLnk = Join-Path $profileDir 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\Nerv PC.lnk'
Write-Step 'Yapilacaklar:'
Write-Host "   1. '$account' kullanicisina 'Toplu is olarak oturum acma' (SeBatchLogonRight) hakki verilecek."
Write-Host '      Bu hak, kullanicinin zamanlanmis gorevle oturum acmadan calisabilmesi icindir; yonetici yapmaz.'
Write-Host "   2. servis.bat su klasore kopyalanacak: $helper"
Write-Host "   3. '$TaskName' gorevi kurulacak: bilgisayar acildiktan 1 dk sonra, oturum acilmasa da,"
Write-Host "      '$account' adina, yonetici yetkisi OLMADAN calisir. Kapanirsa 1 dk sonra yeniden denenir."
Write-Host "      Komut: `"$servis`" `"$node`""
Write-Host "   4. Gorev icin '$account' kullanicisinin Windows sifresi sorulacak (gizli; dosyaya yazilmaz)."
if (Test-Path $startupLnk) { Write-Host "   5. Bu kullanicinin Baslangic kisayolu ('Nerv PC') kapatilabilir; sorulacak." }
if ((Get-CimInstance Win32_ComputerSystem).PartOfDomain) {
  Write-Warning 'Bu bilgisayar bir etki alanina (domain) bagli. Etki alani ilkesi kullanici haklarini belirliyorsa buradaki yerel degisiklik ezilebilir.'
}
# Yardimciyi baslatan baska bir zamanlanmis gorev var mi? (or. elle kurulmus "Nerv Kopru") Ikisi birden calismasin.
$digerleri = @(Find-OtherHelperTasks @(Get-ScheduledTask -ErrorAction SilentlyContinue) $TaskName)
if ($digerleri.Count) {
  Write-Host ''
  Write-Warning 'Bu bilgisayarda yardimciyi baslatiyor olabilecek baska zamanlanmis gorev(ler) var:'
  foreach ($g in $digerleri) { Write-Host "     - $($g.TaskPath)$($g.TaskName)  ($($g.State))" }
  Write-Host '  Ikisi birden kurulursa ayni yardimciyi iki gorev baslatir. Genelde bu betigi CALISTIRMAMAN gerekir;'
  Write-Host '  once o gorevi Gorev Zamanlayici''dan kaldir ya da devre disi birak. (Yardimci 1.2.3+ ikinci kopyayi kendisi kapatir.)'
  if (-not $Kuru -and -not (Confirm-Step 'Buna ragmen devam edilsin mi?')) { Write-Host '  Vazgecildi; hicbir sey degismedi.'; exit 0 }
}
if ($Kuru) { Write-Host ''; Write-Host '  Kuru calisma bitti; hicbir sey degismedi.'; exit 0 }
if (-not (Confirm-Step 'Devam edilsin mi?')) { Write-Host '  Vazgecildi; hicbir sey degismedi.'; exit 0 }

# --- 1. Hak ------------------------------------------------------------------------
Write-Step "1/4 'Toplu is olarak oturum acma' hakki..."
$tmp = Join-Path $env:TEMP ('nerv-hak-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
function Get-BatchRight {
  $inf = Join-Path $tmp 'mevcut.inf'
  & secedit.exe /export /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "secedit /export basarisiz (kod $LASTEXITCODE)" }
  $line = Get-Content $inf | Where-Object { $_ -match '^\s*SeBatchLogonRight\s*=' } | Select-Object -First 1
  if (-not $line) { return @() }
  return @(($line -split '=', 2)[1].Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
try {
  $mevcut = Get-BatchRight
  $short = $account.Split('\')[-1]
  if ($mevcut | Where-Object { $_ -ieq "*$sid" -or $_ -ieq $account -or $_ -ieq $short }) {
    Write-Host '  Hak zaten var.'
  } else {
    $yeni = @($mevcut) + "*$sid"
    $cfg = Join-Path $tmp 'yeni.inf'
    @(
      '[Unicode]', 'Unicode=yes',
      '[Version]', 'signature="$CHICAGO$"', 'Revision=1',
      '[Privilege Rights]', ('SeBatchLogonRight = ' + ($yeni -join ','))
    ) | Set-Content -Path $cfg -Encoding Unicode
    & secedit.exe /configure /db (Join-Path $tmp 'hak.sdb') /cfg $cfg /areas USER_RIGHTS /quiet | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "secedit /configure basarisiz (kod $LASTEXITCODE)" }
    if (-not (Get-BatchRight | Where-Object { $_ -ieq "*$sid" })) { throw 'Hak verildi gorunmuyor (etki alani ilkesi ezmis olabilir).' }
    Write-Host '  Hak verildi.'
  }
} catch {
  Write-Host "  HATA: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  Elle vermek icin: secpol.msc > Yerel Ilkeler > Kullanici Haklari Atamasi > "Toplu is olarak oturum ac" > Kullanici ekle.'
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  exit 1
}
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue

# --- 2. servis.bat -------------------------------------------------------------------
Write-Step '2/4 servis.bat kopyalaniyor...'
Copy-Item -Force (Join-Path $PSScriptRoot 'servis.bat') $servis
Write-Host "  $servis"

# --- 3. Gorev ------------------------------------------------------------------------
Write-Step "3/4 '$TaskName' gorevi kuruluyor..."
$action = New-ScheduledTaskAction -Execute $servis -Argument ('"' + $node + '"') -WorkingDirectory $helper
$trigger = New-ScheduledTaskTrigger -AtStartup
$trigger.Delay = 'PT1M'
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$sec = Read-Host "  '$account' kullanicisinin Windows sifresi (gizli)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -User $account -Password $plain -RunLevel Limited -Force | Out-Null
  Write-Host '  Gorev kuruldu.'
} catch {
  Write-Host "  HATA: Gorev kurulamadi: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  Sifre yanlissa betigi yeniden calistir.'
  exit 1
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $plain = $null
  $sec.Dispose()
}

# --- Baslangic kisayolu ---------------------------------------------------------------
if (Test-Path $startupLnk) {
  Write-Host ''
  Write-Host "  '$account' oturum acinca Baslangic klasorundeki 'Nerv PC' kisayolu ikinci bir yardimci baslatir."
  if (Confirm-Step 'Kisayol kapatilsin mi? (silinmez, adi "Nerv PC.lnk.kapali" olur)') {
    Rename-Item -Force $startupLnk 'Nerv PC.lnk.kapali'
    Write-Host '  Kisayol kapatildi.'
  }
}

# --- 4. Baslat ve kontrol ----------------------------------------------------------------
Write-Step '4/4 Kontrol'
if (Confirm-Step 'Gorev simdi baslatilsin mi? (yoksa bir sonraki acilista baslar)') {
  Start-ScheduledTask -TaskName $TaskName
  Start-Sleep -Seconds 10
  $info = Get-ScheduledTaskInfo -TaskName $TaskName
  $r = [int64]$info.LastTaskResult
  $hex = '0x{0:X}' -f $r
  switch ($r) {
    267009 { Write-Host "  Gorev calisiyor ($r / $hex). Nerv > Ayarlar'da makine birkac saniye icinde 'bagli' gorunmeli." -ForegroundColor Green }
    267011 { Write-Host "  Gorev henuz hic baslamadi ($r / $hex). Gorev Zamanlayici'da gecmise bak." -ForegroundColor Yellow }
    default { Write-Host "  Gorevin son sonucu: $r ($hex). Calismiyorsa gunluge bak." -ForegroundColor Yellow }
  }
  $log = Join-Path $helper 'nerv-pc.log'
  if (Test-Path $log) { Write-Host '  Gunlugun son satirlari:'; Get-Content -Encoding UTF8 $log -Tail 5 | ForEach-Object { Write-Host "    $_" } }
}
Write-Host ''
Write-Host '  Bitti. Durdurmak icin o kullanicinin NervPC klasorundeki durdur.bat (gorev bir sonraki acilista yine baslar)'
Write-Host '  ya da Gorev Zamanlayici > Nerv PC Yardimcisi (sunucu) > Sonlandir. Kaldirmak: sunucu-gorev-kur.bat -Kaldir'
exit 0
