// Fast structural checks for the root-hosted, directly-openable static site.
// The real-browser file:// acceptance test lives in tests/file-open.e2e.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((match) => match[1]);

test('root index.html is the app itself, not a redirect or ES-module host', () => {
  assert.doesNotMatch(html, /http-equiv\s*=\s*["']?refresh/i);
  assert.doesNotMatch(html, /location\.replace\s*\(/);
  assert.equal(existsSync(path.join(ROOT, 'web')), false, 'the old web/ subdirectory must not shadow the root site');

  const bridge = scripts.find((attrs) => /\bsrc="\.\/web-bridge\.js"/.test(attrs));
  assert.ok(bridge, 'the browser bridge loads before the app');
  assert.doesNotMatch(bridge, /\btype="module"/);

  const apps = scripts.filter((attrs) => /\bsrc="\.\/assets\/index-[^"]+\.js"/.test(attrs));
  assert.equal(apps.length, 1, 'exactly one built frontend entry is referenced');
  assert.match(apps[0], /\bdefer\b/);
  assert.doesNotMatch(apps[0], /\btype="module"/, 'file:// pages cannot load an external ES module in Chrome');

  const js = /src="\.\/(assets\/index-[^"]+\.js)"/.exec(apps[0]);
  assert.ok(existsSync(path.join(ROOT, js[1])), `${js[1]} exists`);
  const css = /href="\.\/(assets\/index-[^"]+\.css)"/.exec(html);
  assert.ok(css, 'the built stylesheet is linked');
  assert.ok(existsSync(path.join(ROOT, css[1])), `${css[1]} exists`);
});

test('the root WASM script embeds the engine and needs no sibling fetch or network', () => {
  const gluePath = path.join(ROOT, 'wasm', 'aio_engine.js');
  assert.ok(existsSync(gluePath));
  assert.equal(existsSync(path.join(ROOT, 'wasm', 'aio_engine.wasm')), false, 'the runtime no longer depends on a separate .wasm file');
  const glue = readFileSync(gluePath, 'utf8');
  const embedded = /function findWasmBinary\(\)\{return "data:application\/wasm;base64,([A-Za-z0-9+/=]+)"\}/.exec(glue);
  assert.ok(embedded, 'the glue returns the embedded application/wasm data URL');
  const wasm = Buffer.from(embedded[1], 'base64');
  assert.ok(wasm.length > 2_000_000);
  assert.equal(wasm.subarray(0, 4).toString('hex'), '0061736d', 'the embedded payload is a WASM binary');
  assert.equal(glue.includes('locateFile("aio_engine.wasm")'), false);
});
