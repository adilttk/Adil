@echo off
rem Nerv PC yardimcisini sunucuda OTURUM ACMADAN calistirir (zamanlanmis gorev). Istege bagli.
rem Masaustu bilgisayarda gerekmez; orada kur.bat yeter.
rem Yonetici olarak calistir: dosyaya sag tikla > "Yonetici olarak calistir".
rem Secenekler: -Kullanici nerv   -Kaldir   -Kuru (hicbir sey degistirmeden plani gosterir)
chcp 65001 >nul
title Nerv PC Yardimcisi - Sunucu gorevi
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0sunucu-gorev-kur.ps1" %*
set "RC=%ERRORLEVEL%"
pause
exit /b %RC%
