/*
 * Loots Finder Web — in-browser native engine worker.
 *
 * Loads the Emscripten WebAssembly build of the original cubiomes + loots
 * engine (aio_call C ABI) directly in this Worker. No HTTP API, Node process,
 * native executable or remote service is involved.
 *
 * The engine is single-threaded and synchronous. Keeping it in a dedicated
 * Worker leaves the page responsive while large tile batches or deep loot
 * evaluations run. Requests are naturally serialized by the Worker event loop.
 */
'use strict';

var enginePromise = null;

function bootEngine() {
  if (!enginePromise) {
    enginePromise = (async function () {
      importScripts('wasm/aio_engine.js');
      if (typeof createAioEngine !== 'function') {
        throw new Error('WASM 引擎胶水脚本未导出 createAioEngine');
      }
      var wasmBase = new URL('wasm/', self.location.href).href;
      var engine = await createAioEngine({
        locateFile: function (name) { return wasmBase + name; },
      });
      if (typeof engine._aio_call !== 'function' || typeof engine._aio_free !== 'function') {
        throw new Error('WASM 引擎缺少 aio_call/aio_free 导出');
      }
      if (engine._aio_abi_version() !== 1) {
        throw new Error('WASM 引擎 ABI 与网页桥接不匹配');
      }
      return engine;
    })();
  }
  return enginePromise;
}

function invoke(engine, op, args) {
  var opPtr = engine.stringToNewUTF8(String(op));
  var argsPtr = 0;
  try {
    if (args !== undefined) argsPtr = engine.stringToNewUTF8(JSON.stringify(args));
    var outPtr = engine._aio_call(opPtr, argsPtr);
    if (!outPtr) throw new Error('WASM 引擎返回空指针');
    var text = engine.UTF8ToString(outPtr);
    engine._aio_free(outPtr);
    return JSON.parse(text);
  } finally {
    // Emscripten malloc pointers from this request. The envelope result owns
    // its own independent allocation and has already been copied to JS above.
    if (opPtr) engine._free(opPtr);
    if (argsPtr) engine._free(argsPtr);
  }
}

function base64ToBytes(text) {
  var binary = atob(text);
  var length = binary.length;
  var bytes = new Uint8Array(length);
  for (var i = 0; i < length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

self.onmessage = async function (event) {
  var message = event.data || {};
  var id = message.id;
  var op = message.op;
  var args = message.args;
  try {
    var engine = await bootEngine();
    var envelope = invoke(engine, op, args);
    if (!envelope || envelope.ok !== true) {
      self.postMessage({ id: id, ok: false, error: (envelope && envelope.error) || 'engine-error' });
      return;
    }
    if (typeof envelope.bin === 'string') {
      var bytes = base64ToBytes(envelope.bin);
      self.postMessage({ id: id, ok: true, bin: bytes.buffer }, [bytes.buffer]);
      return;
    }
    self.postMessage({ id: id, ok: true, result: envelope.result === undefined ? null : envelope.result });
  } catch (error) {
    var detail = error && error.message ? error.message : String(error);
    self.postMessage({ id: id, ok: false, error: detail || 'wasm-engine-error' });
  }
};
