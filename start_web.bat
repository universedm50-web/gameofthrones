@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================================
echo   A Game of Thrones - Doc Truyen Song Ngu + Edge Neural TTS
echo ============================================================
echo Dang khoi dong server tai: http://127.0.0.1:8000/web/
echo Nhan Ctrl+C trong cua so nay de dung server.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start "" http://127.0.0.1:8000/web/"

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -u "scripts\tts_server.py" --port 8000
) else (
    python -u "scripts\tts_server.py" --port 8000
)

pause
