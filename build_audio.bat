@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Tai san Database MP3 (Nam Minh VI)
echo ============================================================
echo Dang tao file MP3 vao data\tts_cache\ de nghe lien tuc 0ms...
echo.

call ".venv\Scripts\activate.bat"
python -u "scripts\03_build_audio_db.py" --lang vi --voice vi-VN-NamMinhNeural --concurrency 6 --start-chapter 4

echo.
pause
