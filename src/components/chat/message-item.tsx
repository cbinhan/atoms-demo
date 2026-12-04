"use client";

import { CircleAlertIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";

import { StepList } from "@/components/chat/step-list";
import { Markdown } from "@/components/common/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FixButton } from "@/components/workspace/fix-button";
import { VersionButtons } from "@/components/workspace/version-buttons";
import { SOURCE_LABELS } from "@/components/workspace/versions-panel";
import { useRun } from "@/hooks/use-run";
import { issueLocation } from "@/lib/agents/fix-request";
import type { RunRequest } from "@/lib/agents/schemas";
import type { Issue } from "@/lib/runtime/bridge-messages";
import type { MessageData, MessageMeta } from "@/lib/sse/events";
import { cn } from "@/lib/utils";
import { useWorkspace, type ChatMessage } from "@/stores/workspace-store";

const AGENTS = {
  mike: { name: "Mike", role: "Team Leader", badge: "bg-sky-600" },
  alex: { name: "Alex", role: "工程师", badge: "bg-violet-600" },
} as const;

function formatMeta(meta: MessageMeta): string {
  const parts: string[] = [];
  if (meta.durationMs !== undefined) parts.push(`用时 ${(meta.durationMs / 1000).toFixed(1)} 秒`);
  if (meta.tokensIn !== undefined && meta.tokensOut !== undefined) {
    parts.push(`tokens ${meta.tokensIn.toLocaleString()} 入 / ${meta.tokensOut.toLocaleString()} 出`);
  }
  if (meta.model) parts.push(meta.model);
  return parts.join(" · ");
}

function PlanCard({ plan }: { plan: Extract<MessageData, { type: "plan" }> }) {
  return (
    <div className="rounded-lg border bg-background p-3 text-sm" data-testid="plan-card">
      <p className="font-medium">
        {plan.icon && <span className="mr-1.5">{plan.icon}</span>}
        {plan.title || "项目计划"}
      </p>
      <p className="mt-2 text-xs font-medium text-muted-foreground">需求清单</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        {plan.requirements.map((requirement) => (
          <li key={requirement}>{requirement}</li>
        ))}
      </ol>
      {plan.files.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">文件规划</p>
          <ul className="mt-1 space-y-0.5">
            {plan.files.map((file) => (
              <li key={file.path} className="flex gap-2">
                <code className="shrink-0 font-mono text-xs leading-5">{file.path}</code>
                <span className="min-w-0 text-muted-foreground">{file.purpose}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * What the self-check still found in a version (`versions.issues`). While the
 * version is the current one, the same fix as for runtime errors is offered.
 */
function RemainingIssues({ issues, versionId }: { issues: readonly Issue[]; versionId: string | null }) {
  const isCurrent = useWorkspace((state) => versionId !== null && state.version?.id === versionId);
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900" data-testid="remaining-issues">
      <p className="flex items-center gap-1.5 font-medium">
        <TriangleAlertIcon className="size-3.5" />
        自检后仍有 {issues.length} 个问题，应用可能无法正常运行
      </p>
      <ul className="mt-1 space-y-0.5">
        {issues.slice(0, 5).map((issue, index) => (
          <li key={index} className="break-words">
            {issueLocation(issue) && <code className="mr-1.5 font-mono">{issueLocation(issue)}</code>}
            {issue.message}
          </li>
        ))}
      </ul>
      {isCurrent && (
        <div className="mt-2">
          <FixButton issues={issues} />
        </div>
      )}
    </div>
  );
}

function AgentMessage({ message }: { message: ChatMessage }) {
  const agent = AGENTS[message.agent ?? "mike"];
  const streaming = message.streaming === true;
  const { data } = message;

  return (
    <article className="flex gap-2.5" data-testid="agent-message" data-agent={message.agent} data-kind={message.kind}>
      <div
        aria-hidden
        className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white", agent.badge)}
      >
        {agent.name[0]}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-xs">
          <span className="font-medium">{agent.name}</span>
          <span className="ml-1.5 text-muted-foreground">{agent.role}</span>
        </p>
        {message.content && <Markdown>{message.content}</Markdown>}
        {data?.type === "plan" && <PlanCard plan={data} />}
        <StepList steps={message.steps ?? []} active={streaming} />
        {data?.type === "code" && data.issues.length > 0 && (
          <RemainingIssues issues={data.issues} versionId={data.versionId} />
        )}
        {message.meta && !streaming && (
          <p className="text-[11px] text-muted-foreground" data-testid="message-meta">
            {formatMeta(message.meta)}
          </p>
        )}
      </div>
    </article>
  );
}

/** "Retry" sends the same request again (SPEC §6.3). */
export function ErrorCard({
  text,
  request,
  canRetry,
}: {
  text: string;
  request: RunRequest | null;
  canRetry: boolean;
}) {
  const { start } = useRun();
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
      data-testid="error-card"
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="break-words">{text}</p>
        {request && canRetry && (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => start(request)}>
            <RotateCcwIcon />
            重试
          </Button>
        )}
      </div>
    </div>
  );
}

/** Version number, summary, and "view" / "restore" (SPEC §1.2). */
function VersionCard({ data, summary }: { data: Extract<MessageData, { type: "version" }>; summary: string }) {
  const isCurrent = useWorkspace((state) => state.version?.id === data.versionId);
  return (
    <div
      className="flex flex-wrap items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
      data-testid="version-card"
      data-number={data.number}
    >
      <Badge variant={isCurrent ? "default" : "secondary"}>v{data.number}</Badge>
      <div className="min-w-0 flex-1">
        <p className="break-words">{summary}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {SOURCE_LABELS[data.source]}
          {isCurrent && " · 当前版本"}
        </p>
      </div>
      <VersionButtons versionId={data.versionId} />
    </div>
  );
}

export function MessageItem({ message, isLast }: { message: ChatMessage; isLast: boolean }) {
  const idle = useWorkspace((state) => state.phase === "idle");
  const hasNotice = useWorkspace((state) => state.notice !== null);
  const { data } = message;

  if (message.role === "user") {
    return (
      <div className="flex justify-end" data-testid="user-message">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-primary-foreground">
          {message.content}
        </p>
      </div>
    );
  }

  if (message.role === "agent") return <AgentMessage message={message} />;

  if (message.kind === "error") {
    return (
      <ErrorCard
        text={message.content}
        request={data?.type === "error" && data.retryable ? data.request : null}
        // Only the most recent failure can be retried.
        canRetry={isLast && idle && !hasNotice}
      />
    );
  }

  if (data?.type === "version") return <VersionCard data={data} summary={message.content} />;

  return (
    <p className="text-center text-xs text-muted-foreground" data-testid="system-note">
      {message.content}
    </p>
  );
}
