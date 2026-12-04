import type { BridgeStorageMessage } from "@/lib/runtime/bridge-messages";
import { MAX_STORAGE_BYTES } from "@/lib/runtime/contract";

/**
 * Parent-side persistence of a generated app's localStorage data (SPEC §8.4).
 *
 * The sandboxed iframe has no storage of its own, so its shim mirrors every
 * write to the host page, which keeps one JSON blob per scope in the host's
 * localStorage under `atoms:appdata:<scope>`.
 */

export const appDataKey = (scope: string) => `atoms:appdata:${scope}`;

export const APP_DATA_DEBOUNCE_MS = 300;

/**
 * Upper bound for one scope's serialised JSON. The 1MB cap counts raw
 * characters, but JSON escaping can inflate them several times over, and all
 * scopes share the host origin's quota.
 */
export const MAX_SERIALIZED_CHARS = 2 * MAX_STORAGE_BYTES;

export type StorageOp =
  | { op: "set"; key: string; value: string }
  | { op: "remove"; key: string }
  | { op: "clear" };

export type AppDataEvent = { scope: string; error?: Error };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type ScopeState = {
  data: Map<string, string>;
  /** Sum of key and value lengths, the unit of `MAX_STORAGE_BYTES`. */
  size: number;
  timer: ReturnType<typeof setTimeout> | null;
};

/** Extracts the storage operation carried by a bridge message. */
export function toStorageOp(message: BridgeStorageMessage): StorageOp {
  if (message.op === "set") return { op: "set", key: message.key, value: message.value };
  if (message.op === "remove") return { op: "remove", key: message.key };
  return { op: "clear" };
}

export class AppDataStore {
  private readonly scopes = new Map<string, ScopeState>();
  private readonly listeners = new Set<(event: AppDataEvent) => void>();

  constructor(
    private readonly storage: StorageLike,
    private readonly delayMs: number = APP_DATA_DEBOUNCE_MS,
  ) {}

  /** A snapshot of the scope's data, including writes not yet persisted. */
  get(scope: string): Record<string, string> {
    return Object.fromEntries(this.state(scope).data);
  }

  /**
   * Applies one operation and schedules a debounced write. Returns false when
   * a `set` is refused for exceeding the cap: the iframe's shim enforces the
   * same limit, but generated code can post messages without going through it.
   */
  apply(scope: string, op: StorageOp): boolean {
    const state = this.state(scope);
    if (op.op === "set") {
      const previous = state.data.get(op.key);
      const size =
        state.size -
        (previous === undefined ? 0 : op.key.length + previous.length) +
        op.key.length +
        op.value.length;
      if (size > MAX_STORAGE_BYTES) return false;
      state.data.set(op.key, op.value);
      state.size = size;
    } else if (op.op === "remove") {
      const previous = state.data.get(op.key);
      if (previous === undefined) return true;
      state.data.delete(op.key);
      state.size -= op.key.length + previous.length;
    } else {
      state.data.clear();
      state.size = 0;
    }

    state.timer ??= setTimeout(() => this.persist(scope), this.delayMs);
    this.emit({ scope });
    return true;
  }

  /** Writes pending changes now, for one scope or for all of them. */
  flush(scope?: string): void {
    for (const [name, state] of this.scopes) {
      if ((scope === undefined || scope === name) && state.timer !== null) this.persist(name);
    }
  }

  /** Deletes the scope's data immediately, dropping any pending write. */
  clear(scope: string): void {
    const state = this.scopes.get(scope);
    if (state?.timer != null) clearTimeout(state.timer);
    this.scopes.set(scope, { data: new Map(), size: 0, timer: null });
    try {
      this.storage.removeItem(appDataKey(scope));
      this.emit({ scope });
    } catch (error) {
      this.emit({ scope, error: toError(error) });
    }
  }

  /** Notified after every change and whenever persisting fails. */
  subscribe(listener: (event: AppDataEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private state(scope: string): ScopeState {
    let state = this.scopes.get(scope);
    if (!state) {
      const data = this.load(scope);
      let size = 0;
      for (const [key, value] of data) size += key.length + value.length;
      state = { data, size, timer: null };
      this.scopes.set(scope, state);
    }
    return state;
  }

  /** Reads a scope from storage; anything malformed counts as empty. */
  private load(scope: string): Map<string, string> {
    const data = new Map<string, string>();
    try {
      const raw = this.storage.getItem(appDataKey(scope));
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === "string") data.set(key, value);
        }
      }
    } catch {
      // Unreadable or corrupt data: start empty rather than break the preview.
    }
    return data;
  }

  private persist(scope: string): void {
    const state = this.scopes.get(scope);
    if (!state) return;
    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = null;

    try {
      if (state.data.size === 0) {
        this.storage.removeItem(appDataKey(scope));
      } else {
        const json = JSON.stringify(Object.fromEntries(state.data));
        if (json.length > MAX_SERIALIZED_CHARS) {
          throw new Error("应用数据过大，未能保存");
        }
        this.storage.setItem(appDataKey(scope), json);
      }
      this.emit({ scope });
    } catch (error) {
      this.emit({ scope, error: toError(error) });
    }
  }

  private emit(event: AppDataEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

let shared: AppDataStore | undefined;

/** In-memory stand-in for when localStorage is unavailable (e.g. blocked). */
function memoryStorage(): StorageLike {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

/** The page-wide store backed by `window.localStorage`. Browser only. */
export function getAppDataStore(): AppDataStore {
  if (!shared) {
    let storage: StorageLike;
    try {
      storage = window.localStorage;
    } catch {
      storage = memoryStorage();
    }
    shared = new AppDataStore(storage);
  }
  return shared;
}
