# Third-party notices

Loots Finder Web is a GPL-3.0-only derivative of **Loots Finder 1.0.0** by SunnySlopes and upstream contributors. The original [`LICENSE`](LICENSE) is retained verbatim.

## Runtime assets at the repository root

| Component | Location | Source / license notes |
| --- | --- | --- |
| Frontend JavaScript | `assets/index-D-WD1BTM.js` (209,808 bytes) | Rebuilt as a single classic script from the modified `upstream/src` tree (map display fixes, responsive mobile panels, touch gestures, player-focused About and loot guide, embedded data-URL map icons, Edge enhanced-security timing probe and 10-second notice). GPL-3.0-only. SHA-256 `80f53ba44c03ed4d8fd9f151719bcbaab3dfc773732d5738cebef46407fe4588`. |
| Frontend CSS | `assets/index-UMaWZurJ.css` (42,489 bytes) | Upstream stylesheet extended with the mobile/touch responsive rules, Toy safe-area insets, and the top-center, compositor-timed single-line Edge warning style. GPL-3.0-only. SHA-256 `a85088e91c0d6a99d01657698bb7cc6802841a0dc808eab6439ada67cfbdbd59`. |
| Icons and logo | `icons/`, `icon.png` | Copied from the original build output; authorship remains with upstream. The structure icons are also embedded in the built frontend script so file:// canvases stay origin-clean. |
| WebAssembly engine | `wasm/aio_engine.js` (3,049,994 bytes) | Single-file browser script generated from Emscripten 7.0.5 output by `scripts/embed-wasm.mjs`. It embeds the 2,267,280-byte WASM binary (SHA-256 `3996f6129ad7e1a2beb0153b85e334b8e9629740b42524fee4ab71b87e011973`) as an `application/wasm` base64 data URL inside the raw glue (26,952 bytes, SHA-256 `41c0345af27a2ddafec1a9d8d0e4355f77df93e385fc625e3ae88f23e3363204`). The deployed single-file script's SHA-256 is `5b01a09d7d24dc37fc87b682e953e0450485bbfb8687b10e884c7aaa2361cba1`. Initial linear memory is 32 MiB and may grow, so Toy preview iframes can instantiate the engine without reserving 256 MiB up front. Contains GPL-3.0-only cubiomes/loots engine code plus Emscripten runtime/musl/libc++ code under their compatible permissive licenses. |

The deployed page loads the official Bilibili Toy JS SDK (`https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js`) only to read App container safe-area insets. Map calculations stay local and send no seed, coordinate, or session data.

## Upstream engine sources and modifications

`wasm-native/` contains the source derived from the adjacent original Loots Finder project: the native addon / C ABI layer (`native/`), cubiomes (Cubitect, xpple and contributors; see `wasm-native/tools/cubiomes/LICENSE`), and LootsFinder/loots by SunnySlopes and contributors. These sources remain under their upstream licenses (project code GPL-3.0-only; cubiomes per its own license file). Modifications for WebAssembly are GPL-3.0-only-compatible and include:

- `native/map_service.cpp`, `native/terrain_map.cpp`: inline single-thread tile execution under `__EMSCRIPTEN__` (no pthread/SharedArrayBuffer requirement).
- `native/CMakeLists.txt`: Emscripten build definition, global `-fexceptions`, `aio_call`/`aio_free` exports and no-entry module settings.
- `native/terrain_map.cpp`: call cubiomes' renamed `cubiomes_lerp` helper because Emscripten libc++ has no global `::lerp`.
- `tools/loots/src/loot/loot.cpp`, `src/worldgen/terrain.cpp`, `src/worldgen/overwrites.cpp`: explicit standard headers required by libc++ (`<cstdlib>`, `<bit>`, remove `<math.h>` include-order conflict).
- `tools/loots/src/loot/loot.cpp` was already locally modified upstream; the copied layout includes the current working tree.

Emscripten and its runtime libraries are distributed under the MIT/NCSA and other permissive licenses; the SDK license text is included at [`licenses/EMSCRIPTEN_LICENSE.txt`](licenses/EMSCRIPTEN_LICENSE.txt). Emscripten is used only to build; it is not required to serve the page.

## Frontend source and fixes

`upstream/src/` is the upstream-derived slim frontend tree. Its `map.ts` includes the applicable fixes from the updated map source: coarse-underlay retention/prefetch/cache/priority around zoom changes, deep-zoom stronghold portal lookup/culling/leader-line/icon rendering. It does not import the unrelated search-seed modules of the larger All-In-One tree. `asset-url.ts` imports the root `icons/*.png` files as embedded data URLs. The compiled frontend under `assets/` is built from this modified source and is therefore a modified upstream frontend under GPL-3.0-only.

The same frontend tree now also includes the mobile adaptation: responsive bottom-sheet navigation and safe-area CSS in `upstream/src/style.css`, drawer/ARIA state in `upstream/src/main.ts`, one-finger pan / two-finger pinch / double-tap zoom in `upstream/src/map.ts`, and updated About/mobile labels in both locale catalogs. `upstream/src/edge-security.ts` and the warning extension in `dialog.ts`/`style.css`/`main.ts` add the Edge-only probe and non-blocking notice. The rebuilt JavaScript/CSS above come from that modified tree and remain GPL-3.0-only.

## Newly written project files

The following are original additions distributed under GPL-3.0-only:

- `web-bridge.js`, `aio-worker.js`
- `scripts/build-web.mjs`, `scripts/build-wasm.ps1`, `scripts/embed-wasm.mjs`, `scripts/serve-static.mjs`
- `wasm-native/native/CMakeLists.txt` and the WASM compatibility edits listed above
- `upstream/src/edge-security.ts`
- `tests/wasm-engine.mjs`, `tests/wasm-engine.test.mjs`, `tests/static-site.test.mjs`, `tests/edge-security.test.mjs`, `tests/edge-security.e2e.mjs`, `tests/fixtures/native-engine-v1.json` (golden digests generated from the original native engine), `tests/firefox.mjs`, `tests/browser.e2e.mjs`, `tests/map-fixes.e2e.mjs`, `tests/file-open.e2e.mjs`, `tests/firefox-file.e2e.mjs`
- `start.cmd`, `open.bat`, `open-firefox.bat`, `open.sh`, `package.json`, `.gitignore`, `README.md`, `README.en.md`, this notice

## Browser compatibility note

Firefox and the Firefox logo are trademarks of the Mozilla Foundation. Google Chrome and Microsoft Edge are trademarks of their respective owners. Installed test browsers are used only for optional local verification and are not redistributed. Firefox automation uses its built-in Marionette protocol; the optional Chromium checks use the installed browser's headless DevTools protocol. No Playwright, Puppeteer, Selenium, or bundled browser is required.
