"use client";

import { FileCode2Icon, Loader2Icon } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo } from "react";

import { cn } from "@/lib/utils";
import { fileContent, shownDraft, shownFiles, useWorkspace, visiblePaths } from "@/stores/workspace-store";

const CodeView = dynamic(() => import("./code-view").then((module) => module.CodeView), {
  ssr: false,
  loading: () => <p className="p-4 text-sm text-muted-foreground">正在加载代码视图…</p>,
});

/**
 * File list plus read-only code; follows the file being written (SPEC §1.2).
 * Shows the viewed version instead of the current one while there is one.
 */
export function CodePanel() {
  const files = useWorkspace(shownFiles);
  const draft = useWorkspace(shownDraft);
  const selectedPath = useWorkspace((state) => state.selectedPath);
  const followWriting = useWorkspace((state) => state.followWriting);
  const selectFile = useWorkspace((state) => state.selectFile);

  const paths = useMemo(() => visiblePaths({ files, draft }), [files, draft]);
  const selected = selectedPath !== null && paths.includes(selectedPath) ? selectedPath : (paths[0] ?? null);
  const writingPath = draft?.writingPath ?? null;

  if (paths.length === 0 || selected === null) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
        还没有文件。生成开始后，Alex 写的文件会逐个出现在这里。
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <nav className="w-44 shrink-0 overflow-y-auto border-r p-2 max-md:w-28 max-md:p-1" aria-label="文件">
        <ul className="space-y-0.5">
          {paths.map((path) => (
            <li key={path}>
              <button
                type="button"
                onClick={() => selectFile(path)}
                aria-current={path === selected}
                data-testid="file-item"
                className={cn(
                  "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left font-mono text-xs hover:bg-muted",
                  path === selected && "bg-muted font-medium",
                )}
              >
                {path === writingPath ? (
                  <Loader2Icon className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <FileCode2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{path}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 overflow-hidden" data-testid="code-view" data-path={selected}>
        <CodeView
          path={selected}
          value={fileContent({ files, draft }, selected)}
          follow={followWriting && selected === writingPath}
        />
      </div>
    </div>
  );
}
