@echo off
chcp 65001 >nul
title Nerv PC Yardimcisi - Guncelle
rem Yardimciyi Nerv'in kendi sitesinden gunceller. Her dosya SHA-256 ile dogrulanir;
rem biri bile tutmazsa hicbir dosya degismez. Eski dosyalar NervPC\onceki klasorune yedeklenir.
rem Kullanim: guncelle.bat  (ya da: guncelle.bat https://nerv-adresin)
set "DEST=%LOCALAPPDATA%\NervPC"
set "SERVER=https://nerv.ahmettetik-tr.workers.dev"
if not "%~1"=="" set "SERVER=%~1"

where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js bulunamadi. Once https://nodejs.org adresinden LTS surumunu kur.
  pause
  exit /b 1
)
if not exist "%DEST%\config.json" (
  echo  Yardimci bu bilgisayarda kurulu degil. Once kur.bat ile kur ve esles.
  pause
  exit /b 1
)

echo  [1/3] Calisan yardimci durduruluyor...
echo durdur> "%DEST%\DURDUR"
timeout /t 5 /nobreak >nul

echo  [2/3] Dosyalar %SERVER% adresinden indirilip dogrulaniyor...
set "TMPG=%TEMP%\nerv-guncelle-%RANDOM%.mjs"
curl.exe -fsSL -o "%TMPG%" "%SERVER%/yardimci/guncelle.mjs"
if errorlevel 1 (
  echo  Indirilemedi: internet baglantisini ya da Nerv adresini kontrol et.
  del "%DEST%\DURDUR" >nul 2>nul
  start "Nerv PC Yardimcisi" /min "%DEST%\baslat.bat"
  pause
  exit /b 1
)
set "NERV_PC_DIR=%DEST%"
node "%TMPG%" "%SERVER%"
set "RC=%ERRORLEVEL%"
del "%TMPG%" >nul 2>nul
if not "%RC%"=="0" (
  echo  Guncelleme yapilmadi; eski surum calismaya devam ediyor.
)

echo  [3/3] Yardimci yeniden baslatiliyor...
del "%DEST%\DURDUR" >nul 2>nul
start "Nerv PC Yardimcisi" /min "%DEST%\baslat.bat"
echo.
echo  Bitti. Nerv Ayarlar ^> Bilgisayar yardimcisi bolumunde surum numarasini gorebilirsin.
pause
