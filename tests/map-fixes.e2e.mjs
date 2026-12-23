// Targeted Firefox regression for the fixes ported from the updated map.ts:
//   1. keep/preload coarse underlay tiles across zoom-boundary changes so the
//      canvas never exposes the bare background; underlay requests go first;
//   2. keep an End portal marker visible at deep zoom even when its stronghold
//      start icon is far outside the viewport, and draw its icon at max zoom.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchFirefox, sleep } from './firefox.mjs';
import { startStaticServer } from '../scripts/serve-static.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'test-results', 'map-fixes');
mkdirSync(OUTPUT, { recursive: true });
const HEADLESS = process.env.LOOTS_HEADLESS === '1';
const report = { browser: 'Mozilla Firefox', headless: HEADLESS, checks: [], screenshots: [] };

let browser;
let d;
let site1;
let site2;

function pass(message) {
  report.checks.push(message);
  console.log(`  PASS  ${message}`);
}

function session(overrides) {
  return JSON.stringify({
    kind: 'aio-session', version: '1.0.0', formatVersion: 2,
    seed: '123', mcVersion: '26.3', dim: 0, y: 256, x: 0, z: 0, zoom: 1 / 16,
    largeBiomes: false, grid: true, terrain: false, showLiquidSurface: false,
    features: ['stronghold', 'village'], lootFilters: { misc: true, template: true, disc: true, sherd: true },
    theme: 'dark', locale: 'zh', biomeGroupScheme: 'none', ...overrides,
  });
}

async function canvasStats() {
  return d.evaluate(`(() => {
    const c = document.querySelector('#map');
    if (!c || c.width < 100 || c.height < 100) return { w: 0, h: 0, blank: -1, colors: 0, hash: 0 };
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let blank = 0;
    let hash = 2166136261 >>> 0;
    const colors = new Set();
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r === 14 && g === 17 && b === 22) blank++;
      if (p % 211 === 0) colors.add((r << 16) | (g << 8) | b);
      if (p % 13 === 0) {
        hash ^= r; hash = Math.imul(hash, 16777619) >>> 0;
        hash ^= g; hash = Math.imul(hash, 16777619) >>> 0;
        hash ^= b; hash = Math.imul(hash, 16777619) >>> 0;
      }
    }
    return { w: c.width, h: c.height, blank, colors: colors.size, hash };
  })()`);
}

/**
 * Wait until the rendered payload has been stable for a sustained interval,
 * not merely non-background. A short wait can catch only the fast coarse
 * underlay on a slow cold start and mistake it for the finished map.
 */
async function waitCanvasSettled(label, { timeoutMs = 60_000, quietMs = 1_600 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  let stableSince = Date.now();
  let last = null;
  while (Date.now() < deadline) {
    last = await canvasStats();
    if (previous && last.hash === previous.hash && last.blank === 0 && last.colors >= 12) {
      if (Date.now() - stableSince >= quietMs) return last;
    } else {
      previous = last;
      stableSince = Date.now();
    }
    await sleep(120);
  }
  throw new Error(`Canvas did not settle (${label}): ${JSON.stringify(last)}`);
}

async function installNetworkProbe() {
  await d.execute(`
    window.__testNet = { calls: [] };
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      if (message && typeof message.op === 'string' && window.__testNet) {
        window.__testNet.calls.push({ index: window.__testNet.calls.length, op: message.op, args: message.args ?? null });
      }
      return originalPost.apply(this, arguments);
    };
    return true;
  `);
}

async function netCalls() {
  return d.evaluate("window.__testNet ? window.__testNet.calls : []");
}

async function waitForRpc(predicate, label, { after = 0, timeoutMs = 45_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let latest = [];
  while (Date.now() < deadline) {
    latest = (await netCalls()).filter((item) => item.index >= after);
    const hit = latest.find(predicate);
    if (hit) return hit;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(latest.slice(-12))}`);
}

async function installFrameAudit() {
  await d.execute(`
    window.__zoomAudit = { on: true, frames: 0, blankFrames: 0, maxBlank: 0, sampled: 0, events: [] };
    (function tick() {
      if (!window.__zoomAudit || !window.__zoomAudit.on) return;
      const c = document.querySelector('#map');
      if (c && c.width >= 100 && c.height >= 100) {
        const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let blank = 0;
        let sampled = 0;
        // Every fifth pixel is enough to detect an uncovered canvas without
        // starving Firefox's paint loop.
        for (let i = 0; i < pixels.length; i += 20) {
          sampled++;
          if (pixels[i] === 14 && pixels[i + 1] === 17 && pixels[i + 2] === 22) blank++;
        }
        const audit = window.__zoomAudit;
        audit.frames++;
        audit.sampled = sampled;
        if (blank > 0) {
          audit.blankFrames++;
          if (blank > audit.maxBlank) audit.maxBlank = blank;
          if (audit.events.length < 24) audit.events.push({ frame: audit.frames, blank });
        }
      }
      requestAnimationFrame(tick);
    })();
    return true;
  `);
}

async function resetFrameAudit() {
  await d.execute("window.__zoomAudit.frames = 0; window.__zoomAudit.blankFrames = 0; window.__zoomAudit.maxBlank = 0; window.__zoomAudit.events = []; return true;");
}

async function frameAudit() {
  return d.evaluate("({ frames: window.__zoomAudit.frames, blankFrames: window.__zoomAudit.blankFrames, maxBlank: window.__zoomAudit.maxBlank, sampled: window.__zoomAudit.sampled, events: window.__zoomAudit.events })");
}

async function run() {
  // --- A. Coarse underlay is retained/prioritised across zoom boundaries. ---
  site1 = await startStaticServer();
  site2 = await startStaticServer();
  browser = await launchFirefox({ width: 1440, height: 960, headless: HEADLESS });
  d = browser.driver;
  report.browserVersion = browser.capabilities.browserVersion;
  report.visibleWindow = !HEADLESS;
  console.log(`\nFirefox ${report.browserVersion} (${HEADLESS ? 'headless' : 'visible window'}) — map fix regression on static WASM host`);

  // Seed the same localStorage key the static web bridge uses; there is no
  // server-side session store in this test, only a dumb static file host.
  await d.navigate(`${site1.url}/__seed__`);
  await d.execute("localStorage.setItem('aio.wasm.session.map', arguments[0]); return true;", [session({ zoom: 0.1 })]);
  await d.navigate(site1.url);
  await d.waitForFunction("document.querySelector('#map-seed')?.value === '123' && document.querySelector('#map').width > 100", { timeoutMs: 30_000 });
  const initial = await waitCanvasSettled('initial 1:10 (~scale 16) tiles and scale-64 underlay');
  assert.equal(initial.blank, 0);
  assert.ok(initial.colors >= 20, `expected a fully painted map, got ${initial.colors} sampled colours`);
  pass(`native map and coarse underlay settle at zoom 1:10 (${initial.w}×${initial.h}, ${initial.colors} sampled colours)`);

  await installNetworkProbe();
  await installFrameAudit();
  await resetFrameAudit();

  // Two clicks take ppb 0.100 -> 0.125 -> 0.15625, crossing active scale
  // 16 -> 4. The old implementation deleted the previous scale-16 tiles on
  // that boundary; the new one keeps them as the underlay while scale 4 loads.
  const beforeZoom = (await netCalls()).length;
  await d.execute("const plus = document.querySelector('#zoom-in'); plus.click(); plus.click(); return true;");
  const finer = await waitForRpc((c) => c.op === 'renderTiles' && c.args?.tiles?.[0]?.scale === 4, 'new finer scale-4 tiles', { after: beforeZoom });
  await waitCanvasSettled('after zooming across the scale 16 -> 4 boundary');
  const afterZoomIn = await frameAudit();
  report.zoomInAudit = afterZoomIn;
  assert.ok(finer.args.tiles.every((tile) => tile.scale === 4));
  assert.ok(afterZoomIn.frames >= 3, `expected multiple audited frames, got ${afterZoomIn.frames}`);
  assert.equal(afterZoomIn.blankFrames, 0, `blank/background-only frames seen while zooming in: ${JSON.stringify(afterZoomIn)}`);
  assert.equal(afterZoomIn.maxBlank, 0);
  pass(`zooming in across the 1:8 → 1:6.4 boundary keeps coverage on every audited frame (${afterZoomIn.frames} frames, 0 blank)`);

  // Zoom out again: the previous active level is already cached, so the
  // viewport must remain covered even though it is now the active level again.
  await resetFrameAudit();
  // Two clicks avoid landing on a floating-point boundary (0.15625 -> 0.125)
  // and guarantee that scale 16 is active again with scale 64 as its underlay.
  await d.execute("const minus = document.querySelector('#zoom-out'); minus.click(); minus.click(); return true;");
  await sleep(900);
  const settledAfterOut = await waitCanvasSettled('after zooming back out');
  const afterZoomOut = await frameAudit();
  report.zoomOutAudit = afterZoomOut;
  assert.ok(settledAfterOut.colors >= 20);
  assert.ok(afterZoomOut.frames >= 3, `expected multiple audited frames, got ${afterZoomOut.frames}`);
  assert.equal(afterZoomOut.blankFrames, 0, `blank frames seen while zooming out: ${JSON.stringify(afterZoomOut)}`);
  assert.equal(afterZoomOut.maxBlank, 0);
  await d.execute('window.__zoomAudit.on = false; return true;');
  pass(`zooming back out keeps coverage on every audited frame (${afterZoomOut.frames} frames, 0 blank)`);
  await d.takeScreenshot(path.join(OUTPUT, 'zoom-underlay.png'));
  report.screenshots.push({ file: 'test-results/map-fixes/zoom-underlay.png' });

  // A world change at a non-finest zoom must schedule the coarse underlay
  // before the active level. The old flush ranked active first.
  const beforeSeed = (await netCalls()).length;
  await d.execute(`
    const seed = document.querySelector('#map-seed');
    seed.value = '124';
    seed.dispatchEvent(new Event('input', { bubbles: true }));
    seed.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `);
  const seedRender = await waitForRpc((c) => c.op === 'renderTiles' && c.args?.seed === '124', 'seed-124 tile request', { after: beforeSeed });
  const ordered = (await netCalls()).filter((c) => c.index >= beforeSeed && c.op === 'renderTiles');
  const firstScales = ordered[0]?.args?.tiles?.map((tile) => tile.scale) ?? [];
  report.reparentPriority = { firstOp: ordered[0]?.op, firstScales };
  assert.equal(ordered[0].op, 'renderTiles');
  assert.ok(firstScales.length > 0 && firstScales.every((scale) => scale === 64), `expected scale-64 underlay first, got ${JSON.stringify(firstScales)}`);
  await waitCanvasSettled('seed 124 with prefetched underlay');
  pass(`world reload requests coarse scale-64 underlay before active scale-16 tiles (first batch: ${firstScales.length} tile${firstScales.length === 1 ? '' : 's'})`);

  // --- B. Deep-zoom stronghold portal stays visible without its start icon. ---
  // Stronghold start (-476,-2620), its portal is centred near (-520.5,-2650.5).
  // At 128 px/block the 3×3 portal footprint is 384 px wide; the start icon is
  // ~7000 px off-screen to the bottom-right.
  await d.navigate(`${site2.url}/__seed__`);
  await d.execute("localStorage.setItem('aio.wasm.session.map', arguments[0]); return true;", [session({ x: -521, z: -2651, zoom: 128, features: ['stronghold'] })]);
  await d.navigate(`${site2.url}/?portal=1`);
  await d.waitForFunction("document.querySelector('#map-seed')?.value === '123' && document.querySelector('#map-version').selectedOptions[0].textContent.trim() === '26.3' && document.querySelector('#map').width > 100", { timeoutMs: 30_000 });

  const portalProbe = `(() => {
    const c = document.querySelector('#map'), w = c.width, h = c.height;
    const data = c.getContext('2d').getImageData(0, 0, w, h).data;
    const rgb = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const outside = rgb(10, 10);
    const tint = rgb(Math.round(w / 2 - 100), Math.round(h / 2 - 100));
    const center = rgb(Math.round(w / 2 + 64), Math.round(h / 2 + 64));
    // Scan the interior of the tinted square for pixels that are not the tint.
    // With the fixed renderer those pixels are the scaled End portal icon.
    let minX = w, minY = h, maxX = -1, maxY = -1, iconColors = new Set();
    const x0 = Math.round(w / 2 - 80), x1 = Math.round(w / 2 + 200);
    const y0 = Math.round(h / 2 - 80), y1 = Math.round(h / 2 + 200);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const [r, g, b] = rgb(x, y);
      if (Math.max(Math.abs(r - tint[0]), Math.abs(g - tint[1]), Math.abs(b - tint[2])) > 12) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        iconColors.add(r + ',' + g + ',' + b);
      }
    }
    // Outside the 3x3 highlight the whole viewport is one biome colour. A
    // leader line drawn from the off-screen start icon would create coloured
    // pixels here; the fixed guard must leave this area untouched.
    let outsideAnomalies = 0;
    const frameLeft = w / 2 - 128, frameTop = h / 2 - 128;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x >= frameLeft - 3 && x <= frameLeft + 384 + 3 && y >= frameTop - 3 && y <= frameTop + 384 + 3) continue;
      const [r, g, b] = rgb(x, y);
      if (Math.max(Math.abs(r - outside[0]), Math.abs(g - outside[1]), Math.abs(b - outside[2])) > 4) outsideAnomalies++;
    }
    return { w, h, outside, tint, center, iconBox: { width: maxX - minX + 1, height: maxY - minY + 1, minX, minY, maxX, maxY }, iconColors: iconColors.size, outsideAnomalies };
  })()`;

  let portal = null;
  const portalDeadline = Date.now() + 25_000;
  while (Date.now() < portalDeadline) {
    portal = await d.evaluate(portalProbe);
    const separated = portal.tint.some((v, i) => v !== portal.outside[i]);
    if (separated && portal.iconColors >= 6 && portal.iconBox.width > 0) break;
    await sleep(200);
  }
  report.portal = portal;
  assert.ok(portal, 'portal probe did not run');
  assert.notDeepEqual(portal.tint, portal.outside, '3×3 portal highlight was not drawn at deep zoom');
  assert.ok(portal.iconColors >= 6, `expected the multicolour End portal icon on top of the tint, got ${portal.iconColors} colours`);
  assert.ok(portal.iconBox.width >= 60 && portal.iconBox.width <= 66, `expected a 64px portal icon, measured width ${portal.iconBox.width}`);
  assert.ok(portal.iconBox.height >= 60 && portal.iconBox.height <= 66, `expected a 64px portal icon, measured height ${portal.iconBox.height}`);
  assert.ok(portal.center[0] < 40 && portal.center[1] < 50, `expected dark portal interior at icon centre, got ${portal.center}`);
  assert.equal(portal.outsideAnomalies, 0, `unexpected marks outside portal footprint: ${portal.outsideAnomalies}`);
  await d.takeScreenshot(path.join(OUTPUT, 'stronghold-portal-maxzoom.png'));
  report.screenshots.push({ file: 'test-results/map-fixes/stronghold-portal-maxzoom.png' });
  pass(`at 1:1 max zoom (128 px/block) the off-screen-start stronghold still shows its 384 px portal highlight and a ${portal.iconBox.width}×${portal.iconBox.height} px End portal icon with ${portal.iconColors} colours`);
  pass('no stray leader line or other marks are painted outside the portal footprint when the start icon is off-screen');

  report.ok = true;
  return report;
}

let failure;
try {
  await run();
} catch (error) {
  failure = error;
  console.error('\nMap fix Firefox regression FAILED:', error && error.stack ? error.stack : error);
  if (d) {
    try { console.error('Diagnostics:', JSON.stringify(await d.evaluate("({title:document.title, w:document.querySelector('#map')?.width, h:document.querySelector('#map')?.height, zoomAudit:window.__zoomAudit, netTail:(window.__testNet?.calls||[]).slice(-8)})"))); } catch { /* ignore */ }
    try { await d.takeScreenshot(path.join(OUTPUT, 'failure.png')); } catch { /* ignore */ }
  }
} finally {
  if (browser) await browser.close();
  if (site1) await site1.close().catch(() => {});
  if (site2) await site2.close().catch(() => {});
  writeFileSync(path.join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
if (failure) process.exitCode = 1;
else console.log(`\nMap fix Firefox regression passed: ${report.checks.length} checks, ${report.screenshots.length} screenshots.\n`);
