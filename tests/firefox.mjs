// Zero-dependency Firefox automation through its built-in Marionette server.
// The browser runs with a throw-away profile in the OS temp directory; the
// user's normal Firefox profile/session is never touched or closed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findFirefox() {
  const candidates = [
    process.env.LOOTS_FIREFOX_PATH,
    process.platform === 'win32' && process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Mozilla Firefox/firefox.exe'),
    process.platform === 'win32' && process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Mozilla Firefox/firefox.exe'),
    '/Applications/Firefox.app/Contents/MacOS/firefox',
    '/usr/bin/firefox',
    '/usr/lib/firefox/firefox',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

async function freeTcpPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

class MarionetteError extends Error {
  constructor(details) {
    const message = typeof details === 'string' ? details : details?.message || 'Firefox Marionette command failed';
    super(message);
    this.name = typeof details === 'object' && details?.error ? details.error : 'MarionetteError';
    this.details = details;
  }
}

/** Small Marionette v3 client: `length:JSON` frames carrying [0,id,command,params]. */
class Marionette {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
    this.hello = null;
    this.closed = false;
    socket.on('data', (chunk) => this.#onData(chunk));
    socket.on('error', (error) => this.#failAll(error));
    socket.on('close', () => {
      this.closed = true;
      this.#failAll(new Error('Firefox Marionette connection closed'));
    });
  }

  static async connect(port, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    let lastError;
    while (Date.now() < deadline) {
      try {
        const socket = await new Promise((resolve, reject) => {
          const candidate = net.connect(port, '127.0.0.1', () => resolve(candidate));
          candidate.once('error', reject);
        });
        socket.setTimeout(0);
        socket.setNoDelay(true);
        const client = new Marionette(socket);
        const helloDeadline = Date.now() + 5_000;
        while (!client.hello && Date.now() < helloDeadline) await sleep(25);
        if (client.hello) return client;
        socket.destroy();
      } catch (error) {
        lastError = error;
        await sleep(100);
      }
    }
    throw new Error(`Firefox Marionette did not accept connections: ${lastError?.message || 'timeout'}`);
  }

  #failAll(error) {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
  }

  #onData(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (true) {
      const colon = this.buffer.indexOf(0x3a);
      if (colon < 0) return;
      const length = Number(this.buffer.subarray(0, colon).toString('ascii'));
      if (!Number.isInteger(length) || length < 0) {
        this.socket.destroy(new Error('Invalid Marionette frame'));
        return;
      }
      if (this.buffer.length < colon + 1 + length) return;
      const payload = this.buffer.subarray(colon + 1, colon + 1 + length).toString('utf8');
      this.buffer = this.buffer.subarray(colon + 1 + length);
      let message;
      try { message = JSON.parse(payload); } catch { continue; }
      if (Array.isArray(message)) {
        if (message[0] !== 1) continue;
        const [, id, error, result] = message;
        const item = this.pending.get(id);
        if (!item) continue;
        this.pending.delete(id);
        clearTimeout(item.timer);
        if (error) item.reject(new MarionetteError(error));
        else item.resolve(result);
      } else if (message && typeof message === 'object' && message.marionetteProtocol) {
        this.hello = message;
      }
    }
  }

  send(command, params = {}, timeoutMs = 30_000) {
    if (this.closed) return Promise.reject(new Error(`Firefox Marionette closed before ${command}`));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const payload = JSON.stringify([0, id, command, params]);
      const bytes = Buffer.byteLength(payload, 'utf8');
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Firefox Marionette timeout: ${command}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.write(Buffer.concat([Buffer.from(`${bytes}:`, 'ascii'), Buffer.from(payload, 'utf8')]));
    });
  }

  close() {
    this.socket.destroy();
  }
}

export class FirefoxDriver {
  constructor(marionette) {
    this.marionette = marionette;
    this.commandId = 100;
  }

  command(name, params = {}, timeoutMs = 30_000) {
    return this.marionette.send(name, params, timeoutMs);
  }

  async evaluate(expression) {
    const result = await this.command('WebDriver:ExecuteScript', {
      script: `return (${expression});`,
      args: [],
    });
    return result?.value;
  }

  async execute(script, args = []) {
    const result = await this.command('WebDriver:ExecuteScript', { script, args });
    return result?.value;
  }

  async waitForFunction(expression, { timeoutMs = 15_000, intervalMs = 100, label = expression } = {}) {
    const deadline = Date.now() + timeoutMs;
    let lastError;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(`Boolean(${expression})`)) return;
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? ` (${lastError.message})` : ''}`);
  }

  async navigate(url) {
    await this.command('WebDriver:Navigate', { url }, 45_000);
  }

  async findElement(cssSelector) {
    const result = await this.command('WebDriver:FindElement', { using: 'css selector', value: cssSelector });
    const value = result?.value ?? result;
    return value?.['element-6066-11e4-a52e-4f735466cecf'] || value?.ELEMENT;
  }

  async clickElement(cssSelector) {
    const id = await this.findElement(cssSelector);
    if (!id) throw new Error(`Firefox could not find element ${cssSelector}`);
    await this.command('WebDriver:ElementClick', { id });
  }

  async setWindowRect(width, height) {
    const rect = await this.command('WebDriver:SetWindowRect', { width, height });
    return rect?.value ?? rect;
  }

  async takeScreenshot(filePath) {
    const result = await this.command('WebDriver:TakeScreenshot', { full: false }, 30_000);
    const base64 = result?.value;
    if (typeof base64 !== 'string') throw new Error('Firefox did not return screenshot data');
    await writeFile(filePath, Buffer.from(base64, 'base64'));
    return Buffer.byteLength(base64, 'base64');
  }

  async getWindowInfo() {
    return this.evaluate(`({innerWidth:window.innerWidth,innerHeight:window.innerHeight,outerWidth:window.outerWidth,outerHeight:window.outerHeight,dpr:window.devicePixelRatio})`);
  }
}

/**
 * Launch an isolated Firefox. By default it is visible so a human can watch
 * the acceptance run; pass {headless:true} for unattended CI.
 */
async function launchFirefoxOnce({ width = 1440, height = 960, headless = false } = {}) {
  const executable = findFirefox();
  if (!executable) throw new Error('Firefox was not found. Set LOOTS_FIREFOX_PATH to firefox.exe.');
  const profile = await mkdtemp(path.join(tmpdir(), 'loots-finder-web-firefox-'));
  const downloads = path.join(profile, 'downloads');
  const port = await freeTcpPort();
  const prefs = {
    'marionette.port': port,
    'browser.shell.checkDefaultBrowser': false,
    'browser.startup.homepage': 'about:blank',
    'browser.startup.page': 0,
    'browser.newtabpage.enabled': false,
    'browser.aboutwelcome.enabled': false,
    'browser.sessionstore.resume_from_crash': false,
    'browser.warnOnQuit': false,
    'browser.tabs.warnOnClose': false,
    'browser.urlbar.showSearchTerms.featureGate': false,
    'datareporting.policy.dataSubmissionEnabled': false,
    'datareporting.healthreport.uploadEnabled': false,
    'toolkit.telemetry.enabled': false,
    'app.update.auto': false,
    'app.update.enabled': false,
    'extensions.update.enabled': false,
    'extensions.getAddons.cache.enabled': false,
    'browser.search.update': false,
    'network.captive-portal-service.enabled': false,
    'network.prefetch-next': false,
    'network.dns.disablePrefetch': true,
    'browser.urlbar.quicksuggest.enabled': false,
    'signon.rememberSignons': false,
    'layout.css.devPixelsPerPx': '1.0',
    'browser.download.folderList': 2,
    'browser.download.dir': downloads,
    'browser.download.useDownloadDir': true,
    'browser.download.manager.showWhenStarting': false,
    'browser.helperApps.neverAsk.saveToDisk': 'application/json,text/plain,application/octet-stream',
    'devtools.console.stdout.content': false,
  };
  const prefsText = Object.entries(prefs)
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
    .join('\n');
  await writeFile(path.join(profile, 'user.js'), `${prefsText}\n`, 'utf8');
  const args = [
    ...(headless ? ['--headless'] : []),
    '--marionette',
    '--no-remote',
    '--wait-for-browser',
    '--profile', profile,
    '--width', String(width),
    '--height', String(height),
    'about:blank',
  ];
  const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false });
  let stderr = '';
  let exited = false;
  let exitCode = null;
  let exitSignal = null;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      resolve();
    });
    child.once('error', (error) => {
      stderr = `${stderr}\nspawn: ${error.message}`;
      exited = true;
      resolve();
    });
  });
  child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-20_000); });

  let marionette;
  try {
    marionette = await Marionette.connect(port, 30_000);
    const session = await marionette.send('WebDriver:NewSession', {}, 20_000);
    const driver = new FirefoxDriver(marionette);
    await driver.setWindowRect(width, height);
    const capabilities = session.capabilities || {};
    async function close() {
      try { await marionette.send('Marionette:Quit', { flags: ['eForceQuit'] }, 3_000); } catch { /* may close socket before reply */ }
      marionette.close();
      await Promise.race([exitPromise, sleep(4_000)]);
      if (!exited) {
        try { child.kill(); } catch { /* already gone */ }
        await Promise.race([exitPromise, sleep(2_000)]);
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 30, retryDelay: 150 }).catch(() => {});
    }
    return {
      driver,
      child,
      executable,
      profile,
      downloads,
      capabilities,
      headless,
      close,
      diagnostics: () => ({ exited, exitCode, exitSignal, stderr }),
    };
  } catch (error) {
    try { child.kill(); } catch { /* already gone */ }
    await Promise.race([exitPromise, sleep(2_000)]);
    await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }).catch(() => {});
    throw new Error(`Could not start isolated Firefox: ${error.message}\n${stderr.slice(-1500)}`);
  }
}

/**
 * Windows can transiently reject a fresh content process right after the
 * previous isolated Firefox exited ("Browsing context has been discarded").
 * Retry startup with a brand-new throw-away profile; the tests themselves are
 * unchanged and each attempt is fully cleaned up on failure.
 */
export async function launchFirefox(options = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await launchFirefoxOnce(options);
    } catch (error) {
      lastError = error;
      if (attempt < 3) await sleep(750 * attempt);
    }
  }
  throw lastError;
}
