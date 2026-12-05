"use client";

import { useCallback } from "react";
import { toast } from "sonner";

import { useVersions, VersionLoadError } from "@/hooks/use-versions";
import { planExport } from "@/lib/export/bundle";
import { buildZip, downloadBlob, fetchVendor, ZIP_OPTIONS } from "@/lib/export/zip";
import { useWorkspaceStore } from "@/stores/workspace-store";

/**
 * Exporting a version as a zip that runs from file:// (SPEC §9). Everything
 * happens in the browser: the files come from the workspace or the version
 * cache, the libraries from this site's `/vendor/`.
 */

const EXPORT_FAILED = "导出失败，请检查网络后重试。";

/** Exports one version; a second export waits for the first to end. */
export function useExport(): (versionId: string) => Promise<void> {
  const store = useWorkspaceStore();
  const { loadFiles } = useVersions();

  return useCallback(
    async (versionId: string) => {
      if (store.getState().exportingId !== null) return;
      store.getState().setExporting(versionId);
      try {
        const { version, files } = await loadFiles(versionId);
        const state = store.getState();
        const bundle = planExport({
          title: state.project.title,
          slug: state.project.slug,
          version,
          currentNumber: state.version?.number ?? null,
          requirements: state.project.plan?.requirements.map((requirement) => requirement.text) ?? [],
          files,
          now: new Date(),
          siteUrl: window.location.origin,
        });
        const zip = await buildZip(bundle, fetchVendor);
        const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip", ...ZIP_OPTIONS });
        downloadBlob(blob, bundle.zipName);
        toast.success(`已导出 ${bundle.zipName}，解压后双击 index.html 即可使用`);
      } catch (error) {
        toast.error(error instanceof VersionLoadError ? error.message : EXPORT_FAILED);
      } finally {
        store.getState().setExporting(null);
      }
    },
    [store, loadFiles],
  );
}
