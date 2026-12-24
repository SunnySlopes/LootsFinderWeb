// Turn Emscripten's aio_engine.js + aio_engine.wasm pair into one classic
// browser script with the WASM bytes embedded as a data URL. This is the same
// shape as Emscripten's -sSINGLE_FILE=1 output and lets index.html run from
// file:// without fetch()ing a sibling .wasm file.
//
// Usage:
//   node scripts/embed-wasm.mjs [directory]
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.resolve(process.argv[2] || path.join(ROOT, 'wasm'));
const glueFile = path.join(directory, 'aio_engine.js');
const wasmFile = path.join(directory, 'aio_engine.wasm');

const glue = await readFile(glueFile, 'utf8');
const wasm = await readFile(wasmFile);
const loader = 'function findWasmBinary(){return locateFile("aio_engine.wasm")}';

if (!glue.includes(loader)) {
  throw new Error(`${glueFile} does not contain the expected Emscripten WASM loader`);
}
if (wasm.length < 8 || wasm.readUInt32LE(0) !== 0x6d736100) {
  throw new Error(`${wasmFile} is not a WebAssembly binary`);
}

// application/wasm lets browsers use streaming compilation for the data URL
// instead of logging a failed MIME probe and falling back to ArrayBuffer.
const dataUrl = `data:application/wasm;base64,${wasm.toString('base64')}`;
const embedded = glue.replace(
  loader,
  `function findWasmBinary(){return ${JSON.stringify(dataUrl)}}`,
);
if (embedded === glue) throw new Error('WASM embedding made no changes');

await writeFile(glueFile, embedded, 'utf8');
await rm(wasmFile);
const size = (await stat(glueFile)).size;
console.log(`Embedded ${wasm.length.toLocaleString('en-US')} WASM bytes into ${path.relative(ROOT, glueFile)} (${size.toLocaleString('en-US')} bytes).`);
