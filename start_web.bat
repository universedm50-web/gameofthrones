@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Ung dung Doc Truyen Song Ngu
echo ============================================================
echo Dang khoi dong local web server tai: http://127.0.0.1:8000/web/
echo Nhan Ctrl+C trong cua so nay de dung server.
echo.

start "" /b cmd /c "timeout /t 1 /nobreak >nul && start "" http://127.0.0.1:8000/web/"

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -m http.server 8000 --bind 127.0.0.1
) else (
    python -m http.server 8000 --bind 127.0.0.1
)

pause
