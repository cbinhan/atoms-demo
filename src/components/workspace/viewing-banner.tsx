"use client";

import { EyeIcon, HistoryIcon, Loader2Icon, Undo2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useVersions } from "@/hooks/use-versions";
import { useWorkspace } from "@/stores/workspace-store";

/** "Viewing v3 · back to latest · restore this version" (SPEC §9). */
export function ViewingBanner() {
  const { latest, restore } = useVersions();
  const viewing = useWorkspace((state) => state.viewing?.version ?? null);
  const restoring = useWorkspace((state) => state.restoringId);
  const idle = useWorkspace((state) => state.phase === "idle");

  if (!viewing) return null;
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-950"
      role="status"
      data-testid="viewing-banner"
    >
      <EyeIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        正在查看 v{viewing.number}（只读）· {viewing.summary}
      </span>
      <Button size="xs" variant="outline" onClick={latest} data-testid="banner-latest">
        <Undo2Icon />
        回到最新
      </Button>
      <Button
        size="xs"
        onClick={() => void restore(viewing.id)}
        disabled={!idle || restoring !== null}
        title={idle ? undefined : "生成结束后才能恢复"}
        data-testid="banner-restore"
      >
        {restoring === viewing.id ? <Loader2Icon className="animate-spin" /> : <HistoryIcon />}
        恢复此版本
      </Button>
    </div>
  );
}
