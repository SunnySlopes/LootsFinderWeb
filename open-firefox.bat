@echo off
rem Open the root index.html in Firefox (file://, main-thread WASM).
setlocal
set "SITE=%~dp0index.html"
set "FF=%ProgramFiles%\Mozilla Firefox\firefox.exe"
if not exist "%FF%" set "FF=%ProgramFiles(x86)%\Mozilla Firefox\firefox.exe"
if not exist "%FF%" (
  echo Firefox was not found. Opening index.html with the default browser...
  start "" "%SITE%"
  exit /b 0
)
start "" "%FF%" "%SITE%"
