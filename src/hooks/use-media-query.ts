"use client";

import { useSyncExternalStore } from "react";

/** Below this width the workspace shows one pane at a time (SPEC §1.2). */
export const NARROW_QUERY = "(max-width: 767px)";

function subscribe(onChange: () => void): () => void {
  const list = window.matchMedia(NARROW_QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

/**
 * Whether the screen is phone-sized. The server renders the wide layout;
 * a phone switches right after hydration.
 */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}
