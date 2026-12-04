"use client";

import { CheckIcon, ChevronRightIcon, Loader2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import type { ActivityStep } from "@/lib/sse/events";
import { cn } from "@/lib/utils";

function StepIcon({ status }: { status: ActivityStep["status"] }) {
  if (status === "running") return <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />;
  if (status === "error") return <XIcon className="size-3.5 text-destructive" />;
  return <CheckIcon className="size-3.5 text-emerald-600" />;
}

function summarize(steps: readonly ActivityStep[]): string {
  const running = steps.findLast((step) => step.status === "running");
  if (running) return `${running.label}…`;
  const failed = steps.filter((step) => step.status === "error").length;
  return failed > 0 ? `${steps.length} 个步骤，其中 ${failed} 个有问题` : `${steps.length} 个步骤，全部完成`;
}

/**
 * An agent's work steps (SPEC §1.2). Open while the agent is working and when
 * something went wrong; the user can always toggle it.
 */
export function StepList({ steps, active }: { steps: readonly ActivityStep[]; active: boolean }) {
  const [override, setOverride] = useState<boolean | null>(null);
  if (steps.length === 0) return null;

  const expanded = override ?? (active || steps.some((step) => step.status === "error"));

  return (
    <div className="rounded-lg border bg-muted/40 text-xs" data-testid="steps">
      <button
        type="button"
        onClick={() => setOverride(!expanded)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")} />
        <span className="truncate">{summarize(steps)}</span>
      </button>
      {expanded && (
        <ol className="space-y-1 border-t px-2.5 py-2">
          {steps.map((step) => (
            <li key={step.id} className="flex items-start gap-2" data-step={step.kind} data-status={step.status}>
              <span className="mt-0.5 shrink-0">
                <StepIcon status={step.status} />
              </span>
              <span className="min-w-0 break-words">
                {step.label}
                {step.detail && <span className="ml-1.5 text-muted-foreground">{step.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
