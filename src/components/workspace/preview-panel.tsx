"use client";

import { Loader2Icon } from "lucide-react";

import { PreviewFrame } from "@/components/preview/preview-frame";
import { progressText, useWorkspace } from "@/stores/workspace-store";

/** The current version running in the sandboxed preview (SPEC §8.4). */
export function PreviewPanel() {
  const projectId = useWorkspace((state) => state.project.id);
  const version = useWorkspace((state) => state.version);
  const files = useWorkspace((state) => state.files);
  const progress = useWorkspace(progressText);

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

  // Only a finished version reaches the iframe; files of a run in progress
  // are shown in the code tab.
  return <PreviewFrame files={files} projectId={projectId} versionId={version.id} scope={projectId} />;
}
