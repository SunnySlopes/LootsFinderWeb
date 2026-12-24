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
  var initialMainReason = typeof Worker !== 'function'
    ? 'Web Worker is unavailable'
    : location.protocol === 'file:'
      ? 'file:// pages run the engine on the page thread'
      : null;
  var mode = initialMainReason ? 'main' : 'worker';
  var fallbackReason = initialMainReason;
  var mainEnginePromise = null;
  var mainQueue = Promise.resolve();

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

  function loadMainScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = function () {
        script.onload = null;
        script.onerror = null;
        resolve();
      };
      script.onerror = function () {
        script.onload = null;
        script.onerror = null;
        script.remove();
        reject(new Error('无法加载 WASM 引擎脚本：' + src));
      };
      document.head.appendChild(script);
    });
  }

  function getMainEngine() {
    if (!mainEnginePromise) {
      var scriptUrl = new URL('wasm/aio_engine.js', document.baseURI).href;
      mainEnginePromise = loadMainScript(scriptUrl).then(async function () {
        if (typeof createAioEngine !== 'function') {
          throw new Error('WASM 引擎胶水脚本未导出 createAioEngine');
        }
        var engine = await createAioEngine({
          locateFile: function (name) { return new URL('wasm/' + name, document.baseURI).href; },
        });
        if (typeof engine._aio_call !== 'function' || typeof engine._aio_free !== 'function') {
          throw new Error('WASM 引擎缺少 aio_call/aio_free 导出');
        }
        if (engine._aio_abi_version() !== 1) {
          throw new Error('WASM 引擎 ABI 与网页桥接不匹配');
        }
        return engine;
      }).catch(function (error) {
        // Let a later request retry (for example after a transient file issue).
        mainEnginePromise = null;
        throw error;
      });
    }
    return mainEnginePromise;
  }

  function base64ToBytes(text) {
    var binary = atob(text);
    var length = binary.length;
    var bytes = new Uint8Array(length);
    for (var i = 0; i < length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function invokeEngine(engine, op, args) {
    var opPtr = engine.stringToNewUTF8(String(op));
    var argsPtr = 0;
    try {
      if (args !== undefined) argsPtr = engine.stringToNewUTF8(JSON.stringify(args));
      var outPtr = engine._aio_call(opPtr, argsPtr);
      if (!outPtr) throw new Error('WASM 引擎返回空指针');
      var text = engine.UTF8ToString(outPtr);
      engine._aio_free(outPtr);
      var envelope = JSON.parse(text);
      if (!envelope || envelope.ok !== true) {
        throw new Error((envelope && envelope.error) || 'engine-error');
      }
      if (typeof envelope.bin === 'string') return base64ToBytes(envelope.bin);
      return envelope.result === undefined ? null : envelope.result;
    } finally {
      if (opPtr) engine._free(opPtr);
      if (argsPtr) engine._free(argsPtr);
    }
  }

  // Direct file:// pages cannot reliably start an external Worker in Chrome.
  // The engine is already single-threaded, so running it here keeps the same
  // RPC contract with a sequential promise queue instead of a Worker.
  function callMain(op, args) {
    var run = mainQueue.then(function () {
      return getMainEngine().then(function (engine) {
        return invokeEngine(engine, op, args);
      });
    });
    mainQueue = run.then(function () {}, function () {});
    return run;
  }

  function dispatchMain(item) {
    callMain(item.op, item.args).then(item.resolve, item.reject);
  }

  function switchToMain(error) {
    if (mode === 'main') return;
    mode = 'main';
    lastError = error && error.message ? error.message : String(error);
    fallbackReason = lastError;
    var previous = worker;
    worker = null;
    if (previous) {
      previous.onmessage = null;
      previous.onerror = null;
      previous.onmessageerror = null;
      try { previous.terminate(); } catch (ignored) { /* already gone */ }
    }
    var waiting = Array.from(pending.values());
    pending.clear();
    waiting.forEach(dispatchMain);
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
      if (worker === created) switchToMain(error);
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    };
    created.onmessageerror = function () {
      if (worker === created) switchToMain(new Error('WASM 引擎响应无法反序列化'));
    };
    worker = created;
    return worker;
  }

  function rpc(op, args) {
    return new Promise(function (resolve, reject) {
      var item = { op: op, args: args, resolve: resolve, reject: reject };
      if (mode === 'main') {
        dispatchMain(item);
        return;
      }
      var target;
      try {
        target = ensureWorker();
      } catch (error) {
        switchToMain(error);
        dispatchMain(item);
        return;
      }
      var id = nextRpcId++;
      pending.set(id, item);
      try {
        target.postMessage(args === undefined ? { id: id, op: op } : { id: id, op: op, args: args });
      } catch (error) {
        if (worker === target) switchToMain(error);
        else if (pending.delete(id)) reject(error);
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
    get transport() { return mode === 'main' ? 'main-thread-wasm' : 'web-worker-wasm'; },
    pendingCount: function () { return pending.size; },
    lastError: function () { return lastError; },
    fallbackReason: function () { return fallbackReason; },
  };

  // ---- Bilibili Toy safe area ------------------------------------------------
  // App 全屏时顶部胶囊和底部互动条会压住页面。文档要求直接使用 SDK 返回的
  // safeArea（CSS px），并用 onContainerChange 跟进方向/尺寸变化。
  // 发布页手机预览是 Web 容器：getContainerState 会抛 unsupported，但预览框仍按
  // 沉浸态把状态栏和关注/胶囊条叠在 iframe 上（detail-top top:55px + 32px 胶囊）。
  // 仅在 /toy/preview 且 SDK 容器能力不可用时，按这块预览框留出顶部空间。

  var TOY_PREVIEW_SAFE_TOP = 88;
  var toyPreviewWatching = false;

  function insetPx(value) {
    var n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function applyToySafeArea(state) {
    var area = state && state.safeArea ? state.safeArea : {};
    var top = insetPx(area.top);
    var bottom = insetPx(area.bottom);
    var root = document.documentElement;
    root.style.setProperty('--toy-safe-top', top + 'px');
    root.style.setProperty('--toy-safe-bottom', bottom + 'px');
    if (top > 0 || bottom > 0) root.dataset.toySafeArea = '1';
    else delete root.dataset.toySafeArea;
  }

  function isToyPreviewDocument() {
    try {
      return /^\/toy\/preview(?:\/|$)/.test(location.pathname);
    } catch (error) {
      return false;
    }
  }

  function toyPreviewNeedsTopInset() {
    if (!isToyPreviewDocument()) return false;
    try {
      if (/(?:^|[?&])mobile=1(?:&|$)/.test(location.search)) return true;
    } catch (error) { /* ignore malformed query */ }
    try {
      return !!(window.matchMedia && window.matchMedia('(max-width: 960px)').matches);
    } catch (error) {
      return false;
    }
  }

  function applyToyPreviewFallback() {
    if (!toyPreviewNeedsTopInset()) {
      applyToySafeArea(null);
      return;
    }
    applyToySafeArea({ safeArea: { top: TOY_PREVIEW_SAFE_TOP, bottom: 0 } });
  }

  function watchToyPreviewSafeArea() {
    if (toyPreviewWatching || !isToyPreviewDocument()) return;
    toyPreviewWatching = true;
    var refresh = function () { applyToyPreviewFallback(); };
    window.addEventListener('resize', refresh);
    try {
      var media = window.matchMedia && window.matchMedia('(max-width: 960px)');
      if (media && typeof media.addEventListener === 'function') media.addEventListener('change', refresh);
      else if (media && typeof media.addListener === 'function') media.addListener(refresh);
    } catch (error) { /* resize listener still updates the inset */ }
  }

  async function bindToySafeArea() {
    var toy = window.toy;
    var usedSdk = false;
    try {
      if (toy && typeof toy.isSupport === 'function') {
        var canRead = await toy.isSupport('getContainerState');
        var canListen = await toy.isSupport('onContainerChange');
        if (canRead || canListen) {
          if (canRead && typeof toy.getContainerState === 'function') {
            applyToySafeArea(await toy.getContainerState());
            usedSdk = true;
          }
          // Web 端会同步抛 unsupported；先 isSupport，调用处再自行兜底。
          if (canListen && typeof toy.onContainerChange === 'function') {
            toy.onContainerChange(applyToySafeArea);
            usedSdk = true;
          }
        }
      } else if (toy && typeof toy.getContainerState === 'function') {
        applyToySafeArea(await toy.getContainerState());
        usedSdk = true;
        if (typeof toy.onContainerChange === 'function') toy.onContainerChange(applyToySafeArea);
      }
    } catch (error) {
      usedSdk = false;
    }
    if (!usedSdk) {
      applyToyPreviewFallback();
      watchToyPreviewSafeArea();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { void bindToySafeArea(); });
  } else {
    void bindToySafeArea();
  }
})();
