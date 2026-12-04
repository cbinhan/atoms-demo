"use client";

import { EyeIcon, HistoryIcon, Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useVersions } from "@/hooks/use-versions";
import { useWorkspace } from "@/stores/workspace-store";

/** "View" and "restore" for one version (SPEC §9), wherever it is listed. */
export function VersionButtons({ versionId }: { versionId: string }) {
  const { view, restore } = useVersions();
  const isCurrent = useWorkspace((state) => state.version?.id === versionId);
  const isViewed = useWorkspace((state) => state.viewing?.version.id === versionId);
  const loading = useWorkspace((state) => state.viewLoadingId === versionId);
  const restoring = useWorkspace((state) => state.restoringId);
  const idle = useWorkspace((state) => state.phase === "idle");

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        size="xs"
        variant="ghost"
        onClick={() => void view(versionId)}
        disabled={loading || isViewed}
        data-testid="version-view"
      >
        {loading ? <Loader2Icon className="animate-spin" /> : <EyeIcon />}
        {isViewed ? "正在查看" : "查看"}
      </Button>
      {!isCurrent && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void restore(versionId)}
          disabled={!idle || restoring !== null}
          title={idle ? undefined : "生成结束后才能恢复"}
          data-testid="version-restore"
        >
          {restoring === versionId ? <Loader2Icon className="animate-spin" /> : <HistoryIcon />}
          恢复
        </Button>
      )}
    </div>
  );
}
