// Optional local preview server for the repository-root static site.
// Node is NOT needed in production: deploy the site files to any static host/CDN.
// This server only returns files; it has no API, native child process, session
// store or database.
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.json', 'application/json; charset=utf-8'],
  ['.ico', 'image/x-icon'],
]);

export async function startStaticServer({ root = DEFAULT_ROOT, port = 0, host = '127.0.0.1' } = {}) {
  const webRoot = path.resolve(root);
  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        res.end();
        return;
      }
      const url = new URL(req.url || '/', 'http://localhost');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
      if (pathname === '/') pathname = '/index.html';
      if (pathname.includes('\0') || pathname.includes('\\')) { res.writeHead(400); res.end(); return; }
      const file = path.resolve(webRoot, pathname.replace(/^\/+/, ''));
      if (file !== webRoot && !file.startsWith(webRoot + path.sep)) { res.writeHead(404); res.end(); return; }
      let data;
      try { data = await fsp.readFile(file); } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME.get(ext) || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': ext === '.wasm' || ext === '.png' ? 'public, max-age=3600' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : data);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => { server.off('error', onError); resolve(); });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

function openBrowser(url) {
  let command;
  let args;
  if (process.platform === 'win32') { command = 'cmd.exe'; args = ['/d', '/s', '/c', 'start', '', url]; }
  else if (process.platform === 'darwin') { command = 'open'; args = [url]; }
  else { command = 'xdg-open'; args = [url]; }
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* opening the browser is optional */ }
}

async function cli() {
  const argv = process.argv.slice(2);
  let port = Number(process.env.PORT || 4173);
  let open = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else if (argv[i] === '--open') open = true;
    else if (argv[i] === '--no-open') open = false;
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid port: ${port}`);
  let site;
  try {
    site = await startStaticServer({ port });
  } catch (error) {
    if (error && error.code === 'EADDRINUSE') console.error(`\n  Port ${port} is already in use. Set PORT to another port, or deploy the site files to any static host.\n`);
    else console.error(error);
    process.exitCode = 1;
    return;
  }
  console.log('\n  Loots Finder Web — static preview (no API / no native runtime)');
  console.log(`  Local preview: ${site.url}`);
  console.log('  Production: deploy index.html with assets/, icons/, wasm/, web-bridge.js and aio-worker.js; Node is not required there.');
  console.log('  Press Ctrl+C to stop this preview.\n');
  if (open) openBrowser(site.url);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await site.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) void cli();
