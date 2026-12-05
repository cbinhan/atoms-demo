"use client";

import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { QuotaDTO } from "@/lib/ratelimit";

/**
 * What this browser can still start today (SPEC §10), shared by the home
 * page and the workspace, so a client-side navigation shows it at once. The
 * server decides; this only tells the user before they try.
 */

type QuotaState = {
  /** Null until known, or when it could not be loaded: then nothing is shown. */
  quota: QuotaDTO | null;
};

const quotaStore = createStore<QuotaState>(() => ({ quota: null }));

/** Only the newest request may write, whatever order the answers come in. */
let latest = 0;

export async function refreshQuota(): Promise<void> {
  const request = ++latest;
  try {
    const response = await fetch("/api/quota", { cache: "no-store" });
    if (!response.ok) return;
    const quota = (await response.json()) as QuotaDTO;
    if (request === latest) quotaStore.setState({ quota });
  } catch {
    // Offline for a moment: keep what is shown; the server still decides.
  }
}

/** The quota as last loaded, outside React. */
export function quotaSnapshot(): QuotaDTO | null {
  return quotaStore.getState().quota;
}

export function useQuota(): QuotaDTO | null {
  return useStore(quotaStore, (state) => state.quota);
}

