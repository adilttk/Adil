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
copy /y "%~dp0baslat.bat" "%DEST%\baslat.bat" >nul
copy /y "%~dp0durdur.bat" "%DEST%\durdur.bat" >nul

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

rem Bilgisayar acilinca kucuk pencerede baslasin; masaustune "Nerv PC Durdur" kisayolu
powershell -NoProfile -Command "$s=New-Object -ComObject WScript.Shell; $l=$s.CreateShortcut([Environment]::GetFolderPath('Startup')+'\Nerv PC.lnk'); $l.TargetPath='%DEST%\baslat.bat'; $l.WorkingDirectory='%DEST%'; $l.WindowStyle=7; $l.Save(); $d=$s.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Nerv PC Durdur.lnk'); $d.TargetPath='%DEST%\durdur.bat'; $d.WorkingDirectory='%DEST%'; $d.Save()"

start "Nerv PC Yardimcisi" /min "%DEST%\baslat.bat"
echo.
echo  Kuruldu. Yardimci kucuk pencerede calisiyor.
echo  Durdurmak icin: masaustundeki "Nerv PC Durdur" ya da pencerede Ctrl+C.
echo  Gunluk: %DEST%\nerv-pc.log
pause
