import {
  BRIDGE_MARKER,
  MAX_BRIDGE_MESSAGE_CHARS,
  MAX_BRIDGE_STACK_CHARS,
} from "@/lib/runtime/bridge-messages";
import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

/** Error and rejection reports per document; a broken render loop must not flood the parent. */
const MAX_REPORTS = 50;

/**
 * The bridge script injected at the top of every assembled preview document
 * (SPEC §8.4). It runs before any user script, inside a sandboxed iframe with
 * an opaque origin, and:
 *
 * - replaces `localStorage` (which throws there) with an in-memory shim seeded
 *   from `window.__ATOMS__.initialStore`, mirroring every write to the parent;
 * - reports uncaught errors and unhandled rejections;
 * - announces `ready` on DOMContentLoaded.
 *
 * Hand-written ES5 kept as a string: `Function.prototype.toString()` would
 * hand back whatever the bundler turned the function into. It must never
 * contain a closing script tag, since it is inlined into HTML.
 *
 * `postMessage` uses "*" because the document cannot know the parent's
 * origin; the only possible parent is the page that built this srcdoc.
 */
const BRIDGE_SCRIPT = `(function () {
  "use strict";

  var cfg = window.__ATOMS__ || {};
  var MAX_STORE = ${MAX_STORAGE_BYTES};
  var MAX_MESSAGE = ${MAX_BRIDGE_MESSAGE_CHARS};
  var MAX_STACK = ${MAX_BRIDGE_STACK_CHARS};
  var MAX_REPORTS = ${MAX_REPORTS};
  // Identifies this document: if the app reloads itself, the parent sees a new id.
  var DOC = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var hasOwn = Object.prototype.hasOwnProperty;

  function post(message) {
    message.__atoms = ${BRIDGE_MARKER};
    message.doc = DOC;
    try {
      window.parent.postMessage(message, "*");
    } catch (e) {}
  }

  function text(value, max) {
    var s;
    try {
      s = String(value);
    } catch (e) {
      s = "[unprintable]";
    }
    return s.length > max ? s.slice(0, max) : s;
  }

  // --- localStorage shim ---------------------------------------------------

  var data = Object.create(null);
  var size = 0;
  var initial = cfg.initialStore;
  if (initial && typeof initial === "object") {
    for (var name in initial) {
      if (hasOwn.call(initial, name) && typeof initial[name] === "string") {
        data[name] = initial[name];
        size += name.length + initial[name].length;
      }
    }
  }

  function StorageShim() {}

  StorageShim.prototype.getItem = function (key) {
    key = String(key);
    return key in data ? data[key] : null;
  };

  StorageShim.prototype.setItem = function (key, value) {
    key = String(key);
    value = String(value);
    var previous = key in data ? key.length + data[key].length : 0;
    var next = size - previous + key.length + value.length;
    if (next > MAX_STORE) {
      console.warn("[atoms] localStorage 写入被拒绝：应用数据超过 1MB 上限（key: " + text(key, 80) + "）");
      return;
    }
    data[key] = value;
    size = next;
    post({ type: "storage", op: "set", key: key, value: value });
  };

  StorageShim.prototype.removeItem = function (key) {
    key = String(key);
    if (!(key in data)) return;
    size -= key.length + data[key].length;
    delete data[key];
    post({ type: "storage", op: "remove", key: key });
  };

  StorageShim.prototype.clear = function () {
    data = Object.create(null);
    size = 0;
    post({ type: "storage", op: "clear" });
  };

  StorageShim.prototype.key = function (index) {
    var keys = Object.keys(data);
    index = Number(index);
    return index >= 0 && index < keys.length ? keys[Math.floor(index)] : null;
  };

  Object.defineProperty(StorageShim.prototype, "length", {
    get: function () {
      return Object.keys(data).length;
    }
  });

  try {
    Object.defineProperty(window, "localStorage", { value: new StorageShim(), configurable: true });
  } catch (e) {}

  // --- error reporting -----------------------------------------------------

  var reports = 0;

  function report(message) {
    if (reports >= MAX_REPORTS) return;
    reports += 1;
    post(message);
  }

  window.addEventListener("error", function (event) {
    var message = { type: "error", message: text(event.message || "Script error.", MAX_MESSAGE) };
    // Line numbers only mean something for scripts inlined into this document.
    // A throw inside a vendor library must not be mapped onto a user file.
    var filename = event.filename || "";
    if (event.lineno > 0 && (filename === location.href || filename.indexOf("about:srcdoc") === 0)) {
      message.line = event.lineno;
      if (event.colno > 0) message.col = event.colno;
    }
    if (event.error && event.error.stack) message.stack = text(event.error.stack, MAX_STACK);
    report(message);
  });

  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    var description = reason;
    if (reason && typeof reason === "object" && reason.message) {
      description = (reason.name ? reason.name + ": " : "") + reason.message;
    }
    var message = { type: "rejection", message: text(description, MAX_MESSAGE) };
    if (reason && reason.stack) message.stack = text(reason.stack, MAX_STACK);
    report(message);
  });

  // --- ready ---------------------------------------------------------------

  function ready() {
    post({ type: "ready", versionId: text(cfg.versionId || "", 200) });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ready);
  } else {
    ready();
  }
})();`;

export function buildBridgeScript(): string {
  return BRIDGE_SCRIPT;
}
