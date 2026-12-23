// Node-side loader for the exact WASM artifact deployed in web/wasm. Used by
// parity/unit tests; production uses web/aio-worker.js instead.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WASM_DIR = path.join(ROOT, 'web', 'wasm');

export async function openWasmEngine({ wasmDir = WASM_DIR } = {}) {
  const glue = path.join(wasmDir, 'aio_engine.js');
  const mod = { exports: {} };
  // The Emscripten glue is a classic script; evaluate it in this module's
  // scope so we can use it from Node without changing its browser build flags.
  const load = new Function('module', 'exports', 'require', '__filename', '__dirname', readFileSync(glue, 'utf8'));
  load(mod, mod.exports, createRequire(import.meta.url), glue, wasmDir);
  const create = mod.exports.default || mod.exports;
  const engine = await create({ locateFile: (name) => path.join(wasmDir, name) });

  function invoke(op, args) {
    const opPtr = engine.stringToNewUTF8(String(op));
    let argsPtr = 0;
    try {
      if (args !== undefined) argsPtr = engine.stringToNewUTF8(JSON.stringify(args));
      const outPtr = engine._aio_call(opPtr, argsPtr);
      if (!outPtr) throw new Error('WASM engine returned null envelope');
      const text = engine.UTF8ToString(outPtr);
      engine._aio_free(outPtr);
      const envelope = JSON.parse(text);
      if (envelope && typeof envelope.bin === 'string') envelope.bin = Buffer.from(envelope.bin, 'base64');
      return envelope;
    } finally {
      if (opPtr) engine._free(opPtr);
      if (argsPtr) engine._free(argsPtr);
    }
  }

  /** Call an op; throws on {ok:false}; returns the result or Buffer for binary ops. */
  function call(op, args) {
    const envelope = invoke(op, args);
    if (!envelope.ok) throw new Error(envelope.error || 'engine-error');
    return typeof envelope.bin === 'object' ? envelope.bin : envelope.result;
  }

  return {
    engine,
    invoke,
    call,
    abi: engine._aio_abi_version(),
    heapBytes: () => engine.HEAPU8.byteLength,
  };
}
