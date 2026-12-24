// Real Firefox acceptance for opening the repository-root index.html directly
// through file://. Uses the same throw-away Marionette profile as the other
// Firefox tests, waits for real tiles, changes the seed, and verifies the
// main-thread WASM repaint, autosave, and origin-clean canvas.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findFirefox, launchFirefox, sleep } from './firefox.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'test-results', 'firefox-file');
mkdirSync(OUTPUT, { recursive: true });
const executable = findFirefox();
if (!executable) {
  console.log('SKIP Firefox file:// acceptance: Firefox was not found (set LOOTS_FIREFOX_PATH to run it).');
  process.exit(0);
}

const report = { browser: 'Mozilla Firefox', executable, checks: [], ok: false };
const pass = (message) => {
  report.checks.push(message);
  console.log(`  PASS  ${message}`);
};

const url = pathToFileURL(path.join(ROOT, 'index.html')).href;
const canvasStats = `(() => {
  const canvas = document.querySelector('#map');
  const out = {
    ready: !!(document.querySelector('#map-version') && document.querySelectorAll('#map-version option').length >= 15 && canvas && canvas.width > 100),
    title: document.title,
    protocol: location.protocol,
    pathname: location.pathname,
    versions: document.querySelectorAll('#map-version option').length,
    allFeatures: document.querySelectorAll('#map-loot-row input[data-id], #map-features input[data-id]').length,
    diag: window.__AIO_WASM__ ? { transport: window.__AIO_WASM__.transport, pending: window.__AIO_WASM__.pendingCount(), lastError: window.__AIO_WASM__.lastError(), fallbackReason: window.__AIO_WASM__.fallbackReason() } : null,
    edgeSecurity: window.__AIO_EDGE_SECURITY__ ? { isEdge: window.__AIO_EDGE_SECURITY__.isEdge, likelyEnhancedSecurity: window.__AIO_EDGE_SECURITY__.likelyEnhancedSecurity } : null,
    warning: !!document.querySelector('.toast.is-warning'),
    savedSeed: (() => { try { return JSON.parse(localStorage.getItem('aio.wasm.session.map'))?.seed ?? null; } catch { return null; } })(),
  };
  if (canvas && canvas.width > 100) {
    try {
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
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
      Object.assign(out, { width: canvas.width, height: canvas.height, blank, colors: colors.size, hash });
    } catch (error) {
      out.canvasError = String(error);
    }
  }
  return out;
})()`;

let browser;
let failure;
try {
  browser = await launchFirefox({ width: 1440, height: 960, headless: true });
  const d = browser.driver;
  const userAgent = await d.evaluate('navigator.userAgent');
  report.userAgent = userAgent;
  assert.match(userAgent, /Firefox\//, 'the test must run in Mozilla Firefox');

  await d.navigate(url);
  let initial;
  const initialDeadline = Date.now() + 45_000;
  while (Date.now() < initialDeadline) {
    initial = await d.evaluate(canvasStats);
    if (initial.ready && initial.blank === 0 && initial.colors >= 20 && initial.diag?.pending === 0) break;
    await sleep(250);
  }
  assert.equal(initial.ready, true, 'root index paints the complete Firefox app');
  assert.equal(initial.protocol, 'file:', 'opened directly through file://, not a server or redirect');
  assert.match(decodeURIComponent(initial.pathname), /\/index\.html$/i);
  assert.match(initial.title, /1\.0\.0/);
  assert.equal(initial.versions, 15);
  assert.equal(initial.allFeatures, 29);
  assert.ok(initial.width >= 600 && initial.height >= 500, 'desktop map canvas is laid out');
  assert.equal(initial.diag.transport, 'main-thread-wasm', 'file:// uses the embedded main-thread engine without Worker CORS');
  assert.match(initial.diag.fallbackReason, /file:\/\//);
  assert.equal(initial.diag.lastError, null);
  assert.deepEqual(initial.edgeSecurity, { isEdge: false, likelyEnhancedSecurity: false });
  assert.equal(initial.warning, false, 'the Edge-only warning must not appear in Firefox');
  assert.equal(initial.blank, 0, 'no background-only pixels remain');
  assert.ok(initial.colors >= 20, `expected rich biome colours, got ${initial.colors}`);
  assert.equal(initial.canvasError, undefined, 'embedded icons keep the file:// canvas origin-clean');
  pass(`Firefox opens file://${decodeURIComponent(initial.pathname)} and paints ${initial.width}×${initial.height} map (${initial.colors} colours, ${initial.diag.transport})`);

  await d.execute(`(() => {
    const seed = document.querySelector('#map-seed');
    seed.value = '123';
    seed.dispatchEvent(new Event('input', { bubbles: true }));
    seed.dispatchEvent(new Event('change', { bubbles: true }));
    return seed.value;
  })()`);
  let changed;
  const changeDeadline = Date.now() + 40_000;
  while (Date.now() < changeDeadline) {
    changed = await d.evaluate(canvasStats);
    if (changed.blank === 0 && changed.colors >= 20 && changed.hash !== initial.hash
      && changed.diag?.pending === 0 && changed.diag?.lastError === null && changed.savedSeed === '123') break;
    await sleep(250);
  }
  assert.equal(changed.savedSeed, '123', 'the file:// session autosaves the new seed');
  assert.notEqual(changed.hash, initial.hash, 'real WASM tiles repaint the map for seed 123');
  assert.equal(changed.blank, 0);
  assert.ok(changed.colors >= 20);
  assert.equal(changed.canvasError, undefined, 'canvas stays readable after structure icons are drawn');
  assert.equal(changed.diag.transport, 'main-thread-wasm');
  assert.equal(changed.diag.pending, 0);
  assert.equal(changed.diag.lastError, null);
  pass('seed change drives real WASM rendering under file://, autosaves "123", and leaves the canvas readable');

  report.screenshotBytes = await d.takeScreenshot(path.join(OUTPUT, 'direct-file-open.png'));
  report.finalState = changed;
  report.ok = true;
} catch (error) {
  failure = error;
  console.error('\nFirefox file:// acceptance FAILED:', error && error.stack ? error.stack : error);
  report.error = String(error);
} finally {
  if (browser) {
    report.browserVersion = browser.capabilities.browserVersion;
    const diagnostics = browser.diagnostics();
    report.exitCode = diagnostics.exitCode;
    if (!report.ok && diagnostics.stderr) report.browserStderrTail = diagnostics.stderr.slice(-2000);
    await browser.close();
  }
  writeFileSync(path.join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
if (failure) process.exitCode = 1;
else console.log(`\nFirefox file:// E2E passed: ${report.checks.length} checks. Report/screenshot are under ignored test-results/firefox-file/.\n`);
