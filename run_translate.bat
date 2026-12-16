@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Dich Tu Dong Song Ngu (Gemini API)
echo ============================================================
echo Dang kich hoat moi truong ao .venv va chay 02_translate.py --all...
echo.

if not exist ".venv\Scripts\activate.bat" (
    echo [LOI] Khong tim thay moi truong ao .venv!
    pause
    exit /b 1
)

call ".venv\Scripts\activate.bat"
python -u "scripts\02_translate.py" --all

echo.
echo ============================================================
echo   Da ket thuc phien dich (hoac da luu tien do .partial.json).
echo ============================================================
pause
