// Node-side loader for the exact WASM artifact deployed in wasm/aio_engine.js.
// Used by parity/unit tests; production uses aio-worker.js (or the main-thread
// fallback in web-bridge.js when the page was opened from file://).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WASM_DIR = path.join(ROOT, 'wasm');

export async function openWasmEngine({ wasmDir = WASM_DIR } = {}) {
  const glue = path.join(wasmDir, 'aio_engine.js');
  const mod = { exports: {} };
  // The Emscripten glue is a classic script; evaluate it in this module's
  // scope so we can use it from Node without changing its browser build flags.
  const source = readFileSync(glue, 'utf8');
  const embedded = /"data:application\/wasm;base64,([A-Za-z0-9+/=]+)"/.exec(source);
  if (!embedded) throw new Error('aio_engine.js does not contain the embedded WASM payload');
  const load = new Function('module', 'exports', 'require', '__filename', '__dirname', source);
  load(mod, mod.exports, createRequire(import.meta.url), glue, wasmDir);
  const create = mod.exports.default || mod.exports;
  const wasmBinary = Buffer.from(embedded[1], 'base64');
  const engine = await create({
    instantiateWasm(imports, receiveInstance) {
      WebAssembly.instantiate(wasmBinary, imports).then(
        ({ instance, module }) => receiveInstance(instance, module),
        (error) => { throw error; },
      );
      return {};
    },
  });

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
