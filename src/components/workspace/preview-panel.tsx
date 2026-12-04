"use client";

import { EraserIcon, Loader2Icon, RotateCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PreviewFrame } from "@/components/preview/preview-frame";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IssueBar } from "@/components/workspace/issue-bar";
import { getAppDataStore } from "@/lib/runtime/app-data";
import { collectIssue, documentReady, issuesOf, runtimeIssues } from "@/lib/runtime/runtime-issues";
import { progressText, shownFiles, shownVersion, useWorkspace } from "@/stores/workspace-store";

/**
 * The version on show running in the sandboxed preview (SPEC §8.4), with its
 * toolbar (SPEC §1.2) and the runtime errors it reported (SPEC §8.6).
 */
export function PreviewPanel() {
  const projectId = useWorkspace((state) => state.project.id);
  const version = useWorkspace(shownVersion);
  const files = useWorkspace(shownFiles);
  const isViewing = useWorkspace((state) => state.viewing !== null);
  const progress = useWorkspace(progressText);

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [collected, setCollected] = useState(() => runtimeIssues(""));
  const [confirmingClear, setConfirmingClear] = useState(false);

  // The app's data is saved in the background; a failure must not go unseen.
  useEffect(
    () =>
      getAppDataStore().subscribe((event) => {
        if (event.scope === projectId && event.error) {
          toast.error(`应用数据没有保存成功：${event.error.message}`, { id: "app-data-error" });
        }
      }),
    [projectId],
  );

  if (!version) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground" data-testid="preview-empty">
        {progress ? (
          <>
            <Loader2Icon className="size-5 animate-spin" />
            <p>{progress}</p>
            <p className="text-xs">写完并通过自检后，应用会显示在这里。</p>
          </>
        ) : (
          <p>还没有可以预览的版本。在左侧描述你想要的应用。</p>
        )}
      </div>
    );
  }

  // One document per version and refresh; its errors belong to it alone.
  const documentKey = `${version.id}:${refreshNonce}`;
  const issues = issuesOf(collected, documentKey);
  const refresh = () => setRefreshNonce((nonce) => nonce + 1);

  const clearAppData = () => {
    getAppDataStore().clear(projectId);
    setConfirmingClear(false);
    refresh();
    toast.success("已清空应用数据，应用回到了初始状态");
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2" data-testid="preview-toolbar">
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground">
          v{version.number}
          {isViewing ? "（只读查看）" : ""}
          {progress && !isViewing ? ` · ${progress}` : ""}
        </span>
        <Button size="xs" variant="ghost" onClick={refresh} data-testid="preview-refresh">
          <RotateCwIcon />
          刷新
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setConfirmingClear(true)} data-testid="preview-clear">
          <EraserIcon />
          清空应用数据
        </Button>
      </div>

      <div className="min-h-0 flex-1">
        <PreviewFrame
          files={files}
          projectId={projectId}
          versionId={version.id}
          scope={projectId}
          refreshNonce={refreshNonce}
          onReady={() => setCollected((state) => documentReady(state, documentKey, Date.now()))}
          onIssue={(issue) => setCollected((state) => collectIssue(state, documentKey, issue, Date.now()))}
        />
      </div>

      {issues.length > 0 && <IssueBar issues={issues} canFix={!isViewing} />}

      <Dialog open={confirmingClear} onOpenChange={setConfirmingClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>清空应用数据？</DialogTitle>
            <DialogDescription>
              应用在这个浏览器里保存的数据会被删除（所有版本共用这份数据），预览会重新加载并回到初始状态。代码和版本不受影响。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">取消</Button>
            </DialogClose>
            <Button variant="destructive" onClick={clearAppData} data-testid="confirm-clear">
              清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
