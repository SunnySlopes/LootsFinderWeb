@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is optional here: it only runs the local static preview.
  echo In production, upload the web\ folder to any static web host - no Node.js is needed there.
  pause
  exit /b 1
)

if not exist "web\index.html" (
  echo Missing web\index.html
  pause
  exit /b 1
)
if not exist "web\wasm\aio_engine.wasm" (
  echo Missing web\wasm\aio_engine.wasm
  pause
  exit /b 1
)

node scripts\serve-static.mjs --open %*
if errorlevel 1 pause
endlocal
