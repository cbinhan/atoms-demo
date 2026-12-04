"use client";

import { WrenchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useRun } from "@/hooks/use-run";
import { fixRequest } from "@/lib/agents/fix-request";
import type { Issue } from "@/lib/runtime/bridge-messages";
import { useWorkspace } from "@/stores/workspace-store";

/** "Let Alex fix it": a fix run for the current version (SPEC §8.6). */
export function FixButton({ issues }: { issues: readonly Issue[] }) {
  const { start } = useRun();
  const ready = useWorkspace((state) => state.phase === "idle" && state.restoringId === null);

  return (
    <Button
      size="xs"
      onClick={() => start(fixRequest(issues))}
      disabled={!ready || issues.length === 0}
      title={ready ? undefined : "当前的生成结束后才能修复"}
      data-testid="fix-button"
    >
      <WrenchIcon />
      让 Alex 修复
    </Button>
  );
}
