"use client";

import { Badge } from "@/components/ui/badge";
import { ExportButton } from "@/components/workspace/export-button";
import { VersionButtons } from "@/components/workspace/version-buttons";
import type { VersionSource } from "@/lib/sse/events";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/stores/workspace-store";

export const SOURCE_LABELS: Record<VersionSource, string> = {
  generate: "生成",
  edit: "修改",
  fix: "修复",
  restore: "恢复",
};

const timeFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

/** Every version, newest first, with the current one marked (SPEC §9). */
export function VersionsPanel() {
  const versions = useWorkspace((state) => state.versions);
  const currentId = useWorkspace((state) => state.version?.id ?? null);
  const viewedId = useWorkspace((state) => state.viewing?.version.id ?? null);

  if (versions.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        还没有版本。每次生成、修改、修复或恢复都会在这里留下一个版本。
      </div>
    );
  }

  return (
    <ol className="h-full space-y-2 overflow-y-auto p-3" aria-label="版本列表">
      {versions.map((version) => {
        const isCurrent = version.id === currentId;
        return (
          <li
            key={version.id}
            className={cn(
              "flex items-start gap-3 rounded-lg border p-3 text-sm",
              isCurrent && "border-primary/40 bg-primary/5",
              version.id === viewedId && "ring-2 ring-amber-400",
            )}
            data-testid="version-row"
            data-number={version.number}
            data-current={isCurrent}
          >
            <Badge variant={isCurrent ? "default" : "secondary"}>v{version.number}</Badge>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{SOURCE_LABELS[version.source]}</span>
                {/* Formatted in the viewer's time zone, which the server does not know. */}
                <time dateTime={version.createdAt} suppressHydrationWarning>
                  {timeFormat.format(new Date(version.createdAt))}
                </time>
                {isCurrent && <span className="font-medium text-primary">当前版本</span>}
              </p>
              <p className="mt-1 break-words">{version.summary}</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <VersionButtons versionId={version.id} />
              <ExportButton versionId={version.id} compact />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
