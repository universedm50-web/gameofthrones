@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Xuat Audiobook MP3 (1 file / chuong)
echo ============================================================
echo Dang tao file MP3 + moc thoi gian vao data\audiobook\vi\...
echo.

call ".venv\Scripts\activate.bat"
python -u "scripts\03_build_audio_db.py" --lang vi --voice vi-VN-NamMinhNeural --start-chapter 4 --auto-push --push-every 12

echo.
pause
