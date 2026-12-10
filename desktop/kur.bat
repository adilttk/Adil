@echo off
chcp 65001 >nul
title Nerv PC Yardimcisi - Kurulum
echo.
echo  Nerv bilgisayar yardimcisi kurulumu
echo  ------------------------------------
echo  Yalnizca izin listesindeki isleri yapar: program/klasor/site acma,
echo  pencere tasima, ses, medya tuslari, ekran kilitleme.
echo  Dosya silme, komut calistirma, yazi yazma, odeme ve sifre isleri KAPALI.
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js bulunamadi. https://nodejs.org adresinden LTS surumunu kur, sonra bu dosyayi tekrar calistir.
  pause
  exit /b 1
)

set "DEST=%LOCALAPPDATA%\NervPC"
if not exist "%DEST%" mkdir "%DEST%"
copy /y "%~dp0nerv-pc.mjs" "%DEST%\nerv-pc.mjs" >nul
copy /y "%~dp0kopru.mjs" "%DEST%\kopru.mjs" >nul
copy /y "%~dp0izin.mjs" "%DEST%\izin.mjs" >nul
copy /y "%~dp0izin-mcp.mjs" "%DEST%\izin-mcp.mjs" >nul
copy /y "%~dp0guncelle.mjs" "%DEST%\guncelle.mjs" >nul
copy /y "%~dp0gelistir.mjs" "%DEST%\gelistir.mjs" >nul
copy /y "%~dp0guncelle.bat" "%DEST%\guncelle.bat" >nul
copy /y "%~dp0baslat.bat" "%DEST%\baslat.bat" >nul
copy /y "%~dp0durdur.bat" "%DEST%\durdur.bat" >nul
copy /y "%~dp0servis.bat" "%DEST%\servis.bat" >nul

set "SERVER=https://nerv.ahmettetik-tr.workers.dev"
if not "%~1"=="" set "SERVER=%~1"
echo  Nerv adresi: %SERVER%
echo  Nerv'de Ayarlar ^> Bilgisayar yardimcisi ^> "Cihaz anahtari olustur" ile anahtari al.
set /p "KEY=Cihaz anahtarini yapistir ve Enter: "
node "%DEST%\nerv-pc.mjs" eslestir "%SERVER%" "%KEY%"
if errorlevel 1 (
  echo  Eslestirme olmadi. Nedeni yukarida yaziyor: adres, anahtar ya da ag.
  pause
  exit /b 1
)

echo.
echo  Claude koprusu (istege bagli)
echo  -----------------------------
echo  "Nerv, Claude'a sor" dediginde soru bu bilgisayardaki Claude Code'a gider.
echo  Claude YALNIZCA asagida secilen klasoru okur; dosya degistiremez, komut calistiramaz.
where claude >nul 2>nul
if errorlevel 1 (
  echo  Claude Code bu bilgisayarda bulunamadi. Kurulum adimlari: KOPRU-KURULUM.md
  echo  Kurduktan sonra bu dosyayi tekrar calistirman yeter.
) else (
  call claude --version
  echo  Giris yapmadiysan bir kez "claude" yazip abonelik hesabinla giris yap.
)
echo  Claude'un calisacagi klasoru sec (yoksa olusturmayi sorar, gecersizse yeniden sorar).
node "%DEST%\nerv-pc.mjs" kopru

echo.
echo  Is modu (istege bagli, yalnizca kendi sunucun/bilgisayarin icin)
echo  Acilirsa Claude calisma klasorunde dosya olusturup duzenler; komut, silme,
echo  gonderme gibi isler her seferinde Nerv ekraninda senin onayini bekler.
set "ISMODU="
set /p "ISMODU=Is modunu simdi acmak ister misin? (E/H): "
if /i "%ISMODU:~0,1%"=="E" node "%DEST%\nerv-pc.mjs" is-modu ac

rem Bilgisayar acilinca kucuk pencerede baslasin; masaustune "Nerv PC Durdur" kisayolu
powershell -NoProfile -Command "$s=New-Object -ComObject WScript.Shell; $l=$s.CreateShortcut([Environment]::GetFolderPath('Startup')+'\Nerv PC.lnk'); $l.TargetPath='%DEST%\baslat.bat'; $l.WorkingDirectory='%DEST%'; $l.WindowStyle=7; $l.Save(); $d=$s.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Nerv PC Durdur.lnk'); $d.TargetPath='%DEST%\durdur.bat'; $d.WorkingDirectory='%DEST%'; $d.Save()"

start "Nerv PC Yardimcisi" /min "%DEST%\baslat.bat"
echo.
echo  Kuruldu. Yardimci kucuk pencerede calisiyor.
echo  Durdurmak icin: masaustundeki "Nerv PC Durdur" ya da pencerede Ctrl+C.
echo  Gunluk: %DEST%\nerv-pc.log
pause
