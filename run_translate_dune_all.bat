@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   Dune (Tap 1 -> Tap 6) - Dich Tu Dong Song Ngu (Gemini API)
echo ============================================================
echo Se dich lan luot tu Tap 1 (Dune) den Tap 6 (Chapterhouse: Dune).
echo Chuong nao da dich xong se tu dong bo qua, an toan khi tat/mo lai.
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [LOI] Khong tim thay moi truong ao .venv!
    pause
    exit /b 1
)

".venv\Scripts\python.exe" -u "scripts\translate_all_dune.py"

echo.
pause
