"use client";

import { cn } from "@/lib/utils";
import { useWorkspace, type MobilePane } from "@/stores/workspace-store";

const PANES: { value: MobilePane; label: string }[] = [
  { value: "chat", label: "对话" },
  { value: "preview", label: "预览" },
];

/** "对话 | 预览" at the top of a narrow workspace (SPEC §1.2). */
export function MobilePaneSwitch() {
  const pane = useWorkspace((state) => state.mobilePane);
  const unseen = useWorkspace((state) => state.previewUnseen);
  const setPane = useWorkspace((state) => state.setMobilePane);

  return (
    <div className="flex shrink-0 gap-1 border-b p-1.5" role="tablist" aria-label="切换对话和预览">
      {PANES.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={pane === value}
          onClick={() => setPane(value)}
          data-testid={`mobile-pane-${value}`}
          className={cn(
            "relative flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md text-sm text-muted-foreground",
            pane === value && "bg-muted font-medium text-foreground",
          )}
        >
          {label}
          {value === "preview" && unseen && (
            <span className="size-1.5 rounded-full bg-emerald-500" aria-label="有新版本" data-testid="preview-unseen" />
          )}
        </button>
      ))}
    </div>
  );
}
