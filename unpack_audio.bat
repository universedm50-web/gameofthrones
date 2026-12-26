@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Giai nen file giong doc (audio-*.zip) tu Downloads vao Web
echo ============================================================
echo.

".venv\Scripts\python.exe" "scripts\unpack_audio_zips.py"

echo.
pause
