@echo off
cd /d "%~dp0"
node nerv-pc.mjs durdur
timeout /t 3 >nul
