// Real Edge acceptance for the "Enhance your security on the web" warning.
//
// Launches an isolated headless Edge with the same JITless WebAssembly flags
// Edge uses in enhanced-security mode, opens the root index.html via file://,
// and checks the top-center single-line warning, its 10-second lifetime, and removal.
// The slow WASM engine script is blocked only in this test so the rest of the
// page stays responsive while the notice lifecycle is observed; the full slow
// load is covered separately by the normal Edge/Chrome/Firefox file:// E2E.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'test-results', 'edge-security');
mkdirSync(OUTPUT, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EXPECTED_TOAST_MS = 10_000;

function findEdge() {
  const env = process.env;
  return [
    env.LOOTS_EDGE_PATH,
    process.platform === 'win32' && env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    process.platform === 'win32' && env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    process.platform === 'win32' && env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/opt/microsoft/msedge/microsoft-edge',
  ].filter(Boolean).find((candidate) => existsSync(candidate)) || null;
}

const executable = findEdge();
if (!executable) {
  console.log('SKIP Edge enhanced-security warning acceptance: Microsoft Edge was not found (set LOOTS_EDGE_PATH to run it).');
  process.exit(0);
}

const report = { browser: 'Microsoft Edge', executable, checks: [], ok: false };
const pass = (message) => {
  report.checks.push(message);
  console.log(`  PASS  ${message}`);
};

const profile = await mkdtemp(path.join(tmpdir(), 'loots-edge-security-'));
const target = pathToFileURL(path.join(ROOT, 'index.html')).href;
const child = spawn(executable, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--window-size=1440,960', '--js-flags=--jitless --edge-wasm-jitless', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
let processOutput = '';
child.stderr.on('data', (chunk) => { processOutput += chunk.toString(); });
let ws;
let failure;

try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 240 && !existsSync(portFile); i++) await sleep(50);
  if (!existsSync(portFile)) throw new Error(`Edge DevTools port did not appear.\n${processOutput}`);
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
  if (!port) throw new Error(`Edge DevTools port file stayed unreadable.\n${processOutput}`);

  let pages = [];
  for (let i = 0; i < 100; i++) {
    pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (pages.some((item) => item.type === 'page')) break;
    await sleep(100);
  }
  const page = pages.find((item) => item.type === 'page');
  if (!page) throw new Error(`Edge page not found: ${JSON.stringify(pages)}`);

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const waiting = new Map();
  const exceptions = [];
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
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  // Keep the page responsive after the warning is shown so we can observe its
  // complete show → fade → remove lifecycle without waiting for the slow engine.
  await send('Network.setBlockedURLs', { urls: ['*wasm/aio_engine.js*'] });

  const started = Date.now();
  await send('Page.navigate', { url: target });
  const stateExpression = `(() => {
    const toast = document.querySelector('.toast.is-warning');
    const style = toast ? getComputedStyle(toast) : null;
    const rect = toast ? toast.getBoundingClientRect() : null;
    const probe = window.__AIO_EDGE_SECURITY__ || null;
    return {
      href: location.href,
      protocol: location.protocol,
      userAgent: navigator.userAgent,
      diag: probe ? {
        isEdge: probe.isEdge,
        likelyEnhancedSecurity: probe.likelyEnhancedSecurity,
        wasmMs: probe.wasmMs,
        jsMs: probe.jsMs,
        wasmToJsRatio: probe.wasmToJsRatio,
      } : null,
      toast: toast ? {
        text: toast.textContent,
        kind: toast.dataset.kind,
        role: toast.getAttribute('role'),
        leaving: toast.classList.contains('is-leaving'),
        opacity: style.opacity,
        whiteSpace: style.whiteSpace,
        width: rect.width,
        height: rect.height,
        right: innerWidth - rect.right,
        bottom: innerHeight - rect.bottom,
        top: rect.top,
        left: rect.left,
        horizontalCenterOffset: rect.left + rect.width / 2 - innerWidth / 2,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
      } : null,
    };
  })()`;

  let firstSeenAt = null;
  let lastVisibleAt = null;
  let hiddenAt = null;
  let visibleSnapshot = null;
  let hiddenSnapshot = null;
  let screenshotTaken = false;
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const state = await evaluate(stateExpression);
    if (state.toast && !state.toast.leaving) {
      if (firstSeenAt === null) firstSeenAt = Date.now();
      lastVisibleAt = Date.now();
      visibleSnapshot = state;
      if (!screenshotTaken) {
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await writeFile(path.join(OUTPUT, 'warning.png'), Buffer.from(shot.data, 'base64'));
        screenshotTaken = true;
      }
    }
    if (firstSeenAt !== null && !state.toast) {
      hiddenAt = Date.now();
      hiddenSnapshot = state;
      break;
    }
    await sleep(80);
  }

  assert.ok(visibleSnapshot, 'the Edge enhanced-security warning appeared');
  assert.match(visibleSnapshot.userAgent, /\bEdg\//, 'the page is running in Microsoft Edge');
  assert.equal(visibleSnapshot.protocol, 'file:');
  assert.equal(visibleSnapshot.diag?.isEdge, true);
  assert.equal(visibleSnapshot.diag?.likelyEnhancedSecurity, true, 'the JITless Edge interpreter was detected');
  assert.ok(visibleSnapshot.diag.wasmMs >= 90, `WASM interpreter timing should be clearly slow: ${visibleSnapshot.diag.wasmMs}ms`);
  assert.ok(visibleSnapshot.diag.wasmToJsRatio > 0.2 && visibleSnapshot.diag.wasmToJsRatio < 0.75);
  assert.equal(visibleSnapshot.toast.kind, 'warning');
  assert.equal(visibleSnapshot.toast.role, 'status', 'the notice is a non-blocking status message');
  assert.match(visibleSnapshot.toast.text, /Microsoft Edge/);
  assert.match(visibleSnapshot.toast.text, /(增强安全性|enhanced security)/i);
  assert.equal(visibleSnapshot.toast.whiteSpace, 'nowrap', 'the warning is rendered on one line');
  assert.ok(visibleSnapshot.toast.height < 48, `warning height ${visibleSnapshot.toast.height}px should be a single line`);
  assert.ok(visibleSnapshot.toast.width < visibleSnapshot.toast.viewportWidth, 'the one-line notice fits the viewport');
  assert.ok(visibleSnapshot.toast.top >= 0 && visibleSnapshot.toast.top <= 48, `the notice pops up near the top: top=${visibleSnapshot.toast.top}px`);
  assert.ok(Math.abs(visibleSnapshot.toast.horizontalCenterOffset) <= 2, 'the notice is horizontally centered at the top');
  assert.ok(visibleSnapshot.toast.left >= 0 && visibleSnapshot.toast.right >= 0, 'the notice sits inside the viewport');
  assert.ok(visibleSnapshot.toast.bottom > visibleSnapshot.toast.viewportHeight / 2, 'the notice is not anchored at the bottom');
  assert.ok(screenshotTaken);
  pass(`JITless Edge detected (WASM ${visibleSnapshot.diag.wasmMs.toFixed(0)}ms, JS ${visibleSnapshot.diag.jsMs.toFixed(0)}ms, ratio ${visibleSnapshot.diag.wasmToJsRatio.toFixed(2)}); warning shown at the top center as one ${Math.round(visibleSnapshot.toast.width)}×${Math.round(visibleSnapshot.toast.height)}px line`);

  assert.ok(hiddenAt, 'the warning automatically disappeared');
  const visibleMs = hiddenAt - firstSeenAt;
  assert.ok(visibleMs >= EXPECTED_TOAST_MS - 1_500, `warning stayed too briefly: ${visibleMs}ms`);
  assert.ok(visibleMs <= EXPECTED_TOAST_MS + 3_000, `warning stayed too long: ${visibleMs}ms`);
  assert.equal(hiddenSnapshot.toast, null);
  assert.equal(hiddenSnapshot.diag?.likelyEnhancedSecurity, true, 'diagnostics remain available after auto-dismiss');
  assert.deepEqual(exceptions, [], 'no uncaught page errors while showing or hiding the warning');
  pass(`warning auto-dismissed after ${visibleMs}ms (${lastVisibleAt - firstSeenAt}ms last visible + 200ms fade)`);

  report.firstSeenMs = firstSeenAt - started;
  report.hiddenMs = hiddenAt - started;
  report.visibleMs = visibleMs;
  report.diagnostics = visibleSnapshot.diag;
  report.warning = visibleSnapshot.toast;
  report.ok = true;
} catch (error) {
  failure = error;
  console.error('\nEdge enhanced-security warning acceptance FAILED:', error && error.stack ? error.stack : error);
  report.error = String(error);
  if (processOutput.trim()) report.browserStderrTail = processOutput.trim().split(/\r?\n/).slice(-20);
} finally {
  try { ws?.close(); } catch { /* already closed */ }
  try { child.kill(); } catch { /* already exited */ }
  await sleep(350);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
  writeFileSync(path.join(OUTPUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
if (failure) process.exitCode = 1;
else console.log(`\nEdge enhanced-security warning E2E passed: ${report.checks.length} checks. Report/screenshot are under ignored test-results/edge-security/.\n`);
