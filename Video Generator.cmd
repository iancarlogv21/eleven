@echo off
setlocal
cd /d "%~dp0"
title AI Video Generator
where ffmpeg >nul 2>nul || (echo FFmpeg is missing. Install it with:  winget install Gyan.FFmpeg & pause & exit /b 1)
if not exist "backend\.venv\Scripts\python.exe" (
  echo Setting up Python. This happens once.
  python -m venv backend\.venv || (echo Install Python 3.13 first. & pause & exit /b 1)
  backend\.venv\Scripts\python -m pip install -q -r backend\requirements.txt || (pause & exit /b 1)
)
if not exist "frontend\dist\index.html" (
  echo Building the app. This happens once.
  pushd frontend
  call npm ci && call npm run build || (popd & pause & exit /b 1)
  popd
)
cd backend
.venv\Scripts\python setup.py || (pause & exit /b 1)
start "" http://127.0.0.1:5197
echo The app is at http://127.0.0.1:5197. Close this window to stop it.
.venv\Scripts\python -m uvicorn app.main:app --port 5197 --log-level warning
pause
