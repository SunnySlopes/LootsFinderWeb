# Third-party notices

Loots Finder Web is a GPL-3.0-only derivative of **Loots Finder 1.0.0** by SunnySlopes and upstream contributors. The original [`LICENSE`](LICENSE) is retained verbatim.

## Runtime assets deployed in `web/`

| Component | Location | Source / license notes |
| --- | --- | --- |
| Frontend JavaScript | `web/assets/index-Cp9cO5Xw.js` | Rebuilt from the modified `upstream/src` tree (map display fixes, responsive mobile panels, touch gestures, player-focused About and loot guide). GPL-3.0-only. SHA-256 `5ef7f4067fffcf17ebce9f8bbbb470709df4e3b02544eb8490bccd9bb910b464`. |
| Frontend CSS | `web/assets/index-Dz3HGjo_.css` | Upstream stylesheet extended with the mobile/touch responsive rules. GPL-3.0-only. SHA-256 `1d2425fea42bee1159f5f6cdffc952c5d2d29abb69550eff82f138f76777d9aa`. |
| Icons and logo | `web/icons/`, `web/icon.png` | Copied from the original build output; authorship remains with upstream. |
| WebAssembly engine | `web/wasm/aio_engine.wasm` (2,267,280 bytes), `web/wasm/aio_engine.js` (26,952 bytes) | Compiled for this project from `wasm-native` using Emscripten 7.0.5. Contains GPL-3.0-only cubiomes/loots engine code plus Emscripten runtime/musl/libc++ code under their compatible permissive licenses. WASM SHA-256 `7c4faabc29bf81bea985230a8f73ae173ef3b9f9b5edce5b707a5d122188fd5c`; glue SHA-256 `41c0345af27a2ddafec1a9d8d0e4355f77df93e385fc625e3ae88f23e3363204`. |

The deployed page makes no external network requests for data or code.

## Upstream engine sources and modifications

`wasm-native/` contains the source derived from the adjacent original Loots Finder project: the native addon / C ABI layer (`native/`), cubiomes (Cubitect, xpple and contributors; see `wasm-native/tools/cubiomes/LICENSE`), and LootsFinder/loots by SunnySlopes and contributors. These sources remain under their upstream licenses (project code GPL-3.0-only; cubiomes per its own license file). Modifications for WebAssembly are GPL-3.0-only-compatible and include:

- `native/map_service.cpp`, `native/terrain_map.cpp`: inline single-thread tile execution under `__EMSCRIPTEN__` (no pthread/SharedArrayBuffer requirement).
- `native/CMakeLists.txt`: Emscripten build definition, global `-fexceptions`, `aio_call`/`aio_free` exports and no-entry module settings.
- `native/terrain_map.cpp`: call cubiomes' renamed `cubiomes_lerp` helper because Emscripten libc++ has no global `::lerp`.
- `tools/loots/src/loot/loot.cpp`, `src/worldgen/terrain.cpp`, `src/worldgen/overwrites.cpp`: explicit standard headers required by libc++ (`<cstdlib>`, `<bit>`, remove `<math.h>` include-order conflict).
- `tools/loots/src/loot/loot.cpp` was already locally modified upstream; the copied layout includes the current working tree.

Emscripten and its runtime libraries are distributed under the MIT/NCSA and other permissive licenses; the SDK license text is included at [`licenses/EMSCRIPTEN_LICENSE.txt`](licenses/EMSCRIPTEN_LICENSE.txt). Emscripten is used only to build; it is not required to serve the page.

## Frontend source and fixes

`upstream/src/` is the upstream-derived slim frontend tree. Its `map.ts` includes the applicable fixes from the updated map source: coarse-underlay retention/prefetch/cache/priority around zoom changes, deep-zoom stronghold portal lookup/culling/leader-line/icon rendering. It does not import the unrelated search-seed modules of the larger All-In-One tree. The compiled frontend under `web/assets/` is built from this modified source and is therefore a modified upstream frontend under GPL-3.0-only.

The same frontend tree now also includes the mobile adaptation: responsive bottom-sheet navigation and safe-area CSS in `upstream/src/style.css`, drawer/ARIA state in `upstream/src/main.ts`, one-finger pan / two-finger pinch / double-tap zoom in `upstream/src/map.ts`, and updated About/mobile labels in both locale catalogs. The rebuilt JavaScript/CSS above come from that modified tree and remain GPL-3.0-only.

## Newly written project files

The following are original additions distributed under GPL-3.0-only:

- `web/web-bridge.js`, `web/aio-worker.js`
- `scripts/build-web.mjs`, `scripts/build-wasm.ps1`, `scripts/serve-static.mjs`
- `wasm-native/native/CMakeLists.txt` and the WASM compatibility edits listed above
- `tests/wasm-engine.mjs`, `tests/wasm-engine.test.mjs`, `tests/fixtures/native-engine-v1.json` (golden digests generated from the original native engine), `tests/firefox.mjs`, `tests/browser.e2e.mjs`, `tests/map-fixes.e2e.mjs`
- `start.cmd`, `package.json`, `.gitignore`, `README.md`, `README.en.md`, this notice

## Browser compatibility note

Firefox and the Firefox logo are trademarks of the Mozilla Foundation. Firefox is used only as an installed test browser; it is not redistributed. Test automation uses Firefox's built-in Marionette protocol and does not require Playwright, Puppeteer, Selenium or Chrome.
