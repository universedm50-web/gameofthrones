@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Xuat Database MP3 (data\audio\vi\)
echo ============================================================
echo Dang tao file MP3 tinh cho giong Nam Minh (dung ca offline & GitHub Pages)...
echo.

call ".venv\Scripts\activate.bat"
python -u "scripts\03_build_audio_db.py" --lang vi --voice vi-VN-NamMinhNeural --concurrency 4 --start-chapter 4

echo.
pause
