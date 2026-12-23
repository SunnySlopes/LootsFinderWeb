/*
 * Loots Finder Web — pure static browser bridge.
 *
 * Everything runs in the page's own origin:
 *   window.aio            browser files/downloads + localStorage-backed sessions
 *   window.__AIO_RPC__    Web Worker messaging to the WebAssembly engine
 *
 * There is no fetch('/api/...'), Node host, native executable or remote server.
 * The same bridge works on any ordinary static web host.
 */
(function () {
  'use strict';

  var boot = window.__AIO_WEB_BOOT__ || {};
  var SESSION_KEY_PREFIX = 'aio.wasm.session.';
  var LEGACY_MAP_KEY = 'aio.session';
  var nextRpcId = 1;
  var worker = null;
  var pending = new Map();
  var lastError = null;

  function sessionKey(name) {
    return SESSION_KEY_PREFIX + String(name);
  }

  function readLocalSession(name) {
    try {
      var value = localStorage.getItem(sessionKey(name));
      if (value === null && String(name) === 'map') value = localStorage.getItem(LEGACY_MAP_KEY);
      return value;
    } catch (error) {
      return null;
    }
  }

  function hasSavedMap() {
    var raw = readLocalSession('map');
    return typeof raw === 'string' && raw.trim().length > 0;
  }

  // ---- WebAssembly engine Worker RPC ------------------------------------

  function failAllPending(error) {
    lastError = error && error.message ? error.message : String(error);
    pending.forEach(function (item) { item.reject(error); });
    pending.clear();
  }

  function ensureWorker() {
    if (worker) return worker;
    if (typeof Worker !== 'function') throw new Error('当前浏览器不支持 Web Worker，无法运行 WASM 引擎');
    var created;
    try {
      created = new Worker(new URL('aio-worker.js', document.baseURI));
    } catch (error) {
      throw new Error('无法启动 WASM 引擎 Worker：' + (error && error.message ? error.message : String(error)));
    }
    created.onmessage = function (event) {
      var message = event.data || {};
      var item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      if (message.ok) {
        if (message.bin) item.resolve(new Uint8Array(message.bin));
        else item.resolve(message.result === undefined ? null : message.result);
      } else {
        var engineError = new Error(message.error || 'wasm-engine-error');
        lastError = engineError.message;
        item.reject(engineError);
      }
    };
    created.onerror = function (event) {
      var error = new Error((event && event.message) || 'WASM 引擎 Worker 加载或运行失败');
      failAllPending(error);
      try { created.terminate(); } catch (ignored) { /* already gone */ }
      if (worker === created) worker = null;
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    };
    created.onmessageerror = function () {
      failAllPending(new Error('WASM 引擎响应无法反序列化'));
    };
    worker = created;
    return worker;
  }

  function rpc(op, args) {
    return new Promise(function (resolve, reject) {
      var target;
      try {
        target = ensureWorker();
      } catch (error) {
        reject(error);
        return;
      }
      var id = nextRpcId++;
      pending.set(id, { resolve: resolve, reject: reject });
      try {
        target.postMessage(args === undefined ? { id: id, op: op } : { id: id, op: op, args: args });
      } catch (error) {
        pending.delete(id);
        lastError = error && error.message ? error.message : String(error);
        reject(error);
      }
    });
  }

  // ---- File picker / download equivalents of native dialogs --------------

  function acceptFor(kind) {
    if (kind === 'session') return '.json,.txt,.aio-session,application/json,text/plain';
    if (kind === 'colormap') return '.colormap,.txt,text/plain';
    return '.txt,.json,.csv,text/plain,application/json,text/csv';
  }

  /** Native open dialog equivalent. `path` is the browser-provided file name. */
  function pickTextFile(kind) {
    return new Promise(function (resolve) {
      var input = document.createElement('input');
      input.type = 'file';
      input.accept = acceptFor(kind);
      input.hidden = true;
      input.tabIndex = -1;
      input.dataset.aioFileInput = kind || 'text';
      document.body.appendChild(input);
      var settled = false;

      function finish(value) {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(value);
      }

      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        if (!file) {
          finish(null);
          return;
        }
        file.text().then(
          function (text) { finish({ text: text, path: file.name }); },
          function () { finish(null); },
        );
      });
      input.addEventListener('cancel', function () { finish(null); });
      input.click();
    });
  }

  function safeDownloadName(name) {
    var cleaned = String(name == null ? '' : name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
    return cleaned || 'download.txt';
  }

  function saveFile(name, text, kind) {
    try {
      var type = kind === 'session' || kind === 'colormap'
        ? 'application/json;charset=utf-8'
        : 'text/plain;charset=utf-8';
      var blob = new Blob([String(text)], { type: type });
      var url = URL.createObjectURL(blob);
      var anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = safeDownloadName(name);
      anchor.style.display = 'none';
      anchor.dataset.aioDownload = kind || 'text';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
      return Promise.resolve(true);
    } catch (error) {
      return Promise.resolve(false);
    }
  }

  // ---- Session persistence (same-origin localStorage, no server) --------

  async function readSession(name) {
    var text = readLocalSession(name);
    if (text === null) return null;
    // Upstream compatibility shim for auto-saved aio-session v2 files, which
    // contain both `version` (app) and `mcVersion` (Minecraft). The map loader
    // reads the game version from `version`; normalize that field in memory
    // only, leaving the stored/exported JSON canonical and untouched.
    if (String(name) === 'map') {
      try {
        var data = JSON.parse(text);
        if (data && data.kind === 'aio-session' && typeof data.mcVersion === 'string' && data.mcVersion) {
          data.version = data.mcVersion;
          return JSON.stringify(data);
        }
      } catch (error) {
        /* legacy text/non-JSON: let upstream parser handle it */
      }
    }
    return text;
  }

  async function writeSession(name, text) {
    try {
      localStorage.setItem(sessionKey(name), String(text));
      return true;
    } catch (error) {
      return false;
    }
  }

  window.aio = {
    initialLocale: boot.locale === 'zh' || boot.locale === 'en' ? boot.locale : undefined,
    hasSession: hasSavedMap(),
    secondaryInstance: false,
    setTitle: function (title) {
      if (typeof title === 'string' && title) document.title = title;
    },
    // CSS themes form controls from html[data-theme]; native caption sync is
    // not applicable to a browser tab and stays a no-op.
    setTheme: function () {},
    openFile: function (kind) {
      return pickTextFile(kind).then(function (result) { return result ? result.text : null; });
    },
    openFileWithPath: function (kind) {
      return pickTextFile(kind);
    },
    saveFile: saveFile,
    readSession: readSession,
    writeSession: writeSession,
    // A web page must not read arbitrary host paths; upstream does not call it.
    readPath: function () { return Promise.resolve(null); },
    onShowAbout: function () {},
  };

  window.__AIO_RPC__ = rpc;
  // Read-only diagnostics (also useful to acceptance tests); not used by UI.
  window.__AIO_WASM__ = {
    transport: 'web-worker-wasm',
    pendingCount: function () { return pending.size; },
    lastError: function () { return lastError; },
  };
})();
