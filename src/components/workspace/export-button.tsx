"use client";

import { DownloadIcon, Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useExport } from "@/hooks/use-export";
import { useWorkspace } from "@/stores/workspace-store";

/**
 * "Export code" (SPEC §9): the current version in the top bar, or the given
 * version in the versions tab.
 */
export function ExportButton({ versionId, compact = false }: { versionId?: string; compact?: boolean }) {
  const exportVersion = useExport();
  const currentId = useWorkspace((state) => state.version?.id ?? null);
  const exportingId = useWorkspace((state) => state.exportingId);
  const target = versionId ?? currentId;

  return (
    <Button
      size={compact ? "xs" : "sm"}
      variant={compact ? "ghost" : "outline"}
      onClick={() => target && void exportVersion(target)}
      disabled={target === null || exportingId !== null}
      title={target === null ? "生成出第一个版本后才能导出" : "下载 zip，解压后双击 index.html 即可离线使用"}
      aria-label={compact ? "导出" : "导出代码"}
      data-testid={compact ? "version-export" : "export-button"}
    >
      {exportingId !== null && exportingId === target ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
      {/* A phone's top bar has room for the icon only. */}
      {compact ? "导出" : <span className="max-md:sr-only">导出代码</span>}
    </Button>
  );
}
