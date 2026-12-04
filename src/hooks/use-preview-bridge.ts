"use client";

import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";

import { getAppDataStore, toStorageOp } from "@/lib/runtime/app-data";
import {
  BRIDGE_MARKER,
  bridgeMessageSchema,
  issueKey,
  toIssue,
  type BridgeMessage,
  type Issue,
  type LineMap,
} from "@/lib/runtime/bridge-messages";

/** Generated code can post without going through the bridge's own cap. */
const MAX_ISSUES_PER_DOCUMENT = 50;

export type PreviewBridgeOptions = {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  /** From `assemble`; maps error lines back to source files. */
  lineMap: LineMap;
  versionId: string;
  /** Where the app's data is persisted: `atoms:appdata:<scope>`. */
  scope: string;
  onIssue?: (issue: Issue) => void;
  onReady?: () => void;
  /** Every accepted message, for debugging tools. */
  onMessage?: (message: BridgeMessage) => void;
  /**
   * The app replaced its own document (e.g. `location.reload()`). That
   * document was built from the srcdoc again and holds the data baked in at
   * assembly time, so the caller should rebuild the iframe with current data.
   */
  onSelfReload?: () => void;
};

type Session = {
  /** Id of the first document seen in this iframe. */
  doc: string | null;
  seenIssues: Set<string>;
  stale: boolean;
};

/**
 * Listens to the bridge script of one preview iframe (SPEC §8.4): reports
 * runtime issues with source locations, and persists the app's localStorage
 * writes under the given scope.
 */
export function usePreviewBridge(options: PreviewBridgeOptions): void {
  const { iframeRef, scope } = options;
  const sessionRef = useRef<Session | null>(null);

  const handleMessage = useEffectEvent((event: MessageEvent) => {
    // The iframe runs untrusted, generated code. A message is only accepted
    // when it comes from our iframe's window, from the opaque origin that a
    // sandbox without allow-same-origin has, carries the bridge marker, and
    // matches the schema. Anything else is ignored.
    const frame = iframeRef.current?.contentWindow;
    if (!frame || event.source !== frame) return;
    if (event.origin !== "null") return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    if ((data as { __atoms?: unknown }).__atoms !== BRIDGE_MARKER) return;
    const parsed = bridgeMessageSchema.safeParse(data);
    if (!parsed.success) return;
    const message = parsed.data;

    const session = (sessionRef.current ??= { doc: null, seenIssues: new Set(), stale: false });
    session.doc ??= message.doc;
    if (message.doc !== session.doc) {
      // A reloaded document starts from stale data; applying its writes
      // would overwrite newer ones.
      if (!session.stale) {
        session.stale = true;
        options.onSelfReload?.();
      }
      return;
    }

    options.onMessage?.(message);

    switch (message.type) {
      case "ready":
        if (message.versionId === options.versionId) options.onReady?.();
        break;
      case "storage":
        getAppDataStore().apply(scope, toStorageOp(message));
        break;
      case "error":
      case "rejection": {
        if (session.seenIssues.size >= MAX_ISSUES_PER_DOCUMENT) break;
        const issue = toIssue(message, options.lineMap);
        const key = issueKey(issue);
        if (session.seenIssues.has(key)) break;
        session.seenIssues.add(key);
        options.onIssue?.(issue);
        break;
      }
    }
  });

  const requestRebuild = useEffectEvent(() => {
    const session = sessionRef.current;
    if (!session?.doc || session.stale) return;
    session.stale = true;
    options.onSelfReload?.();
  });

  // A layout effect subscribes before the browser can start loading the
  // srcdoc, so even the document's first messages are received.
  useLayoutEffect(() => {
    // This effect also runs when a page that was kept alive in the background
    // is shown again. Nothing listened in the meantime, and putting the page
    // back can make the browser load the iframe's srcdoc anew. That document
    // holds the data baked in at assembly time, not the app's latest writes,
    // and it announced itself while nobody listened. So if a document had
    // already introduced itself before, rebuild the iframe with current data.
    requestRebuild();

    const onMessage = (event: MessageEvent) => handleMessage(event);
    const flush = () => getAppDataStore().flush(scope);
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };

    window.addEventListener("message", onMessage);
    // Writes are debounced; do not lose the last one when the page goes away.
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      flush();
    };
  }, [scope]);
}
