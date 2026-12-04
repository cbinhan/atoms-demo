"use client";

import { ChevronDownIcon, ChevronUpIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { FixButton } from "@/components/workspace/fix-button";
import { issueLocation } from "@/lib/agents/fix-request";
import type { Issue } from "@/lib/runtime/bridge-messages";

/**
 * Errors the preview reported while loading (SPEC §8.6): their number, a list
 * that opens, and a button that hands them to Alex.
 */
export function IssueBar({ issues, canFix }: { issues: readonly Issue[]; canFix: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <section
      className="shrink-0 border-t border-red-200 bg-red-50 text-sm text-red-950"
      aria-label="运行问题"
      data-testid="issue-bar"
    >
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          data-testid="issue-bar-toggle"
        >
          <TriangleAlertIcon className="size-4 shrink-0 text-red-600" />
          <span className="truncate font-medium" data-testid="issue-count">
            预览运行时出现 {issues.length} 个问题
          </span>
          {open ? <ChevronUpIcon className="size-4 shrink-0" /> : <ChevronDownIcon className="size-4 shrink-0" />}
        </button>
        {canFix ? (
          <FixButton issues={issues} />
        ) : (
          <span className="shrink-0 text-xs text-red-800">这是旧版本，回到最新版本后才能修复</span>
        )}
      </div>
      {open && (
        <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-red-200 px-3 py-2 text-xs" data-testid="issue-list">
          {issues.map((issue, index) => (
            <li key={index} className="break-words">
              <code className="mr-1.5 font-mono font-medium">{issueLocation(issue) || "未知位置"}</code>
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
