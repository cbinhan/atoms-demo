"use client";

import { Suspense, use, useRef, useState } from "react";
import { browser } from "react-dom";

import { usePreviewBridge } from "@/hooks/use-preview-bridge";
import { getAppDataStore } from "@/lib/runtime/app-data";
import { assemble } from "@/lib/runtime/assemble";
import type { BridgeMessage, Issue } from "@/lib/runtime/bridge-messages";
import { cn } from "@/lib/utils";

export type PreviewFrameProps = {
  /** The version's files. Read once per document; see `versionId`. */
  files: Readonly<Record<string, string>>;
  projectId: string;
  /** Identifies `files`: the preview is rebuilt when this changes. */
  versionId: string;
  /** Where the app's data lives: the project id, or `pub:<slug>` when published. */
  scope: string;
  /** Change it to reload the preview, e.g. from a refresh button. */
  refreshNonce?: number;
  /** A runtime error or unhandled rejection, located in the source files. */
  onIssue?: (issue: Issue) => void;
  /** The document finished loading (DOMContentLoaded). */
  onReady?: () => void;
  /** Every accepted bridge message, for debugging tools. */
  onBridgeMessage?: (message: BridgeMessage) => void;
  className?: string;
};

/** At most this many self-reloads are followed per window; more means a reload loop. */
const MAX_SELF_RELOADS = 5;
const SELF_RELOAD_WINDOW_MS = 10_000;

/**
 * Runs a generated app in a sandboxed iframe (SPEC §8.4) and keeps its
 * localStorage data across reloads.
 */
export function PreviewFrame(props: PreviewFrameProps) {
  const { scope, versionId, refreshNonce = 0, className } = props;
  const [selfReloads, setSelfReloads] = useState(0);
  const recentSelfReloads = useRef<number[]>([]);

  // The app reloaded its own document, which now holds outdated data: build a
  // fresh one. Bounded, so that an app stuck in a reload loop cannot make the
  // host page rebuild the iframe as fast as it can post messages.
  const handleSelfReload = () => {
    const now = Date.now();
    const recent = recentSelfReloads.current.filter((time) => now - time < SELF_RELOAD_WINDOW_MS);
    if (recent.length < MAX_SELF_RELOADS) {
      recent.push(now);
      setSelfReloads((count) => count + 1);
    }
    recentSelfReloads.current = recent;
  };

  // One document per key: the HTML is assembled when the document mounts and
  // never again, so unrelated re-renders of the page cannot reload the iframe.
  const documentKey = [scope, versionId, refreshNonce, selfReloads].join("\n");

  return (
    <Suspense fallback={<div aria-busy="true" className={cn("size-full bg-white", className)} />}>
      <PreviewDocument key={documentKey} {...props} onSelfReload={handleSelfReload} />
    </Suspense>
  );
}

function PreviewDocument({
  files,
  projectId,
  versionId,
  scope,
  onIssue,
  onReady,
  onBridgeMessage,
  onSelfReload,
  className,
}: PreviewFrameProps & { onSelfReload: () => void }) {
  // The document embeds the app's stored data, which only the browser has.
  use(browser("The preview embeds app data read from localStorage."));

  const [assembled] = useState(() =>
    assemble(files, { projectId, versionId, initialStore: getAppDataStore().get(scope) }),
  );
  const iframeRef = useRef<HTMLIFrameElement>(null);

  usePreviewBridge({
    iframeRef,
    lineMap: assembled.lineMap,
    versionId,
    scope,
    onIssue,
    onReady,
    onMessage: onBridgeMessage,
    onSelfReload,
  });

  // Generated code is untrusted. The sandbox must never include
  // allow-same-origin (it would give the code this site's origin) or
  // allow-top-navigation (it could navigate the host page away).
  return (
    <iframe
      ref={iframeRef}
      title="应用预览"
      srcDoc={assembled.html}
      sandbox="allow-scripts allow-forms allow-modals allow-popups"
      className={cn("size-full border-0 bg-white", className)}
    />
  );
}
