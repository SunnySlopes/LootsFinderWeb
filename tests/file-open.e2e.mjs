// Real-browser acceptance for the "double-click the root index.html" workflow.
// Opens file:///.../index.html in every installed Chrome/Edge through an
// isolated headless Chromium profile (no --allow-file-access-from-files),
// waits for real map tiles, then changes the seed and checks the repaint,
// autosave, and readable canvas. Uses only Node + Chrome DevTools Protocol.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_ROOT = path.join(ROOT, 'test-results', 'file-open');
mkdirSync(OUTPUT_ROOT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChromiumBrowsers() {
  const env = process.env;
  const chrome = [
    env.LOOTS_CHROME_PATH,
    process.platform === 'win32' && env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    process.platform === 'win32' && env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
    process.platform === 'win32' && env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const edge = [
    env.LOOTS_EDGE_PATH,
    process.platform === 'win32' && env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.platform === 'win32' && env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    process.platform === 'win32' && env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/opt/microsoft/msedge/microsoft-edge',
  ];
  return [
    { name: 'Chrome', slug: 'chrome', executable: chrome.filter(Boolean).find((candidate) => existsSync(candidate)) },
    { name: 'Edge', slug: 'edge', executable: edge.filter(Boolean).find((candidate) => existsSync(candidate)) },
  ].filter((browser) => browser.executable);
}

const browsers = findChromiumBrowsers();
if (!browsers.length) {
  console.log('SKIP Chromium file:// acceptance: Chrome/Edge was not found (set LOOTS_CHROME_PATH or LOOTS_EDGE_PATH).');
  process.exit(0);
}

function pass(report, message) {
  report.checks.push(message);
  console.log(`  PASS  [${report.browser}] ${message}`);
}

async function runBrowser(browser) {
  const report = { browser: browser.name, executable: browser.executable, checks: [], ok: false };
  const output = path.join(OUTPUT_ROOT, browser.slug);
  mkdirSync(output, { recursive: true });
  const profile = await mkdtemp(path.join(tmpdir(), `loots-${browser.slug}-file-`));
  const target = pathToFileURL(path.join(ROOT, 'index.html')).href;
  const child = spawn(browser.executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--window-size=1440,960', target,
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let processOutput = '';
  child.stderr.on('data', (chunk) => { processOutput += chunk.toString(); });
  let ws;
  let failure;

  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 240 && !existsSync(portFile); i++) await sleep(50);
    if (!existsSync(portFile)) throw new Error(`DevTools port did not appear.\n${processOutput}`);
    // Windows can briefly report EBUSY/EPERM while Chromium is still writing the file.
    let portText = '';
    for (let i = 0; i < 60 && !portText.trim(); i++) {
      try {
        portText = await readFile(portFile, 'utf8');
      } catch (error) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      }
      if (!portText.trim()) await sleep(50);
    }
    const port = portText.split(/\r?\n/)[0].trim();
    if (!port) throw new Error(`DevTools port file stayed unreadable.\n${processOutput}`);

    let pages = [];
    for (let i = 0; i < 100; i++) {
      pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (pages.some((page) => page.type === 'page' && page.url.startsWith('file:'))) break;
      await sleep(100);
    }
    const page = pages.find((item) => item.type === 'page' && item.url.startsWith('file:'));
    if (!page) throw new Error(`File page not found: ${JSON.stringify(pages)}`);
    report.pageUrl = page.url;

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let nextId = 1;
    const waiting = new Map();
    const exceptions = [];
    const consoleErrors = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = waiting.get(message.id);
        if (!pending) return;
        waiting.delete(message.id);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        exceptions.push(`${details.text}: ${details.exception?.description || ''}`);
      } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        consoleErrors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
      }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) {
        throw new Error(`${result.exceptionDetails.text}: ${result.exceptionDetails.exception?.description || ''}`);
      }
      return result.result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');

    const statsExpression = `(() => {
      const canvas = document.querySelector('#map');
      const out = {
        ready: !!(document.querySelector('#map-version') && document.querySelectorAll('#map-version option').length >= 15 && canvas && canvas.width > 100),
        title: document.title,
        protocol: location.protocol,
        pathname: location.pathname,
        versions: document.querySelectorAll('#map-version option').length,
        allFeatures: document.querySelectorAll('#map-loot-row input[data-id], #map-features input[data-id]').length,
        diag: window.__AIO_WASM__ ? { transport: window.__AIO_WASM__.transport, pending: window.__AIO_WASM__.pendingCount(), lastError: window.__AIO_WASM__.lastError(), fallbackReason: window.__AIO_WASM__.fallbackReason() } : null,
        edgeSecurity: window.__AIO_EDGE_SECURITY__ ? {
          isEdge: window.__AIO_EDGE_SECURITY__.isEdge,
          likelyEnhancedSecurity: window.__AIO_EDGE_SECURITY__.likelyEnhancedSecurity,
          wasmMs: window.__AIO_EDGE_SECURITY__.wasmMs,
          jsMs: window.__AIO_EDGE_SECURITY__.jsMs,
          wasmToJsRatio: window.__AIO_EDGE_SECURITY__.wasmToJsRatio,
        } : null,
        warning: (() => { const el = document.querySelector('.toast.is-warning'); return el ? { text: el.textContent, kind: el.dataset.kind } : null; })(),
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

    let initial;
    const initialDeadline = Date.now() + 45_000;
    while (Date.now() < initialDeadline) {
      initial = await evaluate(statsExpression);
      if (initial.ready && initial.blank === 0 && initial.colors >= 20 && initial.diag?.pending === 0 && initial.savedSeed) break;
      await sleep(250);
    }
    const userAgent = await evaluate('navigator.userAgent');
    report.userAgent = userAgent;
    // Chrome reports "HeadlessChrome/" in this mode; Edge also contains
    // "Chrome/" but is distinguished by its "Edg/" token.
    assert.match(userAgent, browser.name === 'Edge' ? /\bEdg\// : /Chrome\//, `the test must run in ${browser.name}`);
    assert.equal(initial.ready, true, 'root index paints the complete app');
    assert.equal(initial.protocol, 'file:', 'opened directly through file://, not a server or redirect');
    assert.match(decodeURIComponent(initial.pathname), /\/index\.html$/i);
    assert.match(initial.title, /1\.0\.0/);
    assert.equal(initial.versions, 15);
    assert.equal(initial.allFeatures, 29);
    assert.ok(initial.width >= 600 && initial.height >= 500, 'desktop map canvas is laid out');
    assert.equal(initial.diag.transport, 'main-thread-wasm', 'file:// uses the embedded main-thread engine without Worker CORS');
    assert.match(initial.diag.fallbackReason, /file:\/\//);
    assert.equal(initial.diag.lastError, null);
    assert.ok(initial.edgeSecurity, 'the Edge-only security probe records diagnostics in the page');
    assert.equal(initial.edgeSecurity.isEdge, browser.name === 'Edge');
    assert.equal(initial.edgeSecurity.likelyEnhancedSecurity, false, `normal ${browser.name} must not be flagged as enhanced security`);
    if (browser.name === 'Edge') {
      assert.ok(initial.edgeSecurity.wasmMs > 0 && initial.edgeSecurity.jsMs > 0);
    } else {
      assert.equal(initial.edgeSecurity.wasmMs, null, 'non-Edge browsers skip the timing probe');
    }
    assert.equal(initial.warning, null, `normal ${browser.name} must not show the Edge enhanced-security warning`);
    assert.equal(initial.blank, 0, 'no background-only pixels remain');
    assert.ok(initial.colors >= 20, `expected rich biome colours, got ${initial.colors}`);
    assert.equal(initial.canvasError, undefined, 'embedded icons keep the file:// canvas origin-clean');
    assert.deepEqual(exceptions, [], 'no uncaught page errors during boot');
    assert.deepEqual(consoleErrors, [], 'no console errors during boot');
    pass(report, `opens file://${decodeURIComponent(initial.pathname)} and paints ${initial.width}×${initial.height} map (${initial.colors} colours, ${initial.diag.transport})`);

    await evaluate(`(() => {
      const seed = document.querySelector('#map-seed');
      seed.value = '123';
      seed.dispatchEvent(new Event('input', { bubbles: true }));
      seed.dispatchEvent(new Event('change', { bubbles: true }));
      return seed.value;
    })()`);
    let changed;
    const changeDeadline = Date.now() + 40_000;
    while (Date.now() < changeDeadline) {
      changed = await evaluate(statsExpression);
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
    assert.equal(changed.warning, null, 'the warning must stay hidden on normal Edge/Chrome');
    assert.deepEqual(exceptions, [], 'no uncaught page errors during interactions');
    assert.deepEqual(consoleErrors, [], 'no console errors during interactions');
    pass(report, 'seed change drives real WASM rendering under file://, autosaves "123", and leaves the canvas readable');

    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(path.join(output, 'direct-file-open.png'), Buffer.from(shot.data, 'base64'));
    report.finalState = changed;
    report.ok = true;
  } catch (error) {
    failure = error;
    console.error(`\n${browser.name} file:// acceptance FAILED:`, error && error.stack ? error.stack : error);
    report.error = String(error);
    if (processOutput.trim()) report.browserStderrTail = processOutput.trim().split(/\r?\n/).slice(-20);
  } finally {
    try { ws?.close(); } catch { /* already closed */ }
    try { child.kill(); } catch { /* already exited */ }
    await sleep(400);
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
    writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  return failure;
}

let failed = false;
const passed = [];
for (const browser of browsers) {
  const failure = await runBrowser(browser);
  if (failure) failed = true;
  else passed.push(browser.name);
}
writeFileSync(path.join(OUTPUT_ROOT, 'summary.json'), `${JSON.stringify({ ok: !failed, tested: browsers.map((browser) => browser.name), passed }, null, 2)}\n`, 'utf8');
if (failed) process.exitCode = 1;
else console.log(`\nFile:// E2E passed in ${passed.join(', ')}: ${passed.length * 2} checks. Reports/screenshots are under ignored test-results/file-open/.\n`);
