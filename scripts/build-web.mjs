// Rebuild the browser frontend from upstream/src and stage its hashed assets
// into the repository-root assets/ folder. The root index.html, bridge, icons,
// and embedded-WASM engine are the static site and can be opened via file://.
//
// Usage (only needed when changing frontend source):
//   npm install --include=dev
//   npm run build:web
import { existsSync, readdirSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'upstream');
const SITE = ROOT;
const stage = await mkdtemp(path.join(tmpdir(), 'loots-finder-web-build-'));

try {
  await build({
    root: SOURCE,
    configFile: false,
    base: './',
    logLevel: 'info',
    build: {
      outDir: stage,
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: false,
      // Keep CSS as a separate stylesheet; the single JS entry is validated
      // below and loaded as a classic script so file:// works without CORS.
      modulePreload: false,
    },
  });

  const builtHtml = await readFile(path.join(stage, 'index.html'), 'utf8');
  const jsMatch = /src="((?:\.\/|\/)?assets\/index-[^"]+\.js)"/.exec(builtHtml);
  const cssMatch = /href="((?:\.\/|\/)?assets\/index-[^"]+\.css)"/.exec(builtHtml);
  if (!jsMatch || !cssMatch) throw new Error('Built index.html is missing hashed asset URLs');
  const jsHref = `./${jsMatch[1].replace(/^\.?\//, '')}`;
  const cssHref = `./${cssMatch[1].replace(/^\.?\//, '')}`;
  const builtJs = await readFile(path.join(stage, jsHref), 'utf8');
  try {
    // Parse only. Classic scripts cannot contain import/export declarations,
    // which is what lets index.html run from file:// without module CORS.
    new Function(builtJs);
  } catch (error) {
    throw new Error(`Frontend bundle is not classic-script compatible: ${error.message}`);
  }

  const assetsSrc = path.join(stage, 'assets');
  const assetsDst = path.join(SITE, 'assets');
  await mkdir(assetsDst, { recursive: true });
  const generated = readdirSync(assetsSrc);
  // Remove only previous Vite bundles, never unrelated static files.
  for (const existing of readdirSync(assetsDst)) {
    if (/^index-[A-Za-z0-9_-]+\.(?:js|css)$/.test(existing) && !generated.includes(existing)) {
      await rm(path.join(assetsDst, existing));
    }
  }
  for (const file of generated) await copyFile(path.join(assetsSrc, file), path.join(assetsDst, file));

  const templateFile = path.join(SITE, 'index.html');
  if (!existsSync(templateFile)) throw new Error('Missing root index.html');
  let html = await readFile(templateFile, 'utf8');
  html = html.replace(/<script\b[^>]*\bsrc="(?:\.\/|\/)?assets\/index-[^"]+\.js"[^>]*><\/script>/, `<script defer src="${jsHref}"></script>`);
  html = html.replace(/href="(?:\.\/|\/)?assets\/index-[^"]+\.css"/, `href="${cssHref}"`);
  if (!html.includes(`<script defer src="${jsHref}"></script>`)) {
    throw new Error('Could not update the root index.html with the classic frontend script');
  }
  await writeFile(templateFile, html, 'utf8');

  console.log(`Frontend staged: ${jsHref} + ${cssHref}`);
  console.log('Root index.html now points at the freshly built classic bundle; web-bridge.js was preserved.');
} finally {
  await rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
}
