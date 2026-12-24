# Loots Finder Web

[简体中文](README.md) | English

Loots Finder Web is a seed-map tool for Minecraft: Java Edition, available in desktop and mobile browsers. Enter a world seed and game version to explore biomes and structure locations across the Overworld, Nether, and End, filter for specific loot, and save or share your current map session.

It is a **pure static website with no backend**: the repository-root [`index.html`](index.html) is the complete app, not a redirect. The interface, map calculations, and saved state all run in your browser. Open the root `index.html` directly, or deploy the same files to any static host.

## Quick Start

### Open the root index.html directly

- **Windows:** double-click [`index.html`](index.html), or [`open.bat`](open.bat) to use the default browser. Double-click [`open-firefox.bat`](open-firefox.bat) to explicitly open it in Firefox.
- **macOS / Linux:** open [`index.html`](index.html) or run `./open.sh`.
- No client, Node.js, Java, local backend, or network download is required. When opened directly through `file://`, the engine runs on the page's main thread (single-threaded); modern Chrome, Edge, and Firefox can run it.

The WASM binary is embedded in [`wasm/aio_engine.js`](wasm/aio_engine.js), and map icons are embedded in the frontend script. Direct opening therefore avoids `file://` restrictions on external ES modules and Workers, and keeps the canvas origin-clean. The first visit parses about 3 MB of script and normally paints the map within a second or two.

**Microsoft Edge enhanced-security notice:** When Edge's "Enhance your security on the web" is on, it disables the JIT and runs WebAssembly through an interpreter, which can turn a few-second map load into one or two minutes. On startup in Edge, the page runs a tiny WASM benchmark to detect this mode. When detected, a single-line notice pops up at the top center and fades away automatically after **10 seconds**; it is never shown in other browsers or in normal Edge. The fade runs on the compositor timeline even while the main thread is blocked waiting for the interpreter. If you see it, turn off Edge enhanced security or switch to Firefox/Chrome.

### Preview over local HTTP (engine in a background Worker)

```powershell
npm start                  # start and open http://127.0.0.1:4173/
npm run serve              # start the server only
npm run serve -- --port 4180 --no-open
```

You can also double-click [`start.cmd`](start.cmd), or use any static file server rooted at the repository, such as `python -m http.server 4173`. Node.js is optional and used here only for the local preview; production hosting does not need it.

Over HTTP(S), the page uses the Web Worker in [`aio-worker.js`](aio-worker.js). WASM still computes single-threaded inside one Worker, but heavy terrain and loot work no longer blocks UI interaction. If the browser cannot create a Worker, the page automatically falls back to the main-thread engine instead of failing.

### Deploy to a static host / GitHub Pages

Upload these runtime files from the repository root, keeping their relative paths, to Nginx, Apache, Caddy, GitHub Pages, Cloudflare Pages, Netlify, object storage, or any other static host. Visiting the site root then opens the app directly:

```text
index.html
web-bridge.js
aio-worker.js
assets/          # hashed UI script and stylesheet
wasm/            # single-file engine script with embedded WASM
icons/           # source structure icons (also embedded in the frontend script)
icon.png
```

Hosting notes:

- Keep these files together and preserve relative paths at a domain or subpath root. Assets resolve from the page directory, so project sites such as `https://username.github.io/repository/` also work.
- Serve `.js` as JavaScript. Over HTTP, `wasm/aio_engine.js` instantiates its embedded `data:application/wasm` payload itself; there is no separate `.wasm` file to upload or configure.
- No COOP, COEP, SharedArrayBuffer, special headers, `/api`, database, or remote compute is required.

If GitHub Pages publishes the root of `main`, the root [`index.html`](index.html) is now the app itself; no legacy `web/` folder or redirect is needed. The bundled **Deploy GitHub Pages** workflow likewise uploads the repository root as the site.

## Using the App

1. **Choose a world.** On the left, select the game version, enter a world seed, and choose a dimension and sample Y. Options such as Large Biomes and Coordinate grid live here as well.
2. **Explore the map.** Drag to pan, and use the mouse wheel or the `+` / `−` buttons at the top right to zoom. The coordinate bar on the right can jump to an X/Z position or parse pasted `/tp` and `(x, z)` text.
3. **Turn on layers.** Structure and terrain toggles are grouped by Overworld, Nether, and End. Checked features appear as map icons. Some underground features only appear once you zoom in far enough.
4. **View terrain.** Zoom to 1 block = 1 pixel, then enable terrain to see surface height and cave layers. Terrain shading takes more work to calculate than the biome map, so it may load more slowly.
5. **Find loot.** After zooming in, enable the loot layer and optionally filter by miscellaneous items, templates, music discs, or pottery sherds. Chests or blocks containing matching loot are marked; click a structure or marker for details.
6. **Customize colors.** Use the palette on the right to filter biomes, edit individual biome colors, group biomes by continentalness or temperature, or reset/dim all colors.
7. **Save and move your work.** Your world, view, theme, and layer settings are saved automatically. Use Export session for a backup or to share your state, and Import session on another browser or device. Custom color palettes can be exported and imported separately.

### Phones and Tablets

On narrow screens the map fills the workspace, with **Map**, **Settings**, and **Colors** tabs in the top bar:

- Tap **Settings** or **Colors** to open that panel as a bottom sheet. Close it with the `×` in its top-right corner, the dimmed backdrop, or the **Map** tab.
- **Drag with one finger** to pan, **pinch with two fingers** to zoom, or **double-tap** to zoom in by 2×. The `+` and `−` buttons at the top right also work.
- After entering coordinates in the **Colors** panel, tap **Go** to jump there; the sheet closes automatically to reveal the map.
- Touch controls, inputs, and color swatches are enlarged for fingers, and the layout accounts for screen rotation and notches/gesture-bar safe areas. Inside the Bilibili App, the page reads `safeArea` from the Toy SDK and insets the top and bottom so the capsule buttons do not cover the toolbar. The publish-page phone preview cannot call those App APIs, so the page reserves the preview frame's top capsule band itself.

## Data and Privacy

- All map, structure, and loot calculations run in your browser. No server receives your seed, coordinates, or session contents. The page loads the Bilibili Toy JS SDK only to read the App container safe area; map data is not sent out.
- Autosave uses local storage for the current site (or current `file://` page when opened directly) in the current browser. It does not sync across browsers, devices, or after you clear site data; export a session file first if you want to keep or move it.
- Export downloads a JSON or `.colormap` file through the browser. Import reads a local file through the file picker.

## Frequently Asked Questions

**Firefox shows the local file path in the address bar, but the tab is still "New Tab" or blank.**

This usually means the address was entered but not submitted yet. Press **Enter**, or click **Visit** in the address-bar suggestion, and the page loads. You can also double-click [`open-firefox.bat`](open-firefox.bat), which passes the root `index.html` explicitly to Firefox. Verified in Firefox 162 with a normal user profile: the full UI, map, and icons display after submitting the address, and F5 reloads it normally.

**The page is blank or fails to load after I double-click index.html.**

Make sure you opened the repository-root [`index.html`](index.html) and that `web-bridge.js`, `assets/`, `wasm/aio_engine.js`, and the other runtime files remain beside it in their original relative locations. Do not copy `index.html` elsewhere by itself. If a managed browser blocks local files or local storage, use `npm start` / [`start.cmd`](start.cmd) to open the app over loopback HTTP instead.

**How is direct opening different from HTTP?**

It is the same single-threaded WASM engine. Under `file://`, Chrome does not let the page start an external Worker, so the bridge runs the engine on the page's main thread. Biome maps, seed changes, and session saving all work; only heavy terrain work may briefly occupy the main thread. Under HTTP, the engine lives in a dedicated Worker and the UI remains responsive. The diagnostic `window.__AIO_WASM__.transport` reports `main-thread-wasm` or `web-worker-wasm`.

**Edge is extremely slow and shows a "Microsoft Edge enhanced security detected" notice at the top center.**

Edge enhanced security is running the WebAssembly engine through an interpreter; files are not missing. Turn that mode off as the notice suggests or switch browsers. The probe result is also recorded in `window.__AIO_EDGE_SECURITY__` (`likelyEnhancedSecurity`, `wasmMs`, `jsMs`, and related fields) for troubleshooting, and the notice never blocks page interaction.

**Why can't I find some layer toggles?**

Some layers only appear when zoomed in far enough. Terrain overlay requires 1:1 zoom; loot-layer and detailed marker options appear after you zoom in closer.

**Why is terrain slower than the biome map?**

The WebAssembly engine runs single-threaded and requires no special cross-origin isolation headers. Terrain computes many elevation and cave values, so the first view takes longer than flat biome colors. Previously rendered tiles are cached in the page.

**Does my session sync to other devices?**

No. Autosave is local to the current browser and site. Export and import a session file to move your work.

**Does it support Bedrock Edition?**

No. It targets seed and structure generation in Minecraft: Java Edition 1.18.2–26.4. Known precision limits of the original engine for certain loot positions and contents also apply here.

## How It Works

- The root [`index.html`](index.html) loads classic scripts (not an ES module) and a separate stylesheet. It needs no redirect, server-side rendering, or build step to use.
- The map interface is based on the original Loots Finder frontend and retains its themes, Chinese/English switch, desktop three-column layout, mobile bottom sheets, and mouse/touch controls.
- World and loot calculations come from the original `cubiomes + loots` C/C++ engine compiled to WebAssembly. At runtime its 2,267,280-byte WASM binary is embedded as base64 in [`wasm/aio_engine.js`](wasm/aio_engine.js), with no `fetch` or extra `.wasm` file.
- [`web-bridge.js`](web-bridge.js) exposes one RPC contract. Over HTTP(S) it forwards to a dedicated WASM instance inside [`aio-worker.js`](aio-worker.js); under `file://`, or if Worker creation fails, it automatically switches to the same WASM in the page's main thread and executes requests in order.
- [`upstream/src/edge-security.ts`](upstream/src/edge-security.ts) runs only under Microsoft Edge's User-Agent: a tiny embedded WASM benchmark (a 30-million-iteration integer loop) is timed against the equivalent JavaScript loop. When WASM is clearly slower in absolute terms and its WASM/JS duration ratio falls in the interpreter-mode band, enhanced security is detected and a single-line `role="status"` warning appears at the top center and fades away automatically after 10 seconds.
- Structure icons are imported as data URLs through Vite's `?inline` support. Drawing them under `file://` keeps the map canvas origin-clean, so pixel reads and screenshots remain available.
- The site contains no local backend or native executables. Optional Node scripts provide local preview, frontend/WASM rebuilding, and tests only.

## Development and Rebuilding

These steps are only needed when changing the frontend or engine source. They are not needed to open, deploy, or use the site.

```powershell
# Install development dependencies (Vite, TypeScript)
npm install --include=dev

# Frontend: build upstream/src into root assets/ and update hashed filenames in root index.html
npm run build:web

# WASM engine: build wasm-native, then embed it into the single file wasm/aio_engine.js
# Requires an activated Emscripten SDK, plus CMake, Ninja, and Node.js
$env:EMSDK = 'C:\path\to\emsdk'; $env:EM_CONFIG = "$env:EMSDK\.emscripten"
npm run build:wasm
```

`npm run build:web` uses Vite to emit one frontend chunk plus a separate CSS file, validates that the chunk can be parsed as a classic script, and writes it into the root `index.html` with `<script defer>`. `npm run build:wasm` first produces Emscripten glue plus a `.wasm` file; [`scripts/embed-wasm.mjs`](scripts/embed-wasm.mjs) then embeds the `.wasm` as `data:application/wasm;base64,...` inside the glue and removes the intermediate `.wasm`.

### Tests

```powershell
npm test                   # root-site layout checks + WASM ABI/native-parity tests
npm run test:file          # file:// render in Chrome/Edge/Firefox + JITless Edge warning show/auto-hide
npm run test:edge-security # Edge enhanced-security probe and one-line notice lifecycle only

# Headless Firefox: full UI/Worker/terrain/import-export + map-fix regression + 3-browser file:// + Edge warning tests
$env:LOOTS_HEADLESS = '1'
npm run test:browser
```

`test:file` automatically locates local Chrome, Edge, and Firefox (or use `LOOTS_CHROME_PATH`, `LOOTS_EDGE_PATH`, and `LOOTS_FIREFOX_PATH`); only the missing browser is skipped. Chromium-based browsers are driven through the headless DevTools protocol, while Firefox uses its built-in Marionette. `test:edge-security` starts an isolated headless Edge with `--jitless --edge-wasm-jitless` to emulate enhanced security, then verifies detection, top-center single-line rendering, and automatic fade-out/removal after about 10 seconds. The normal Edge/Chrome/Firefox runs verify the warning is not falsely shown. Reports, screenshots, and downloads go under git-ignored `test-results/`; throw-away browser profiles live in the OS temp directory and are removed after each run without touching your normal browser data.

To keep the package small, the repository does not retain `node_modules/`, `test-results/`, `.idea/`, `.vscode/`, or other dependency, editor-cache, or test artifacts. None are needed to run the page. Run `npm ci` only before rebuilding the frontend with `npm run build:web`, to restore the Vite dev dependencies. Unit and browser tests need only Node.js and installed browsers; they write reports and screenshots under `test-results/` on demand.

### Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Complete app entry; opens directly via `file://` and serves as the static-site home page |
| `assets/` | Hashed Vite-generated frontend JS/CSS |
| `wasm/aio_engine.js` | Single-file Emscripten glue with embedded WASM |
| `web-bridge.js` | Browser-host adapter, Worker/main-thread RPC, file picker/download/local sessions |
| `aio-worker.js` | Dedicated Worker engine host for HTTP |
| `icons/`, `icon.png` | Source structure icons and site icon |
| `open.bat`, `open-firefox.bat`, `open.sh`, `start.cmd` | Convenience launchers for direct opening (including explicit Firefox) or local preview |
| `upstream/src/` | Upstream-derived map UI source, including browser adaptations |
| `wasm-native/` | cubiomes + loots WASM engine source and build configuration |
| `scripts/` | Frontend/WASM builds, WASM embedding, and optional static preview server |
| `tests/` | Engine parity tests, root-site layout checks, and real-browser E2E tests |
| `.github/workflows/pages.yml` | Workflow publishing the repository root to GitHub Pages |

## License and Credits

This project is distributed under the upstream **GNU GPL v3.0-only** license. The original Loots Finder, UI assets, icons, and cubiomes/loots engine are copyright SunnySlopes and upstream contributors. The WebAssembly port, browser bridge, and tests are also provided under GPLv3. See [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

- [Loots Finder](https://github.com/SunnySlopes/LootsFinder)
- [cubiomes](https://github.com/xpple/cubiomes)
- [Emscripten](https://emscripten.org/)
