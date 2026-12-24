/**
 * Edge's "Enhance your security on the web" mode disables the JIT and runs
 * WebAssembly through an interpreter. There is no browser API that exposes
 * this mode, so for Edge only we time a tiny integer loop and compare the
 * WebAssembly result with the equivalent JavaScript loop.
 *
 * On normal Edge both loops are JIT-compiled and take about the same time
 * (ratio ~0.9-1.1). In enhanced-security mode the WASM interpreter is much
 * slower than even the JITless JavaScript interpreter (ratio ~0.3-0.65), so
 * the combination of absolute time and ratio distinguishes it without relying
 * on CPU speed alone. The probe costs roughly 50-100 ms on normal Edge and
 * about a second on an interpreter before the slow engine starts.
 */

/**
 * How long the top-center warning stays before its CSS animation has faded it
 * out completely. CSS animations keep advancing on the compositor even while
 * the page thread is busy in the WASM interpreter; the JS timer only removes
 * the already-invisible DOM node once the thread is free again.
 */
export const EDGE_SECURITY_TOAST_MS = 10_000;

const BENCH_WASM_BASE64 =
  'AGFzbQEAAAABBgFgAX8BfwMCAQAHCQEFYmVuY2gAAAowAS4BAn9BASECQQAhAQJAA0AgASAATg0BIAJBH2wgAXMhAiABQQFqIQEMAAsLIAIL';
const WARMUP_COUNT = 1_000_000;
const BENCH_COUNT = 30_000_000;
const WARMUP_RESULT = -1_134_758_847;
const BENCH_RESULT = -24_469_119;
const MIN_WASM_MS = 90;
const MAX_SLOWDOWN_RATIO = 0.75;
const MIN_SLOWDOWN_RATIO = 0.2;

export interface EdgeSecurityProbe {
  /** True only for Chromium Edge (its "Edg/" UA token), not Firefox/Chrome. */
  isEdge: boolean;
  likelyEnhancedSecurity: boolean;
  wasmMs: number | null;
  jsMs: number | null;
  wasmToJsRatio: number | null;
}

function jsBench(n: number): number {
  let x = 1;
  for (let i = 0; i < n; i++) x = Math.imul(x, 31) ^ i;
  return x | 0;
}

/**
 * Pure classifier exported for unit tests. `wasmToJsRatio` is WebAssembly
 * duration divided by JavaScript duration for the same 30M-iteration loop.
 */
export function isEdgeEnhancedSecurityTiming(
  isEdge: boolean,
  wasmMs: number,
  jsMs: number,
  wasmResult: number,
  jsResult: number,
): boolean {
  if (!isEdge || wasmResult !== BENCH_RESULT || jsResult !== BENCH_RESULT) return false;
  if (!Number.isFinite(wasmMs) || !Number.isFinite(jsMs) || wasmMs <= 0 || jsMs <= 0) return false;
  const ratio = wasmMs / jsMs;
  return wasmMs >= MIN_WASM_MS && ratio >= MIN_SLOWDOWN_RATIO && ratio < MAX_SLOWDOWN_RATIO;
}

/**
 * Runs only for Edge. Never throws: a failed/unsupported probe is reported as
 * "not detected" and lets the app continue normally.
 */
export function probeEdgeSecurity(
  userAgent: string = navigator.userAgent,
  now: () => number = () => performance.now(),
): EdgeSecurityProbe {
  const isEdge = /\bEdg\//.test(userAgent);
  const negative: EdgeSecurityProbe = {
    isEdge,
    likelyEnhancedSecurity: false,
    wasmMs: null,
    jsMs: null,
    wasmToJsRatio: null,
  };
  if (!isEdge) return negative;

  try {
    if (typeof WebAssembly !== 'object') return negative;
    const binary = Uint8Array.from(atob(BENCH_WASM_BASE64), (char) => char.charCodeAt(0));
    const instance = new WebAssembly.Instance(new WebAssembly.Module(binary));
    const bench = instance.exports.bench as (n: number) => number;
    if (bench(WARMUP_COUNT) !== WARMUP_RESULT) return negative;
    if (jsBench(WARMUP_COUNT) !== WARMUP_RESULT) return negative;

    let started = now();
    const wasmResult = bench(BENCH_COUNT);
    const wasmMs = now() - started;

    started = now();
    const jsResult = jsBench(BENCH_COUNT);
    const jsMs = now() - started;

    const wasmToJsRatio = jsMs > 0 ? wasmMs / jsMs : null;
    return {
      isEdge,
      likelyEnhancedSecurity: isEdgeEnhancedSecurityTiming(
        isEdge,
        wasmMs,
        jsMs,
        wasmResult,
        jsResult,
      ),
      wasmMs,
      jsMs,
      wasmToJsRatio,
    };
  } catch {
    return negative;
  }
}
