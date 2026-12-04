import { runInNewContext } from "node:vm";

import { parse } from "acorn";
import { describe, expect, it } from "vitest";

import { buildBridgeScript } from "@/lib/runtime/bridge";
import { bridgeMessageSchema, type BridgeMessage } from "@/lib/runtime/bridge-messages";
import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

type Listener = (event: Record<string, unknown>) => void;

/** Runs the bridge script against a fake window, as the iframe would. */
function boot(options: { atoms?: unknown; readyState?: string } = {}) {
  const posted: BridgeMessage[] = [];
  const raw: unknown[] = [];
  const warnings: string[] = [];
  const windowListeners = new Map<string, Listener>();
  const documentListeners = new Map<string, Listener>();

  const win: Record<string, unknown> = {
    parent: {
      postMessage(message: unknown, targetOrigin: string) {
        expect(targetOrigin).toBe("*");
        const copy = structuredClone(message);
        raw.push(copy);
        posted.push(bridgeMessageSchema.parse(copy));
      },
    },
    addEventListener: (type: string, listener: Listener) => windowListeners.set(type, listener),
  };
  if (!("atoms" in options)) {
    win.__ATOMS__ = { projectId: "p1", versionId: "v1", initialStore: {} };
  } else if (options.atoms !== undefined) {
    win.__ATOMS__ = options.atoms;
  }

  runInNewContext(buildBridgeScript(), {
    window: win,
    document: {
      readyState: options.readyState ?? "loading",
      addEventListener: (type: string, listener: Listener) => documentListeners.set(type, listener),
    },
    console: { warn: (message: string) => warnings.push(message) },
    location: { href: "about:srcdoc" },
  });

  const storage = win.localStorage as Storage;
  return {
    posted,
    raw,
    warnings,
    storage,
    fireWindow: (type: string, event: Record<string, unknown>) => windowListeners.get(type)?.(event),
    fireDocument: (type: string) => documentListeners.get(type)?.({}),
  };
}

const withStore = (initialStore: unknown) =>
  boot({ atoms: { projectId: "p1", versionId: "v1", initialStore } });

const strip = ({ posted }: { posted: BridgeMessage[] }) =>
  posted.map((message) => {
    const { __atoms, doc, ...rest } = message;
    expect(__atoms).toBe(1);
    expect(doc).not.toBe("");
    return rest;
  });

describe("bridge script", () => {
  const script = buildBridgeScript();

  it("is ES5 and safe to inline in a script element", () => {
    expect(() => parse(script, { ecmaVersion: 5 })).not.toThrow();
    expect(script).not.toMatch(/<\/script/i);
    expect(script).not.toContain("<!--");
  });

  it("tags every message with the marker and one id per document", () => {
    const first = boot();
    first.storage.setItem("a", "1");
    first.storage.clear();
    first.fireDocument("DOMContentLoaded");
    expect(first.raw).toHaveLength(3);
    const docs = new Set(first.posted.map((message) => message.doc));
    expect(docs.size).toBe(1);

    const second = boot();
    second.storage.setItem("a", "1");
    expect(second.posted[0].doc).not.toBe(first.posted[0].doc);
  });

  describe("storage shim", () => {
    it("starts from initialStore, keeping string values only", () => {
      const env = withStore({ a: "1", b: "", n: 5, o: { x: 1 }, z: null });
      expect(env.storage.getItem("a")).toBe("1");
      expect(env.storage.getItem("b")).toBe("");
      expect(env.storage.getItem("n")).toBeNull();
      expect(env.storage.length).toBe(2);
      expect(env.posted).toEqual([]);
    });

    it("works without __ATOMS__ or with a malformed store", () => {
      expect(boot({ atoms: undefined }).storage.length).toBe(0);
      expect(withStore("nope").storage.length).toBe(0);
      expect(withStore(null).storage.length).toBe(0);
    });

    it("implements getItem, setItem, removeItem, clear, key and length", () => {
      const env = boot();
      const { storage } = env;
      expect(storage.getItem("missing")).toBeNull();
      expect(storage.key(0)).toBeNull();

      storage.setItem("a", "1");
      storage.setItem("b", "2");
      storage.setItem("a", "3");
      expect(storage.getItem("a")).toBe("3");
      expect(storage.length).toBe(2);
      expect([storage.key(0), storage.key(1)]).toEqual(["a", "b"]);
      expect(storage.key(2)).toBeNull();
      expect(storage.key(-1)).toBeNull();

      storage.removeItem("a");
      storage.removeItem("missing");
      expect(storage.getItem("a")).toBeNull();
      expect(storage.length).toBe(1);

      storage.clear();
      expect(storage.length).toBe(0);

      expect(strip(env)).toEqual([
        { type: "storage", op: "set", key: "a", value: "1" },
        { type: "storage", op: "set", key: "b", value: "2" },
        { type: "storage", op: "set", key: "a", value: "3" },
        { type: "storage", op: "remove", key: "a" },
        { type: "storage", op: "clear" },
      ]);
    });

    it("converts keys and values to strings", () => {
      const env = boot();
      const loose = env.storage as unknown as {
        setItem(key: unknown, value: unknown): void;
        getItem(key: unknown): string | null;
      };
      loose.setItem("n", 5);
      loose.setItem(1, null);
      loose.setItem("o", { a: 1 });
      expect(loose.getItem("n")).toBe("5");
      expect(loose.getItem(1)).toBe("null");
      expect(loose.getItem("o")).toBe("[object Object]");
      expect(strip(env)).toEqual([
        { type: "storage", op: "set", key: "n", value: "5" },
        { type: "storage", op: "set", key: "1", value: "null" },
        { type: "storage", op: "set", key: "o", value: "[object Object]" },
      ]);
    });

    it("treats names like __proto__ and constructor as ordinary keys", () => {
      const env = boot();
      for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
        expect(env.storage.getItem(key)).toBeNull();
        env.storage.setItem(key, "x");
        expect(env.storage.getItem(key)).toBe("x");
      }
      expect(env.storage.length).toBe(4);
      expect(env.posted).toHaveLength(4);
    });

    it("refuses writes beyond 1MB with a console warning", () => {
      const env = boot();
      const { storage } = env;

      storage.setItem("big", "x".repeat(MAX_STORAGE_BYTES));
      expect(storage.getItem("big")).toBeNull();
      expect(env.posted).toEqual([]);
      expect(env.warnings).toHaveLength(1);
      expect(env.warnings[0]).toContain("1MB");

      // Exactly at the cap is fine; key length counts too.
      storage.setItem("big", "x".repeat(MAX_STORAGE_BYTES - 3));
      expect(storage.getItem("big")).toHaveLength(MAX_STORAGE_BYTES - 3);
      // Replacing a value frees its old size first.
      storage.setItem("big", "y".repeat(MAX_STORAGE_BYTES - 3));
      expect(storage.getItem("big")?.[0]).toBe("y");

      storage.setItem("k", "");
      expect(storage.getItem("k")).toBeNull();
      expect(env.warnings).toHaveLength(2);

      storage.removeItem("big");
      storage.setItem("k", "v");
      expect(storage.getItem("k")).toBe("v");
    });

    it("counts initial data towards the cap", () => {
      const env = withStore({ seed: "x".repeat(MAX_STORAGE_BYTES - 4) });
      env.storage.setItem("a", "");
      expect(env.storage.getItem("a")).toBeNull();
      env.storage.clear();
      env.storage.setItem("a", "");
      expect(env.storage.getItem("a")).toBe("");
    });
  });

  describe("error reporting", () => {
    it("reports errors in the document with their position", () => {
      const env = boot();
      env.fireWindow("error", {
        message: "Uncaught ReferenceError: undefinedFn is not defined",
        filename: "about:srcdoc",
        lineno: 120,
        colno: 3,
        error: { stack: "ReferenceError: undefinedFn is not defined\n    at about:srcdoc:120:3" },
      });
      expect(strip(env)).toEqual([
        {
          type: "error",
          message: "Uncaught ReferenceError: undefinedFn is not defined",
          line: 120,
          col: 3,
          stack: "ReferenceError: undefinedFn is not defined\n    at about:srcdoc:120:3",
        },
      ]);
    });

    it("omits the position for errors raised outside the document", () => {
      const env = boot();
      env.fireWindow("error", {
        message: "Uncaught TypeError: x",
        filename: "http://localhost:3000/vendor/chart.js",
        lineno: 13,
        colno: 400,
      });
      env.fireWindow("error", { message: "Script error.", filename: "", lineno: 0, colno: 0 });
      env.fireWindow("error", {});
      expect(strip(env)).toEqual([
        { type: "error", message: "Uncaught TypeError: x" },
        { type: "error", message: "Script error." },
        { type: "error", message: "Script error." },
      ]);
    });

    it("reports unhandled rejections", () => {
      const env = boot();
      env.fireWindow("unhandledrejection", {
        reason: { name: "Error", message: "load failed", stack: "Error: load failed\n    at about:srcdoc:9:1" },
      });
      env.fireWindow("unhandledrejection", { reason: "nope" });
      env.fireWindow("unhandledrejection", { reason: undefined });
      env.fireWindow("unhandledrejection", { reason: { code: 42 } });
      expect(strip(env)).toEqual([
        {
          type: "rejection",
          message: "Error: load failed",
          stack: "Error: load failed\n    at about:srcdoc:9:1",
        },
        { type: "rejection", message: "nope" },
        { type: "rejection", message: "undefined" },
        { type: "rejection", message: "[object Object]" },
      ]);
    });

    it("truncates long fields so the parent's schema accepts them", () => {
      const env = boot();
      env.fireWindow("error", {
        message: "m".repeat(10_000),
        filename: "about:srcdoc",
        lineno: 1,
        error: { stack: "s".repeat(10_000) },
      });
      env.fireWindow("unhandledrejection", { reason: "r".repeat(10_000) });
      expect(env.posted).toHaveLength(2);
    });

    it("stops after 50 reports per document", () => {
      const env = boot();
      for (let i = 0; i < 80; i++) env.fireWindow("error", { message: `error ${i}` });
      for (let i = 0; i < 80; i++) env.fireWindow("unhandledrejection", { reason: `r ${i}` });
      expect(env.posted).toHaveLength(50);
      // Storage keeps working after the cap.
      env.storage.setItem("a", "1");
      expect(env.posted).toHaveLength(51);
    });
  });

  describe("ready", () => {
    it("is announced on DOMContentLoaded", () => {
      const env = boot();
      expect(env.posted).toEqual([]);
      env.fireDocument("DOMContentLoaded");
      expect(strip(env)).toEqual([{ type: "ready", versionId: "v1" }]);
    });

    it("is announced at once when the document has already loaded", () => {
      expect(strip(boot({ readyState: "interactive" }))).toEqual([{ type: "ready", versionId: "v1" }]);
      expect(strip(boot({ atoms: undefined, readyState: "complete" }))).toEqual([
        { type: "ready", versionId: "" },
      ]);
    });
  });
});
