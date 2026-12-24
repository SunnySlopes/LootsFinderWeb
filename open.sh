#!/usr/bin/env bash
# Open the root index.html directly (file://, main-thread WASM) on macOS / Linux.
set -euo pipefail
cd "$(dirname "$0")"
if command -v open >/dev/null 2>&1; then
  open index.html
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open index.html
else
  echo "Open index.html manually in your browser."
fi
