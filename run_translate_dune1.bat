@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Dune (Tap 1) - Dich Tu Dong Song Ngu (Gemini API)
echo ============================================================
echo Dang kich hoat moi truong ao .venv va dich Dune Tap 1...
echo Chuong nao da dich xong se tu dong bo qua (co the tat mo lai bat cu luc nao).
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [LOI] Khong tim thay moi truong ao .venv!
    pause
    exit /b 1
)

".venv\Scripts\python.exe" -u "scripts\02_translate.py" --all --en-dir "data\books\dune1\en" --out-dir "data\books\dune1\bilingual" --glossary "scripts\glossary_dune.json" --book-title "Dune" --model "gemini-3.5-flash-lite" --delay 3

echo.
echo Dang tao trang tinh Tieng Viet (web\vi_dune1)...
".venv\Scripts\python.exe" "scripts\03_build_static_vi.py" --bilingual-dir "data\books\dune1\bilingual" --out-dir "web\vi_dune1" --book-title "Dune"

echo.
echo ============================================================
echo   Da ket thuc phien dich Dune Tap 1 (hoac da luu tien do .partial.json).
echo ============================================================
pause
