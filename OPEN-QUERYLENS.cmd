@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12+ or 24+ from https://nodejs.org first.
  pause
  exit /b 1
)
if not exist node_modules\vite\bin\vite.js (
  echo Installing dependencies from package-lock.json...
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
if not exist dist\index.html (
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Opening the local QueryLens build. Close this window to stop its server.
call npm run preview -- --open
pause
