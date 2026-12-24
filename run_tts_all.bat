@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Tao Giong Doc Tieng Viet (TTS) - Dune 1..6 & GoT 3..5
echo ============================================================
echo Giong doc: NamMinh (Edge Neural) | Concurrency: 6
echo Chuong nao da tao xong se tu dong bo qua (tat mo lai thoai mai).
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [LOI] Khong tim thay moi truong ao .venv!
    pause
    exit /b 1
)

".venv\Scripts\python.exe" -u "scripts\generate_all_tts.py"

echo.
pause
