@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Tao san file giong doc Tieng Viet
echo ============================================================
echo Giong doc: NamMinh (Edge Neural)
echo Chuong nao da tao xong se duoc tu dong bo qua (co the tat mo lai bat cu luc nao).
echo Nhan Ctrl+C de tam dung.
echo.

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" "scripts\04_generate_tts.py" --all --voice vi-VN-NamMinhNeural --concurrency 6 --push-every 5
) else (
    python "scripts\04_generate_tts.py" --all --voice vi-VN-NamMinhNeural --concurrency 6 --push-every 5
)

echo.
pause
