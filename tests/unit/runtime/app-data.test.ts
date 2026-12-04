import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APP_DATA_DEBOUNCE_MS,
  AppDataStore,
  appDataKey,
  toStorageOp,
  type AppDataEvent,
} from "@/lib/runtime/app-data";
import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

class FakeStorage {
  readonly items = new Map<string, string>();
  writes = 0;
  failWith: Error | null = null;

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWith) throw this.failWith;
    this.writes += 1;
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failWith) throw this.failWith;
    this.items.delete(key);
  }
}

const KEY = appDataKey("p1");

describe("AppDataStore", () => {
  let storage: FakeStorage;
  let store: AppDataStore;
  let events: AppDataEvent[];

  const saved = () => {
    const raw = storage.getItem(KEY);
    return raw === null ? null : (JSON.parse(raw) as Record<string, string>);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new FakeStorage();
    store = new AppDataStore(storage);
    events = [];
    store.subscribe((event) => events.push(event));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the key atoms:appdata:<scope>", () => {
    expect(appDataKey("p1")).toBe("atoms:appdata:p1");
    expect(appDataKey("pub:my-app-x1y2z3")).toBe("atoms:appdata:pub:my-app-x1y2z3");
  });

  it("loads persisted data", () => {
    storage.items.set(KEY, JSON.stringify({ "app:todos": "[1]", theme: "dark" }));
    expect(store.get("p1")).toEqual({ "app:todos": "[1]", theme: "dark" });
    expect(store.get("other")).toEqual({});
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["an array", '["a"]'],
    ["a string", '"text"'],
    ["null", "null"],
  ])("treats %s as empty", (_name, raw) => {
    storage.items.set(KEY, raw);
    expect(store.get("p1")).toEqual({});
  });

  it("keeps string values only, including a key named __proto__", () => {
    storage.items.set(KEY, '{"a":"1","n":5,"o":{},"__proto__":"x"}');
    const data = store.get("p1");
    expect(Object.entries(data)).toEqual([
      ["a", "1"],
      ["__proto__", "x"],
    ]);
  });

  it("applies operations at once and persists them after the debounce delay", () => {
    expect(store.apply("p1", { op: "set", key: "a", value: "1" })).toBe(true);
    store.apply("p1", { op: "set", key: "b", value: "2" });
    store.apply("p1", { op: "remove", key: "a" });
    store.apply("p1", { op: "remove", key: "missing" });
    expect(store.get("p1")).toEqual({ b: "2" });

    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS - 1);
    expect(saved()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(saved()).toEqual({ b: "2" });
    // Four operations, one write.
    expect(storage.writes).toBe(1);
    expect(APP_DATA_DEBOUNCE_MS).toBe(300);
  });

  it("persists again after later changes", () => {
    store.apply("p1", { op: "set", key: "a", value: "1" });
    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS);
    store.apply("p1", { op: "set", key: "a", value: "2" });
    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS);
    expect(saved()).toEqual({ a: "2" });
    expect(storage.writes).toBe(2);
  });

  it("removes the stored blob when the app clears its data", () => {
    storage.items.set(KEY, '{"a":"1"}');
    store.apply("p1", { op: "clear" });
    expect(store.get("p1")).toEqual({});
    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS);
    expect(storage.items.has(KEY)).toBe(false);
  });

  it("flush() writes pending changes immediately, once", () => {
    store.apply("p1", { op: "set", key: "a", value: "1" });
    store.apply("p2", { op: "set", key: "b", value: "2" });
    store.flush("p1");
    expect(saved()).toEqual({ a: "1" });
    expect(storage.items.has(appDataKey("p2"))).toBe(false);

    store.flush();
    expect(storage.items.get(appDataKey("p2"))).toBe('{"b":"2"}');

    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS * 2);
    store.flush();
    expect(storage.writes).toBe(2);
  });

  it("clear() deletes at once and cancels a pending write", () => {
    storage.items.set(KEY, '{"old":"1"}');
    store.apply("p1", { op: "set", key: "a", value: "1" });
    store.clear("p1");
    expect(store.get("p1")).toEqual({});
    expect(storage.items.has(KEY)).toBe(false);

    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS * 2);
    expect(storage.items.has(KEY)).toBe(false);
    expect(storage.writes).toBe(0);
  });

  it("keeps scopes apart", () => {
    store.apply("p1", { op: "set", key: "k", value: "workspace" });
    store.apply("pub:slug", { op: "set", key: "k", value: "published" });
    store.apply("p1", { op: "clear" });
    expect(store.get("p1")).toEqual({});
    expect(store.get("pub:slug")).toEqual({ k: "published" });
    store.flush();
    expect(storage.items.get(appDataKey("pub:slug"))).toBe('{"k":"published"}');
    expect(storage.items.has(KEY)).toBe(false);
  });

  it("enforces the 1MB cap on its own, whatever the iframe claims", () => {
    expect(store.apply("p1", { op: "set", key: "big", value: "x".repeat(MAX_STORAGE_BYTES) })).toBe(false);
    expect(store.get("p1")).toEqual({});

    expect(store.apply("p1", { op: "set", key: "big", value: "x".repeat(MAX_STORAGE_BYTES - 3) })).toBe(true);
    // Replacing a value frees its old size first.
    expect(store.apply("p1", { op: "set", key: "big", value: "y".repeat(MAX_STORAGE_BYTES - 3) })).toBe(true);
    expect(store.apply("p1", { op: "set", key: "k", value: "" })).toBe(false);
    expect(Object.keys(store.get("p1"))).toEqual(["big"]);

    store.apply("p1", { op: "remove", key: "big" });
    expect(store.apply("p1", { op: "set", key: "k", value: "v" })).toBe(true);
  });

  it("counts data loaded from storage towards the cap", () => {
    storage.items.set(KEY, JSON.stringify({ seed: "x".repeat(MAX_STORAGE_BYTES - 4) }));
    expect(store.apply("p1", { op: "set", key: "a", value: "" })).toBe(false);
  });

  it("does not persist data whose JSON would crowd out other scopes", () => {
    // Control characters take six characters each once JSON-escaped.
    const value = String.fromCharCode(1).repeat(MAX_STORAGE_BYTES - 8);
    expect(store.apply("p1", { op: "set", key: "k", value })).toBe(true);
    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS);
    expect(storage.items.has(KEY)).toBe(false);
    expect(events.at(-1)?.error?.message).toContain("过大");
  });

  it("reports storage failures instead of throwing or swallowing them", () => {
    storage.failWith = new Error("QuotaExceededError");
    store.apply("p1", { op: "set", key: "a", value: "1" });
    expect(() => vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS)).not.toThrow();
    expect(events.at(-1)).toEqual({ scope: "p1", error: storage.failWith });
    // The data is still there for the current session.
    expect(store.get("p1")).toEqual({ a: "1" });

    expect(() => store.clear("p1")).not.toThrow();
    expect(events.at(-1)).toEqual({ scope: "p1", error: storage.failWith });
  });

  it("notifies subscribers of changes until they unsubscribe", () => {
    const seen: string[] = [];
    const unsubscribe = store.subscribe((event) => seen.push(event.scope));
    store.apply("p1", { op: "set", key: "a", value: "1" });
    vi.advanceTimersByTime(APP_DATA_DEBOUNCE_MS);
    expect(seen).toEqual(["p1", "p1"]);
    unsubscribe();
    store.clear("p1");
    expect(seen).toHaveLength(2);
    expect(events.every((event) => event.error === undefined)).toBe(true);
  });

  it("returns snapshots that cannot corrupt the store", () => {
    store.apply("p1", { op: "set", key: "a", value: "1" });
    const snapshot = store.get("p1");
    snapshot.a = "tampered";
    expect(store.get("p1")).toEqual({ a: "1" });
  });
});

describe("toStorageOp", () => {
  it("extracts the operation from a bridge message", () => {
    const base = { __atoms: 1 as const, doc: "d1", type: "storage" as const };
    expect(toStorageOp({ ...base, op: "set", key: "a", value: "1" })).toEqual({
      op: "set",
      key: "a",
      value: "1",
    });
    expect(toStorageOp({ ...base, op: "remove", key: "a" })).toEqual({ op: "remove", key: "a" });
    expect(toStorageOp({ ...base, op: "clear" })).toEqual({ op: "clear" });
  });
});
