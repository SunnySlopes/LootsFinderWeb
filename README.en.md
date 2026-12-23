# Loots Finder Web

[简体中文](README.md) | English

Loots Finder Web is a seed-map tool for Minecraft: Java Edition, available in desktop and mobile browsers. Enter a world seed and game version to explore biomes and structure locations across the Overworld, Nether, and End in your browser, filter for specific loot, and save or share your current map session.

It is a **pure static website**. The interface, map calculations, and saved state all run in your browser. There is no desktop app to install, no local backend to start, and no remote calculation service.

## Quick Start

### Use a deployed site

Open the site in a modern desktop or mobile browser. No installation or account is required. The first visit downloads the map engine, so allow a moment for it to load.

### Deploy your own copy

Upload the entire [`web/`](web) directory to any static website host, then open the site URL. The page loads scripts, icons, and WASM with relative paths, so it can live at the site root or in a subdirectory.

Suitable hosts include Nginx, Apache, Caddy, GitHub Pages, Cloudflare Pages, Netlify, and object-storage static websites. The host only needs to serve static files; it does not need Node.js, PHP, a database, or any other backend.

Files to upload:

```text
web/
├─ index.html
├─ web-bridge.js
├─ aio-worker.js
├─ assets/          UI scripts and styles
├─ wasm/            WebAssembly engine
├─ icons/           structure icons
└─ icon.png
```

Hosting notes:

- Serve the site over HTTP or HTTPS. Do not open the page directly with `file://`.
- The server should return `application/wasm` for `.wasm` files and a JavaScript content type for `.js` files. Most static hosts do this automatically.
- Assets are resolved from the current page directory, so project sites such as `https://username.github.io/repository/` work as well.
- COOP, COEP, SharedArrayBuffer, and special response headers are not required.

### Deploy to GitHub Pages

The repository-root `index.html` redirects to [`web/`](web). If Pages still publishes the `main` branch root, pushing the repository makes `https://username.github.io/repository/` open the app instead of the README.

To serve the app at the Pages root, switch to GitHub Actions:

1. Open **Settings → Pages**.
2. Set **Source** to **GitHub Actions**.
3. Push to `main`, or run the **Deploy GitHub Pages** workflow.

The workflow publishes the contents of `web/`.

### Preview locally

To try the site on your computer first, run one of the following commands. This starts a plain static file server, so it behaves the same as hosting the `web/` folder online.

```powershell
npm start                  # start and open the browser
npm run serve              # start the server only
npm run serve -- --port 4180 --no-open
```

The default address is <http://127.0.0.1:4173>. Node.js 20 or newer is required for this optional preview, but not for the deployed website.

## Using the App

1. **Choose a world.** On the left, select the game version, enter a world seed, and choose a dimension and sample Y. Options such as Large Biomes and Coordinate grid live here as well.
2. **Explore the map.** Drag to pan, and use the mouse wheel or the `+` / `−` buttons at the top right to zoom. The coordinate bar on the right can jump to an X/Z position or parse pasted `/tp` and `(x, z)` text.
3. **Turn on layers.** Structure and terrain toggles are grouped by Overworld, Nether, and End. Checked features appear as map icons. Some underground features only appear once you zoom in far enough.
4. **View terrain.** Zoom to 1 block = 1 pixel, then enable terrain to see surface height and cave layers. Terrain shading takes more work to calculate than the biome map, so it may load more slowly while the rest of the page stays responsive.
5. **Find loot.** After zooming in, enable the loot layer and optionally filter by miscellaneous items, templates, music discs, or pottery sherds. Chests or blocks containing matching loot are marked; click a structure or marker for details.
6. **Customize colors.** Use the palette on the right to filter biomes, edit individual biome colors, group biomes by continentalness or temperature, or reset/dim all colors.
7. **Save and move your work.** Your world, view, theme, and layer settings are saved automatically. Use Export session for a backup or to share your state, and Import session on another browser or device. Custom color palettes can be exported and imported separately.

### Phones and Tablets

On narrow screens the map fills the workspace, with **Map**, **Settings**, and **Colors** tabs in the top bar:

- Tap **Settings** or **Colors** to open that panel as a bottom sheet. Close it with the `×` in its top-right corner, the dimmed backdrop, or the **Map** tab.
- **Drag with one finger** to pan, **pinch with two fingers** to zoom, or **double-tap** to zoom in by 2×. The `+` and `−` buttons at the top right also work.
- After entering coordinates in the **Colors** panel, tap **Go** to jump there; the sheet closes automatically to reveal the map.
- Touch controls, inputs, and color swatches are enlarged for fingers, and the layout accounts for screen rotation and notches/gesture-bar safe areas.

## Data and Privacy

- All map, structure, and loot calculations run in your browser. The server does not receive your seed, coordinates, or session contents.
- Autosave uses local storage for the current site in the current browser. It does not sync across browsers, devices, or after you clear site data; export a session file first if you want to keep or move it.
- Export downloads a JSON or `.colormap` file through the browser. Import reads a local file through the file picker.

## Frequently Asked Questions

**The page stays blank or fails to load. What should I check?**

Make sure you are opening it over HTTP(S) and that `web/wasm/aio_engine.wasm`, `web/aio-worker.js`, and the other files from `web/` were uploaded completely. Opening `index.html` directly from a file manager usually cannot run Web Workers or load the WASM engine.

**Why can't I find some layer toggles?**

Some layers only appear when zoomed in far enough. Terrain overlay requires 1:1 zoom; loot-layer and detailed marker options appear after you zoom in closer.

**Why is terrain slower than the biome map?**

The WebAssembly engine runs single-threaded inside a map Worker. This allows the site to work on ordinary static hosting without special cross-origin isolation headers. Terrain requires many elevation and cave calculations, so the first view takes longer than flat biome colors. Previously rendered tiles are cached in the page.

**Does my session sync to other devices?**

No. Autosave is local to the current browser and site. Export and import a session file to move your work.

**Does it support Bedrock Edition?**

No. It targets seed and structure generation in Minecraft: Java Edition 1.18.2–26.4. Known precision limits of the original engine for certain loot positions and contents also apply here.

## How It Works

- The map interface is based on the original Loots Finder frontend and retains its themes, Chinese/English switch, desktop three-column layout, mobile bottom sheets, and mouse/touch controls.
- World and loot calculations come from the original `cubiomes + loots` C/C++ engine, compiled to WebAssembly.
- The engine runs in a dedicated Web Worker. The UI sends engine requests by message, and binary map tiles return as transferable buffers.
- The site contains no local backend or native executables. The optional Node scripts only provide a local static preview; rebuilding the frontend or WASM requires development tools.

## Development and Rebuilding

These steps are only needed when changing the frontend or engine source. They are not needed to deploy or use the site.

```powershell
# Frontend: build upstream/src into web/assets
npm install --include=dev
npm run build:web

# WASM engine: build wasm-native into web/wasm
# Requires an activated Emscripten SDK, CMake, and Ninja
$env:EMSDK = 'C:\path\to\emsdk'; $env:EM_CONFIG = "$env:EMSDK\.emscripten"
npm run build:wasm
```

Project layout:

| Path | Purpose |
| --- | --- |
| `index.html` | Redirects GitHub Pages branch deploys from the repository root to `web/` |
| `web/` | Complete static site ready to deploy |
| `.github/workflows/pages.yml` | Workflow that publishes `web/` to GitHub Pages |
| `upstream/src/` | Map interface source |
| `wasm-native/` | Ported cubiomes + loots engine source and build configuration |
| `scripts/` | Frontend/WASM build scripts and optional static preview server |
| `tests/` | Engine parity tests and browser end-to-end tests |

## License and Credits

This project is distributed under the upstream **GNU GPL v3.0-only** license. The original Loots Finder, UI assets, icons, and cubiomes/loots engine are copyright SunnySlopes and upstream contributors. The WebAssembly port, browser bridge, and tests are also provided under GPLv3. See [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

- [Loots Finder](https://github.com/SunnySlopes/LootsFinder)
- [cubiomes](https://github.com/xpple/cubiomes)
- [Emscripten](https://emscripten.org/)
