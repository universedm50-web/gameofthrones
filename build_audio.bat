@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Xuat Audiobook MP3 OFFLINE (Piper TTS)
echo ============================================================
echo Chay 100%% offline tren CPU, khong bao gio loi mang hay bi chan!
echo.

call ".venv\Scripts\activate.bat"
python -u "scripts\03_build_audio_db.py" --lang vi --start-chapter 1 --bitrate 32k --auto-push --push-every 10

echo.
pause
