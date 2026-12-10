@echo off
rem Nerv PC yardimcisi - sunucu modu. Zamanlanmis gorevden (oturum acmadan) calisir.
rem Kuran: sunucu-gorev-kur.bat. Masaustunde baslat.bat kullanilir, bu dosya degil.
rem Kullanim: servis.bat ["node.exe'nin tam yolu"]
rem Cikis kodlari: 0 durduruldu (durdur.bat) - biter; 2 kalici hata (or. anahtar gecersiz) - biter;
rem 3 guncellendi - hemen yeniden baslar; 4 zaten calisiyor - biter; diger - 30 sn sonra yeniden dener.
cd /d "%~dp0"
set "NODE=%~1"
if "%NODE%"=="" set "NODE=node"
set "NERV_PC_SERVIS=1"
:dongu
"%NODE%" nerv-pc.mjs
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" exit /b 0
if "%RC%"=="2" exit /b 2
if "%RC%"=="3" goto dongu
rem 4: bu klasorde baska bir yardimci zaten calisiyor; tekrar denenmez, gorev basariyla biter
if "%RC%"=="4" exit /b 0
rem timeout komutu oturumsuz calismaz (girdi yok); ping ile bekle
ping -n 31 127.0.0.1 >nul
goto dongu
