@echo off
chcp 65001 >nul
setlocal
title Nerv - Konusarak gelistirme kurulumu
echo.
echo  Nerv'i konusarak gelistirme kurulumu (sunucuda bir kez)
echo  ------------------------------------------------------
echo  Nerv reposu C:\Isler\nerv klasorune indirilir. "Nerv, kendini gelistir: ..."
echo  dediginde Claude Code bu klasorde AYRI BIR DALDA calisir; yayin ve GitHub'a
echo  gonderme yalnizca senin onayinla olur. Sifre/anahtar bu dosyada saklanmaz.
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js bulunamadi. https://nodejs.org adresinden LTS surumunu kur, sonra tekrar calistir.
  pause & exit /b 1
)
where git >nul 2>nul
if errorlevel 1 (
  echo  Git bulunamadi. https://git-scm.com adresinden kur, sonra tekrar calistir.
  pause & exit /b 1
)
if not exist "%LOCALAPPDATA%\NervPC\nerv-pc.mjs" (
  echo  Nerv bilgisayar yardimcisi kurulu degil. Once kur.bat ile kur ve esles.
  pause & exit /b 1
)
if not exist "%LOCALAPPDATA%\NervPC\gelistir.mjs" (
  echo  Yardimci eski. Nerv Ayarlar ^> Yardimciyi guncelle ile 1.2'ye guncelle, sonra tekrar calistir.
  pause & exit /b 1
)

set "REPO=C:\Isler\nerv"
set "URL=https://github.com/adilttk/Adil.git"
set "DAL=claude/project-thread-tamc8l"
if not "%~1"=="" set "DAL=%~1"

echo  [1/4] Repo: %REPO%  (dal: %DAL%)
if exist "%REPO%\.git" (
  echo  Zaten var; son hali cekiliyor.
  git -C "%REPO%" fetch origin "%DAL%" || goto giris
  git -C "%REPO%" checkout "%DAL%" || goto hata
  git -C "%REPO%" pull --ff-only origin "%DAL%" || goto hata
) else (
  if not exist "C:\Isler" mkdir "C:\Isler"
  git clone --branch "%DAL%" "%URL%" "%REPO%" || goto giris
)
echo.
echo  [2/4] Paketler (npm ci) ve testler...
pushd "%REPO%"
call npm ci || goto hata
call npm test || goto hata
popd
echo.
echo  [3/4] Cloudflare girisi (yayin icin). Giris yoksa tarayici acilir: "Allow" de.
pushd "%REPO%"
call npx wrangler whoami >nul 2>&1
if errorlevel 1 call npx wrangler login
popd
echo  GitHub'a gonderme icin: ilk yayinda Git, GitHub girisini kendi penceresinde sorar.
echo  Sifreni buraya, Nerv'e ya da sohbete yazma; yalnizca acilan GitHub/Cloudflare sayfasina.
echo.
echo  [4/4] Yardimciya reponun yeri bildiriliyor (EVET yazman istenecek).
node "%LOCALAPPDATA%\NervPC\nerv-pc.mjs" gelistirme "%REPO%" "%DAL%" || goto hata
echo.
echo  Bitti. Son adimlar:
echo   1) Nerv Ayarlar ^> Bilgisayar ^> bu makine icin "Is modu"nu ac.
echo   2) Yardimciyi yeniden baslat (durdur.bat, sonra baslat.bat).
echo   3) Nerv'e: "Nerv, kendini gelistir: ..." de. Ayrinti: GELISTIRME.md
pause
exit /b 0

:giris
echo.
echo  Repo indirilemedi. GitHub girisi gerekiyorsa acilan pencerede giris yap ve tekrar calistir.
pause & exit /b 1
:hata
echo.
echo  Bir adim olmadi; ustteki hatayi Claude'a goster.
popd 2>nul
pause & exit /b 1
