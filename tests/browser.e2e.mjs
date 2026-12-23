// Real-browser acceptance test. Runs in Mozilla Firefox (visible by default;
// set LOOTS_HEADLESS=1 for CI) through its built-in Marionette server.
// No Playwright/Puppeteer/Chrome dependency is used.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchFirefox, sleep } from './firefox.mjs';
import { startStaticServer } from '../scripts/serve-static.mjs';
import { openWasmEngine } from './wasm-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'test-results', 'firefox');
mkdirSync(OUTPUT, { recursive: true });
const HEADLESS = process.env.LOOTS_HEADLESS === '1';
const report = { browser: 'Mozilla Firefox', headless: HEADLESS, checks: [], screenshots: [], rpcOps: [] };
let browser;
let site;
let base;
let d;
let wasmMeta;

function pass(message) {
  report.checks.push(message);
  console.log(`  PASS  ${message}`);
}

async function screenshot(name) {
  const file = path.join(OUTPUT, name);
  const bytes = await d.takeScreenshot(file);
  report.screenshots.push({ file: `test-results/firefox/${name}`, bytes });
  return bytes;
}

async function canvasStats() {
  return d.evaluate(`(() => {
    const c = document.querySelector('#map');
    if (!c || c.width < 100 || c.height < 100) return { w: c ? c.width : 0, h: c ? c.height : 0, blank: -1, colors: 0, hash: 0 };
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

async function waitCanvasLoaded(label, { timeoutMs = 45_000, minColors = 20 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = { w: 0, h: 0, blank: -1, colors: 0, hash: 0 };
  let stable = 0;
  while (Date.now() < deadline) {
    last = await canvasStats();
    if (last.blank === 0 && last.colors >= minColors) {
      stable++;
      if (stable >= 2) return last;
    } else {
      stable = 0;
    }
    await sleep(120);
  }
  throw new Error(`Canvas never finished (${label}): ${JSON.stringify(last)}`);
}

async function installNetworkProbe() {
  await d.execute(`
    window.__testNet = { calls: [], errors: [] };
    if (!Worker.prototype.__lootsTestWrapped) {
      const originalPost = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message) {
        if (message && typeof message.op === 'string' && window.__testNet) {
          window.__testNet.calls.push({ index: window.__testNet.calls.length, op: message.op, args: message.args ?? null });
        }
        return originalPost.apply(this, arguments);
      };
      Worker.prototype.__lootsTestWrapped = true;
    }
    window.addEventListener('error', (event) => window.__testNet.errors.push('error: ' + (event.message || String(event))));
    window.addEventListener('unhandledrejection', (event) => window.__testNet.errors.push('rejection: ' + String(event.reason)));
    return true;
  `);
}

async function netCalls() {
  const calls = await d.evaluate(`window.__testNet ? window.__testNet.calls : []`);
  return Array.isArray(calls) ? calls : [];
}

async function callCount() {
  return (await netCalls()).length;
}

async function waitForRpc(predicate, label, { after = 0, timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let latest = [];
  while (Date.now() < deadline) {
    latest = (await netCalls()).filter((item) => item.index >= after);
    const hit = latest.find(predicate);
    if (hit) return hit;
    await sleep(100);
  }
  const summary = latest.map((item) => item.op).slice(-20);
  throw new Error(`Timed out waiting for RPC ${label}. Recent calls: ${summary.join(', ')}`);
}

async function waitStored(predicate, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let parsed = null;
  while (Date.now() < deadline) {
    const raw = await d.evaluate("localStorage.getItem('aio.wasm.session.map')");
    if (raw) {
      try { parsed = JSON.parse(raw); } catch { /* mid-write cannot happen, but retry anyway */ }
      if (parsed && predicate(parsed)) return parsed;
    }
    await sleep(100);
  }
  throw new Error(`Stored session did not reach ${label}. Last: ${JSON.stringify(parsed)}`);
}

async function uiState() {
  return d.evaluate(`(() => {
    const el = (id) => document.querySelector(id);
    const optionText = (id) => el(id).selectedOptions[0] ? el(id).selectedOptions[0].textContent.trim() : '';
    return {
      title: document.title,
      lang: document.documentElement.lang,
      langButton: el('#lang-toggle').textContent,
      exportLabel: el('#map-session-export').textContent,
      theme: document.documentElement.dataset.theme,
      themeButton: el('#theme-toggle').textContent,
      versions: [...el('#map-version').options].map((o) => o.textContent.trim()),
      version: optionText('#map-version'),
      seed: el('#map-seed').value,
      dim: el('#map-dim').value,
      y: el('#map-y').value,
      large: el('#map-large').checked,
      grid: el('#map-grid').checked,
      terrain: el('#map-terrain').checked,
      terrainHidden: el('#map-terrain-row').hidden,
      liquidHidden: el('#map-liquid-surface-row').hidden,
      lootHidden: el('#map-loot-row').hidden,
      lootMarkers: !!document.querySelector('#map-loot-row input[data-id]')?.checked,
      lootFilters: ['misc', 'template', 'disc', 'sherd'].map((key) => {
        const input = document.querySelector('#map-loot-' + key);
        return input ? (input.checked ? key : '!' + key) : 'missing';
      }),
      checkedFeatures: [...document.querySelectorAll('#map-loot-row input[data-id]:checked, #map-features input[data-id]:checked')].map((i) => Number(i.dataset.id)),
      allFeatures: [...document.querySelectorAll('#map-loot-row input[data-id], #map-features input[data-id]')].length,
      scheme: document.querySelector('.scheme-btn.active')?.dataset.scheme || null,
      errors: window.__testNet ? window.__testNet.errors.slice() : [],
    };
  })()`);
}

async function run() {
  site = await startStaticServer();
  base = site.url;
  browser = await launchFirefox({ width: 1440, height: 960, headless: HEADLESS });
  d = browser.driver;
  report.browserVersion = browser.capabilities.browserVersion;
  report.visibleWindow = !HEADLESS;
  console.log(`\nFirefox ${report.browserVersion} (${HEADLESS ? 'headless' : 'visible window'}) — dumb static host, no API/native runtime`);

  // 1. Boot and paint the original UI.
  await d.navigate(base);
  await d.waitForFunction("document.querySelector('#map-version') && document.querySelectorAll('#map-version option').length >= 15 && document.querySelector('#map').width > 100", { timeoutMs: 30_000 });
  let initialCanvas = await waitCanvasLoaded('initial render');
  let state = await uiState();
  const userAgent = await d.evaluate('navigator.userAgent');
  assert.match(userAgent, /Firefox\//, 'the test must run in Mozilla Firefox');
  assert.equal(state.versions.length, 15);
  assert.equal(state.versions[0], '26.4');
  assert.equal(state.versions.at(-1), '1.18.2');
  assert.equal(state.version, '26.4');
  // 28 structure/terrain toggles in the three dimension groups + 1 loot-layer toggle.
  assert.equal(state.allFeatures, 29);
  assert.ok(initialCanvas.w > 600 && initialCanvas.h > 500);
  assert.ok(initialCanvas.colors >= 20, `expected rich map colours, got ${initialCanvas.colors}`);
  assert.equal(state.errors.length, 0);
  pass(`Firefox ${report.browserVersion} paints the upstream UI: 15 versions, 29 feature toggles, ${initialCanvas.w}×${initialCanvas.h} map, ${initialCanvas.colors} sampled colours`);
  await screenshot('01-initial.png');

  await installNetworkProbe();

  // 2. Language and theme buttons.
  const beforeLang = state;
  await d.clickElement('#lang-toggle');
  await d.waitForFunction(`document.documentElement.lang !== ${JSON.stringify(beforeLang.lang)}`);
  const otherLang = await uiState();
  assert.notEqual(otherLang.lang, beforeLang.lang);
  assert.notEqual(otherLang.title, beforeLang.title);
  assert.notEqual(otherLang.exportLabel, beforeLang.exportLabel);
  assert.notEqual(otherLang.langButton, beforeLang.langButton);
  if (otherLang.lang !== 'zh-CN') {
    await d.clickElement('#lang-toggle');
    await d.waitForFunction("document.documentElement.lang === 'zh-CN'");
  }
  state = await uiState();
  assert.equal(state.lang, 'zh-CN');
  assert.equal(state.langButton, 'EN');
  assert.match(state.title, /1\.0\.0/);
  pass('language button switches live between English and 简体中文 (title and labels follow)');

  if (state.theme !== 'light') {
    await d.clickElement('#theme-toggle');
    await d.waitForFunction("document.documentElement.dataset.theme === 'light'");
  } else {
    await d.clickElement('#theme-toggle');
    await d.waitForFunction("document.documentElement.dataset.theme === 'dark'");
    await d.clickElement('#theme-toggle');
    await d.waitForFunction("document.documentElement.dataset.theme === 'light'");
  }
  state = await uiState();
  assert.equal(state.theme, 'light');
  assert.equal(await d.evaluate("localStorage.getItem('aio.theme')"), 'light');
  pass('dark/light theme toggle updates the complete UI and localStorage');

  // 3. Deterministic world + real loot-layer request.
  wasmMeta ??= await openWasmEngine();
  const versions = wasmMeta.call('versions');
  const features = wasmMeta.call('features');
  const mcId = versions.find((item) => item.name === '26.3').id;
  const featureKeys = new Map(features.map((item) => [item.id, item.key]));
  await d.execute(`
    const seed = document.querySelector('#map-seed');
    seed.value = '123';
    seed.dispatchEvent(new Event('input', { bubbles: true }));
    seed.dispatchEvent(new Event('change', { bubbles: true }));
    const version = document.querySelector('#map-version');
    const option = [...version.options].find((item) => item.textContent.trim() === '26.3');
    if (!option) throw new Error('26.3 option not found');
    version.value = option.value;
    version.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `);
  let mark = await callCount();
  await waitStored((s) => s.seed === '123' && s.mcVersion === '26.3', 'seed 123 / MC 26.3');
  await waitForRpc((c) => c.op === 'renderTiles' && c.args?.seed === '123' && c.args?.mc === mcId, 'seed-123 biome tiles', { after: mark });
  const configuredCanvas = await waitCanvasLoaded('configured world');
  assert.notEqual(configuredCanvas.hash, initialCanvas.hash, 'the map should repaint for the new seed');
  pass('seed/version controls drive real native rendering; session autosaves seed 123 on MC 26.3');

  // 4. Zoom in once to enter the loot UI zoom band, then enable the real loot layer.
  await d.clickElement('#zoom-in');
  await d.waitForFunction("!document.querySelector('#map-loot-row').hidden");
  assert.equal((await uiState()).lootHidden, false);
  mark = await callCount();
  await d.execute("const box = document.querySelector('#map-loot-row input[data-id]'); if (!box.checked) box.click(); return box.checked;");
  await d.waitForFunction("!!document.querySelector('#map-loot-misc')");
  const lootCall = await waitForRpc((c) => c.op === 'lootChests', 'lootChests evaluation', { after: mark, timeoutMs: 120_000 });
  const storedWithLoot = await waitStored((s) => s.features.includes('loot_markers') && s.lootFilters.disc === true, 'loot_markers in session');
  state = await uiState();
  assert.equal(state.lootMarkers, true);
  assert.deepEqual(state.lootFilters, ['misc', 'template', 'disc', 'sherd']);
  assert.ok(lootCall.args.structures.length > 0, 'loot evaluation must target visible structures');
  pass(`loot toggle triggers native lootChests for ${lootCall.args.structures.length} visible structure(s); four category filters appear checked`);

  await d.execute("document.querySelector('#map-loot-disc').click(); return true;");
  await waitStored((s) => s.lootFilters?.disc === false, 'disc filter off');
  assert.equal((await uiState()).lootFilters.includes('!disc'), true);
  await d.execute("document.querySelector('#map-loot-disc').click(); return true;");
  await waitStored((s) => s.lootFilters?.disc === true, 'disc filter on');
  await sleep(250);
  await waitCanvasLoaded('loot layer');
  await screenshot('02-light-loot.png');
  pass('loot category checkboxes update the saved session (disc filter toggled off and back on)');
  assert.ok(storedWithLoot.features.includes('loot_markers'));

  // 5. Browser-native downloads replace the desktop Save dialog.
  await d.clickElement('#map-session-export');
  const exportedPath = path.join(browser.downloads, 'map.json');
  const downloadDeadline = Date.now() + 15_000;
  while (Date.now() < downloadDeadline && !existsSync(exportedPath)) await sleep(150);
  assert.ok(existsSync(exportedPath), `map.json was not downloaded into ${browser.downloads}; files: ${existsSync(browser.downloads) ? readdirSync(browser.downloads).join(', ') : '(no download dir)'}`);
  const exported = JSON.parse(readFileSync(exportedPath, 'utf8'));
  assert.equal(exported.kind, 'aio-session');
  assert.equal(exported.formatVersion, 2);
  assert.equal(exported.seed, '123');
  assert.equal(exported.mcVersion, '26.3');
  assert.ok(exported.features.includes('loot_markers'));
  assert.equal(exported.theme, 'light');
  assert.equal(exported.locale, 'zh');
  assert.ok(exported.zoom > 1 / 16);
  pass('Export session downloads a valid aio-session v2 map.json with the current zoom, theme, locale and loot settings');

  // 6. Full reload: server-side session + localStorage restore the workspace.
  await d.navigate(`${base}/?restore=1`);
  await d.waitForFunction("document.querySelector('#map-version') && document.querySelectorAll('#map-version option').length >= 15 && document.querySelector('#map').width > 100", { timeoutMs: 30_000 });
  await waitCanvasLoaded('restored session');
  await d.waitForFunction("document.querySelector('#map-version').selectedOptions[0].textContent.trim() === '26.3' && document.querySelector('#map-seed').value === '123' && !!document.querySelector('#map-loot-misc')", { timeoutMs: 15_000 });
  const restored = await uiState();
  assert.equal(restored.lang, 'zh-CN');
  assert.equal(restored.theme, 'light');
  assert.equal(restored.seed, '123');
  assert.equal(restored.version, '26.3');
  assert.equal(restored.dim, '0');
  assert.equal(restored.lootHidden, false);
  assert.equal(restored.lootMarkers, true);
  assert.deepEqual(restored.checkedFeatures.map((id) => featureKeys.get(id)).sort(), [...storedWithLoot.features].sort());
  assert.equal(restored.errors.length, 0);
  await sleep(1000);
  await waitCanvasLoaded('restored canvas settle');
  await screenshot('03-restored-light.png');
  pass('full reload restores seed/version, zoom, theme, Chinese locale and enabled loot layer from persisted state');

  await d.clickElement('#theme-toggle');
  await d.waitForFunction("document.documentElement.dataset.theme === 'dark'");
  await waitStored((s) => s.theme === 'dark', 'dark theme autosave');
  await sleep(400);
  await waitCanvasLoaded('dark theme');
  await screenshot('04-restored-dark.png');
  pass('theme change after restore autosaves (dark)');

  await installNetworkProbe();

  // 7. Other dimensions use the same controls and native renderer.
  mark = await callCount();
  await d.execute(`
    const dim = document.querySelector('#map-dim');
    dim.value = '-1';
    dim.dispatchEvent(new Event('change', { bubbles: true }));
    return dim.value;
  `);
  await d.waitForFunction("document.querySelector('#map-y').value === '64'");
  const netherCall = await waitForRpc((c) => c.op === 'renderTiles' && c.args?.dim === -1, 'Nether tiles', { after: mark });
  await waitStored((s) => s.dim === -1, 'Nether dimension autosave');
  const netherCanvas = await waitCanvasLoaded('Nether');
  assert.notEqual(netherCanvas.hash, configuredCanvas.hash);
  assert.equal(netherCall.args.dim, -1);
  assert.equal((await uiState()).allFeatures, 29, 'feature list stays visible across dimensions');
  pass('dimension selector switches to the Nether, requests native dim -1 tiles, keeps all 29 feature toggles');

  mark = await callCount();
  await d.execute(`
    const dim = document.querySelector('#map-dim');
    dim.value = '0';
    dim.dispatchEvent(new Event('change', { bubbles: true }));
    return dim.value;
  `);
  await d.waitForFunction("document.querySelector('#map-y').value === '256'");
  await waitForRpc((c) => c.op === 'renderTiles' && c.args?.dim === 0 && c.args?.layer === 0, 'Overworld return tiles', { after: mark });
  await waitStored((s) => s.dim === 0, 'Overworld dimension autosave');
  await waitCanvasLoaded('Overworld return');
  pass('switching back to the Overworld restores its height preset and tiles');

  // 8. Zoom to 1:1 and enable the real terrain/cave layer in Firefox.
  mark = await callCount();
  await d.execute(`
    const button = document.querySelector('#zoom-in');
    for (let i = 0; i < 15; i++) button.click();
    return true;
  `);
  await d.waitForFunction("!document.querySelector('#map-terrain-row').hidden", { timeoutMs: 8_000 });
  await waitForRpc((c) => c.op === 'renderTiles' && c.args?.layer === 0 && c.args?.tiles?.[0]?.scale === 1, '1:1 biome tiles', { after: mark, timeoutMs: 45_000 });
  await sleep(350);
  const zoomedBiome = await waitCanvasLoaded('1:1 biome');
  await screenshot('05-zoom-1to1-biome.png');
  mark = await callCount();
  await d.clickElement('#map-terrain');
  await d.waitForFunction("document.querySelector('#map-terrain').checked && !document.querySelector('#map-terrain-row').hidden");
  const terrainCall = await waitForRpc((c) => c.op === 'renderTiles' && c.args?.layer > 0, 'terrain tiles', { after: mark, timeoutMs: 150_000 });
  await waitStored((s) => s.terrain === true, 'terrain autosave', 20_000);
  assert.equal(terrainCall.args.layer, 2, 'Overworld terrain uses loots caves/surface layer 2');
  assert.equal(terrainCall.args.dim, 0);
  assert.equal((await uiState()).liquidHidden, false, 'liquid-surface option becomes available with terrain at 1:1');
  // Terrain is much heavier than biome tiles under single-threaded WASM. The
  // coarse biome underlay can cover the canvas while shading is still being
  // calculated, so wait for the high-colour terrain payload + idle worker.
  const terrainCanvas = await waitCanvasLoaded('terrain', { timeoutMs: 120_000, minColors: 55 });
  await d.waitForFunction("window.__AIO_WASM__ && window.__AIO_WASM__.pendingCount() === 0", { timeoutMs: 45_000, label: 'terrain worker idle' });
  assert.equal(await d.evaluate('window.__AIO_WASM__.lastError()'), null);
  await sleep(250);
  assert.notEqual(terrainCanvas.hash, zoomedBiome.hash, 'terrain overlay should change the painted map');
  await screenshot('06-terrain-1to1.png');
  pass(`1:1 terrain toggle requests native layer 2 for MC 26.3 and paints the overlaid map (${terrainCanvas.colors} sampled colours)`);

  // 9. Import a session file through the browser file adapter.
  const imported = {
    kind: 'aio-session', version: '1.0.0', formatVersion: 2,
    seed: '987654321', mcVersion: '26.1', dim: 0, y: 128, x: 256, z: -512, zoom: 0.125,
    largeBiomes: true, grid: false, terrain: false, showLiquidSurface: false,
    features: ['village', 'ancient_city', 'loot_markers'],
    lootFilters: { misc: true, template: false, disc: false, sherd: true },
    theme: 'dark', locale: 'en', biomeGroupScheme: 'temperature',
  };
  await d.execute(`
    window.__originalFileClick = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.type === 'file') { this.dataset.testIntercepted = '1'; return; }
      return window.__originalFileClick.apply(this, arguments);
    };
    return true;
  `);
  await d.clickElement('#map-session-import');
  await d.waitForFunction(`!!document.querySelector('input[data-aio-file-input="session"]')`, { timeoutMs: 8_000 });
  mark = await callCount();
  const importPayload = JSON.stringify(imported);
  const supplied = await d.execute(`
    const input = document.querySelector('input[data-aio-file-input="session"]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(importPayload)}], 'import-test.json', { type: 'application/json' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    HTMLInputElement.prototype.click = window.__originalFileClick;
    delete window.__originalFileClick;
    return input.files.length;
  `);
  assert.equal(supplied, 1);
  await d.waitForFunction("document.querySelector('#map-seed').value === '987654321' && document.querySelector('#map-version').selectedOptions[0].textContent.trim() === '26.1' && document.documentElement.lang === 'en'", { timeoutMs: 15_000 });
  await waitForRpc((c) => c.op === 'renderTiles' && c.args?.seed === '987654321' && c.args?.mc === versions.find((v) => v.name === '26.1').id, 'imported world tiles', { after: mark, timeoutMs: 45_000 });
  const importedStored = await waitStored((s) => s.seed === '987654321' && s.mcVersion === '26.1' && s.locale === 'en' && s.theme === 'dark' && s.biomeGroupScheme === 'temperature' && s.terrain === false, 'imported session autosave');
  await waitCanvasLoaded('imported world');
  const afterImport = await uiState();
  assert.equal(afterImport.seed, '987654321');
  assert.equal(afterImport.version, '26.1');
  assert.equal(afterImport.y, '128');
  assert.equal(afterImport.large, true);
  assert.equal(afterImport.grid, false);
  assert.equal(afterImport.terrain, false);
  assert.equal(afterImport.lang, 'en');
  assert.equal(afterImport.theme, 'dark');
  assert.equal(afterImport.scheme, 'temperature');
  assert.deepEqual(afterImport.lootFilters, ['misc', '!template', '!disc', 'sherd']);
  assert.deepEqual(afterImport.checkedFeatures.map((id) => featureKeys.get(id)).sort(), ['ancient_city', 'loot_markers', 'village']);
  assert.equal(importedStored.seed, '987654321');
  assert.equal(afterImport.errors.length, 0);
  pass('file-picker import loads a session JSON, repaints the map, and applies features, filters, theme, locale, grid and biome grouping');

  const calls = await netCalls();
  const ops = [...new Set(calls.map((item) => item.op))].sort();
  report.rpcOps = ops;
  await d.waitForFunction("window.__AIO_WASM__ && window.__AIO_WASM__.pendingCount() === 0", { timeoutMs: 30_000, label: 'WASM worker idle' });
  const wasmDiag = await d.evaluate("({transport:window.__AIO_WASM__.transport,pending:window.__AIO_WASM__.pendingCount(),lastError:window.__AIO_WASM__.lastError()})");
  assert.equal(wasmDiag.transport, 'web-worker-wasm');
  assert.equal(wasmDiag.pending, 0);
  assert.equal(wasmDiag.lastError, null, `WASM RPC error: ${wasmDiag.lastError}`);
  assert.deepEqual(await d.evaluate('window.__testNet.errors'), [], 'no uncaught page errors during interactions');
  assert.ok(ops.includes('renderTiles') && ops.includes('lootChests'), 'expected real render and loot RPCs');
  pass(`pure static Firefox/WASM exercised: ${ops.join(', ')}; Worker transport=${wasmDiag.transport}, zero RPC failures or uncaught page errors`);

  report.ok = true;
  return report;
}

let failure;
try {
  await run();
} catch (error) {
  failure = error;
  console.error('\nFirefox acceptance FAILED:', error && error.stack ? error.stack : error);
  if (d) {
    try {
      const state = await uiState();
      const calls = await netCalls();
      console.error('UI state:', JSON.stringify(state));
      console.error('Recent RPCs:', JSON.stringify(calls.slice(-12)));
      await screenshot('failure.png');
    } catch (diagnosticError) {
      console.error('Could not collect diagnostics:', diagnosticError.message);
    }
  }
} finally {
  if (browser) {
    report.firefoxDiagnostics = browser.diagnostics();
    await browser.close();
  }
  if (site) await site.close().catch(() => {});
  try {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path.join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch { /* best-effort report */ }
}
if (failure) process.exitCode = 1;
else console.log(`\nFirefox E2E passed: ${report.checks.length} checks, ${report.screenshots.length} screenshots.\n`);
