// Rebuild the browser frontend from upstream/src and stage its hashed assets
// into web/assets. The bridge, icons, and dynamic index.html stay in web/.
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
const WEB = path.join(ROOT, 'web');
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
    },
  });

  const builtHtml = await readFile(path.join(stage, 'index.html'), 'utf8');
  const jsMatch = /src="((?:\.\/|\/)?assets\/index-[^"]+\.js)"/.exec(builtHtml);
  const cssMatch = /href="((?:\.\/|\/)?assets\/index-[^"]+\.css)"/.exec(builtHtml);
  if (!jsMatch || !cssMatch) throw new Error('Built index.html is missing hashed asset URLs');
  const jsHref = `./${jsMatch[1].replace(/^\.?\//, '')}`;
  const cssHref = `./${cssMatch[1].replace(/^\.?\//, '')}`;

  const assetsSrc = path.join(stage, 'assets');
  const assetsDst = path.join(WEB, 'assets');
  await mkdir(assetsDst, { recursive: true });
  const generated = readdirSync(assetsSrc);
  // Remove only previous Vite bundles, never unrelated static files.
  for (const existing of readdirSync(assetsDst)) {
    if (/^index-[A-Za-z0-9_-]+\.(?:js|css)$/.test(existing) && !generated.includes(existing)) {
      await rm(path.join(assetsDst, existing));
    }
  }
  for (const file of generated) await copyFile(path.join(assetsSrc, file), path.join(assetsDst, file));

  const templateFile = path.join(WEB, 'index.html');
  if (!existsSync(templateFile)) throw new Error('Missing web/index.html');
  let html = await readFile(templateFile, 'utf8');
  html = html.replace(/src="(?:\.\/|\/)?assets\/index-[^"]+\.js"/, `src="${jsHref}"`);
  html = html.replace(/href="(?:\.\/|\/)?assets\/index-[^"]+\.css"/, `href="${cssHref}"`);
  await writeFile(templateFile, html, 'utf8');

  console.log(`Frontend staged: ${jsHref} + ${cssHref}`);
  console.log('web/index.html now points at the freshly built bundle; web/web-bridge.js was preserved.');
} finally {
  await rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
}
