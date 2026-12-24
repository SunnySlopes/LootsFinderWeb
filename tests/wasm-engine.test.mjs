// Pure WebAssembly engine regression/parity tests.
// Loads the exact embedded wasm/ artifact used by the browser and compares every case
// against golden outputs produced by the original native Windows engine.
// No native executable or Node server is used here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { openWasmEngine } from './wasm-engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(path.join(HERE, 'fixtures', 'native-engine-v1.json'), 'utf8'));
const wasm = await openWasmEngine();
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function canonical(value) {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

test('the deployed WASM artifact exposes the matching engine ABI and boots without a native host', () => {
  assert.equal(wasm.abi, 1);
  assert.equal(typeof wasm.engine._aio_call, 'function');
  assert.equal(typeof wasm.engine._aio_free, 'function');
  assert.ok(wasm.heapBytes() >= 32 * 1024 * 1024, 'initial WASM memory should boot inside constrained Toy preview iframes');
  assert.ok(wasm.heapBytes() < 256 * 1024 * 1024, 'initial WASM memory should stay well below the old 256 MiB reservation');
  const versions = wasm.invoke('versions');
  assert.equal(versions.ok, true);
  assert.ok(versions.result.length >= 30);
});

for (const entry of fixture.cases) {
  test(`native parity: ${entry.name}`, () => {
    const started = performance.now();
    const envelope = wasm.invoke(entry.op, entry.args);
    const elapsedMs = performance.now() - started;
    assert.equal(envelope.ok, true, `${entry.op}: ${envelope.error}`);
    let actualBytes;
    if (entry.kind === 'binary') {
      assert.ok(Buffer.isBuffer(envelope.bin), `${entry.name} must return raw bytes after base64 transport decode`);
      actualBytes = envelope.bin;
    } else {
      assert.equal(typeof envelope.result !== 'undefined', true);
      if (entry.count !== undefined) assert.equal(envelope.result.length, entry.count, `${entry.name} result count`);
      actualBytes = Buffer.from(JSON.stringify(canonical(envelope.result)), 'utf8');
    }
    assert.equal(actualBytes.length, entry.bytes, `${entry.name} byte length`);
    assert.equal(sha256(actualBytes), entry.sha256, `${entry.name} must match the native engine output`);
    // Guard against pathological slowness in CI logs; generous enough for loaded machines.
    assert.ok(elapsedMs < 60_000, `${entry.name} took ${elapsedMs.toFixed(0)}ms`);
  });
}

test('stateful biome colour edits work inside the WASM instance and reset cleanly', () => {
  const initial = wasm.invoke('listBiomeColors', { dim: 0 });
  assert.equal(initial.ok, true);
  const row = initial.result.find((item) => item.name === 'plains') || initial.result[0];
  try {
    assert.equal(wasm.invoke('setBiomeColor', { id: row.id, r: 1, g: 2, b: 3 }).ok, true);
    const changed = wasm.invoke('listBiomeColors', { dim: 0 }).result.find((item) => item.id === row.id);
    assert.deepEqual([changed.r, changed.g, changed.b], [1, 2, 3]);
    assert.equal(wasm.invoke('dimBiomeColors').ok, true);
    const dimmed = wasm.invoke('listBiomeColors', { dim: 0 }).result.find((item) => item.id === row.id);
    assert.notDeepEqual([dimmed.r, dimmed.g, dimmed.b], [1, 2, 3]);
  } finally {
    assert.equal(wasm.invoke('resetBiomeColors').ok, true);
  }
  const reset = wasm.invoke('listBiomeColors', { dim: 0 }).result.find((item) => item.id === row.id);
  assert.deepEqual([reset.r, reset.g, reset.b], [row.r, row.g, row.b]);
});

test('C++ exceptions become {ok:false,error} envelopes and the WASM instance remains usable', () => {
  for (const expected of fixture.errors) {
    const envelope = wasm.invoke(expected.op, expected.args);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error, expected.error);
  }
  // A bad call must not unwind out of WASM/abort the module.
  assert.equal(wasm.invoke('versions').ok, true);
  assert.equal(wasm.invoke('biomeAt', { mc: fixture.mc, seed: '123', dim: 0, largeBiomes: false, x: 0, y: 64, z: 0 }).ok, true);
});

test('large responses and growing heap remain intact for repeated tile batches', () => {
  const args = {
    mc: fixture.mc, seed: '123', dim: 0, largeBiomes: false, y: 64,
    layer: 0, showLiquidSurface: false, sx: 128, sz: 128,
    tiles: [{ scale: 16, x: -16, z: -16 }, { scale: 16, x: 0, z: 0 }, { scale: 16, x: 16, z: 16 }],
  };
  for (let round = 0; round < 3; round++) {
    const envelope = wasm.invoke('renderTiles', args);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.bin.length, 3 * 128 * 128 * 4);
    assert.equal(envelope.bin[3], 255);
  }
  assert.equal(wasm.invoke('versions').ok, true);
});
