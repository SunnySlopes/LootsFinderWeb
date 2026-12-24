param(
  [string]$Emsdk = $env:EMSDK,
  [string]$Cmake = $env:CMAKE,
  [string]$Ninja = $env:NINJA
)
# Rebuild wasm-native -> wasm/aio_engine.js with Emscripten, then embed the
# generated .wasm binary into that classic browser script as a data URL.
# Requirements (build time only): Python 3 + emsdk (activate a recent release),
# CMake >= 3.20, Ninja and Node.js. Running the page needs none of these.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

if (-not $Emsdk) {
  foreach ($candidate in @("$env:USERPROFILE\emsdk", 'C:\emsdk', "$env:LOCALAPPDATA\emsdk")) {
    if (Test-Path -LiteralPath (Join-Path $candidate 'upstream\emscripten\emcc.py')) { $Emsdk = $candidate; break }
  }
}
if (-not $Emsdk -or -not (Test-Path -LiteralPath (Join-Path $Emsdk 'upstream\emscripten\emcc.py'))) {
  throw 'Emscripten SDK not found. Install/activate emsdk, or pass -Emsdk <path> / set EMSDK.'
}
$env:EMSDK = $Emsdk
if (-not $env:EM_CONFIG) {
  $config = Join-Path $Emsdk '.emscripten'
  if (-not (Test-Path -LiteralPath $config)) { throw "Missing $config. Run emsdk activate latest first." }
  $env:EM_CONFIG = $config
}
if (-not $Cmake) {
  $cmd = Get-Command cmake -ErrorAction SilentlyContinue
  if ($cmd) { $Cmake = $cmd.Source } elseif (Test-Path -LiteralPath 'C:\msys64\ucrt64\bin\cmake.exe') { $Cmake = 'C:\msys64\ucrt64\bin\cmake.exe' }
}
if (-not $Ninja) {
  $cmd = Get-Command ninja -ErrorAction SilentlyContinue
  if ($cmd) { $Ninja = $cmd.Source } elseif (Test-Path -LiteralPath 'C:\msys64\ucrt64\bin\ninja.exe') { $Ninja = 'C:\msys64\ucrt64\bin\ninja.exe' }
}
if (-not $Cmake -or -not $Ninja) { throw 'CMake and Ninja are required to build the WASM engine.' }

$toolchain = Join-Path $Emsdk 'upstream\emscripten\cmake\Modules\Platform\Emscripten.cmake'
$source = Join-Path $root 'wasm-native\native'
$build = Join-Path $env:TEMP 'loots-finder-wasm-build'
$out = Join-Path $root 'wasm'

& $Cmake -S $source -B $build -G Ninja "-DCMAKE_TOOLCHAIN_FILE=$toolchain" "-DCMAKE_MAKE_PROGRAM=$Ninja" -DCMAKE_BUILD_TYPE=Release
if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed.' }
& $Cmake --build $build --parallel 8
if ($LASTEXITCODE -ne 0) { throw 'WASM build failed.' }
New-Item -ItemType Directory -Force -Path $out | Out-Null
Copy-Item -Force -LiteralPath (Join-Path $build 'aio_engine.js'), (Join-Path $build 'aio_engine.wasm') -Destination $out
& node (Join-Path $root 'scripts\embed-wasm.mjs') $out
if ($LASTEXITCODE -ne 0) { throw 'WASM embedding failed.' }
Get-ChildItem -File -LiteralPath $out | Select-Object Name, Length
Write-Output "Single-file WASM engine staged to $out"
