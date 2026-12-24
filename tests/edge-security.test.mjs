// Unit checks for the Edge enhanced-security timing classifier and probe.
// Node 24 can import the erasable TypeScript module directly; no dependencies.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EDGE_SECURITY_TOAST_MS,
  isEdgeEnhancedSecurityTiming,
  probeEdgeSecurity,
} from '../upstream/src/edge-security.ts';

const WASM_RESULT = -24_469_119;

test('Edge enhanced-security warning is a timed, non-blocking notice', () => {
  assert.equal(EDGE_SECURITY_TOAST_MS, 10_000);
});

test('timing classifier detects the interpreter-like WASM slowdown only on Edge', () => {
  // Representative normal Edge: both loops JIT-compiled, ratio near one.
  assert.equal(isEdgeEnhancedSecurityTiming(true, 45, 50, WASM_RESULT, WASM_RESULT), false);
  // Representative JITless Edge: WASM is much slower in absolute terms and
  // runs at roughly 0.3-0.65x of the JITless JavaScript interpreter.
  assert.equal(isEdgeEnhancedSecurityTiming(true, 450, 800, WASM_RESULT, WASM_RESULT), true);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 180, 280, WASM_RESULT, WASM_RESULT), true);
  // Only Microsoft Edge is eligible.
  assert.equal(isEdgeEnhancedSecurityTiming(false, 450, 800, WASM_RESULT, WASM_RESULT), false);
});

test('timing classifier rejects bad results, tiny durations, and noisy ratios', () => {
  assert.equal(isEdgeEnhancedSecurityTiming(true, 450, 800, WASM_RESULT, 123), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 450, 800, 123, WASM_RESULT), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 20, 40, WASM_RESULT, WASM_RESULT), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 100, 50, WASM_RESULT, WASM_RESULT), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 10, 1000, WASM_RESULT, WASM_RESULT), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, Number.NaN, 800, WASM_RESULT, WASM_RESULT), false);
  assert.equal(isEdgeEnhancedSecurityTiming(true, 450, 0, WASM_RESULT, WASM_RESULT), false);
});

test('probe skips the benchmark for non-Edge user agents', () => {
  const never = () => {
    throw new Error('the non-Edge path must not read the clock or run a benchmark');
  };
  const firefox = probeEdgeSecurity('Mozilla/5.0 Firefox/162.0', never);
  assert.deepEqual(firefox, {
    isEdge: false,
    likelyEnhancedSecurity: false,
    wasmMs: null,
    jsMs: null,
    wasmToJsRatio: null,
  });
  const chrome = probeEdgeSecurity('Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36', never);
  assert.equal(chrome.isEdge, false);
  assert.equal(chrome.likelyEnhancedSecurity, false);
});

test('the embedded benchmark runs and is classified as normal under Node JIT', () => {
  const probe = probeEdgeSecurity(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/119.0.0.0 Safari/537.36 Edg/119.0.0.0',
  );
  assert.equal(probe.isEdge, true);
  assert.ok(probe.wasmMs > 0, 'WASM benchmark duration was measured');
  assert.ok(probe.jsMs > 0, 'JavaScript baseline duration was measured');
  assert.ok(probe.wasmToJsRatio > 0);
  assert.equal(probe.likelyEnhancedSecurity, false, 'normal JIT timings must not trigger the warning');
});
