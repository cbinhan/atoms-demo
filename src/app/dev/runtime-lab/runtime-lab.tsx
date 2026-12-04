"use client";

import { use, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { browser } from "react-dom";

import { PreviewFrame } from "@/components/preview/preview-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { appDataKey, getAppDataStore } from "@/lib/runtime/app-data";
import { assemble } from "@/lib/runtime/assemble";
import type { BridgeMessage, Issue } from "@/lib/runtime/bridge-messages";
import { staticCheck } from "@/lib/runtime/static-check";
import { cn } from "@/lib/utils";

import { LAB_SAMPLES, type LabSample } from "./samples";

const MAX_LOGGED_MESSAGES = 200;

type LoggedMessage = { id: number; message: BridgeMessage };

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function subscribeToAppData(onChange: () => void): () => void {
  return getAppDataStore().subscribe(onChange);
}

const formatLocation = (issue: Issue) =>
  issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ""}` : "（无位置）";

/** One line of JSON; long storage values are cut so the log stays readable. */
function summarize(message: BridgeMessage): string {
  const rest: Record<string, unknown> = { ...message };
  delete rest.__atoms;
  delete rest.doc;
  delete rest.type;
  const json = JSON.stringify(rest);
  return json.length > 240 ? `${json.slice(0, 240)}…` : json;
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function RuntimeLab() {
  use(browser("The lab reads location.hash and localStorage."));

  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => "",
  );
  const sample = LAB_SAMPLES.find((candidate) => `#${candidate.id}` === hash) ?? LAB_SAMPLES[0];

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Runtime Lab</h1>
          <p className="text-sm text-muted-foreground">
            预览运行时调试页，只在开发环境可见。{sample.description}
          </p>
        </div>
        <nav className="flex gap-2" aria-label="示例">
          {LAB_SAMPLES.map((candidate) => (
            <Button
              key={candidate.id}
              asChild
              size="sm"
              variant={candidate.id === sample.id ? "default" : "outline"}
            >
              <a href={`#${candidate.id}`}>{candidate.name}</a>
            </Button>
          ))}
        </nav>
      </header>
      <LabSession key={sample.id} sample={sample} />
    </main>
  );
}

function LabSession({ sample }: { sample: LabSample }) {
  const scope = `lab:${sample.id}`;
  const versionId = `lab-${sample.id}-v1`;
  const storageKey = appDataKey(scope);

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [messages, setMessages] = useState<LoggedMessage[]>([]);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [readyCount, setReadyCount] = useState(0);
  const [storageError, setStorageError] = useState<string | null>(null);

  const persisted = useSyncExternalStore(
    subscribeToAppData,
    () => window.localStorage.getItem(storageKey) ?? "",
    () => "",
  );

  useEffect(
    () =>
      getAppDataStore().subscribe((event) => {
        if (event.scope === scope) setStorageError(event.error?.message ?? null);
      }),
    [scope],
  );

  const analysis = useMemo(
    () => ({
      warnings: assemble(sample.files, { projectId: "lab", versionId, initialStore: {} }).warnings,
      check: staticCheck(sample.files),
    }),
    [sample, versionId],
  );

  const reload = () => {
    setMessages([]);
    setIssues([]);
    setReadyCount(0);
    setRefreshNonce((nonce) => nonce + 1);
  };

  const clearData = () => {
    getAppDataStore().clear(scope);
    reload();
  };

  const expected = sample.expectedIssue;
  const firstIssue = issues[0];
  const firstMatches =
    expected !== undefined &&
    firstIssue?.file === expected.file &&
    firstIssue.line === expected.line;

  return (
    <div className="grid flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <section className="flex min-h-[640px] flex-col overflow-hidden rounded-xl border bg-background">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <Button size="sm" variant="outline" onClick={reload}>
            刷新预览
          </Button>
          <Button size="sm" variant="outline" onClick={clearData}>
            清空应用数据
          </Button>
          <span className="ml-auto text-xs text-muted-foreground" data-testid="lab-ready">
            {readyCount > 0 ? `已收到 ready（${readyCount} 次）` : "等待 ready…"}
          </span>
        </div>
        <div className="min-h-0 flex-1">
          <PreviewFrame
            files={sample.files}
            projectId="lab"
            versionId={versionId}
            scope={scope}
            refreshNonce={refreshNonce}
            onReady={() => setReadyCount((count) => count + 1)}
            onIssue={(issue) => setIssues((list) => [...list, issue])}
            onBridgeMessage={(message) =>
              setMessages((list) => [
                ...list.slice(-(MAX_LOGGED_MESSAGES - 1)),
                { id: (list.at(-1)?.id ?? 0) + 1, message },
              ])
            }
          />
        </div>
      </section>

      <div className="flex min-w-0 flex-col gap-4">
        <Panel title="映射后的问题" count={issues.length} testId="lab-issues">
          {expected && (
            <p className="mb-2 text-xs text-muted-foreground">
              预期共 2 条，第一条定位到{" "}
              <code className="font-mono">
                {expected.file}:{expected.line}
              </code>
              {firstIssue && (
                <span className={cn("ml-2 font-medium", firstMatches ? "text-emerald-600" : "text-destructive")}>
                  {firstMatches ? "✓ 一致" : "✗ 不一致"}
                </span>
              )}
            </p>
          )}
          {issues.length === 0 ? (
            <Empty>没有运行问题。</Empty>
          ) : (
            <ol className="space-y-2">
              {issues.map((issue, index) => (
                <li key={index} className="rounded-lg border p-2 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge variant="destructive">{issue.kind}</Badge>
                    <code className="font-mono font-medium">{formatLocation(issue)}</code>
                  </div>
                  <p className="mt-1 break-words">{issue.message}</p>
                  {issue.stack && (
                    <pre className="mt-1 overflow-x-auto text-[11px] whitespace-pre-wrap text-muted-foreground">
                      {issue.stack}
                    </pre>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Bridge 消息" count={messages.length} testId="lab-messages">
          {messages.length === 0 ? (
            <Empty>还没有收到消息。</Empty>
          ) : (
            <ol className="max-h-64 space-y-1 overflow-y-auto">
              {messages.map(({ id, message }) => (
                <li key={id} className="flex items-start gap-2 text-xs">
                  <span className="w-6 shrink-0 text-right text-muted-foreground tabular-nums">{id}</span>
                  <Badge variant="secondary">{message.type}</Badge>
                  <code className="min-w-0 font-mono break-all text-muted-foreground">{summarize(message)}</code>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="已持久化的应用数据" testId="lab-persisted">
          <p className="mb-2 text-xs text-muted-foreground">
            主站 localStorage 的 <code className="font-mono">{storageKey}</code>，写入有 300ms 防抖。
          </p>
          {storageError && <p className="mb-2 text-xs text-destructive">保存失败：{storageError}</p>}
          {persisted === "" ? (
            <Empty>（空）</Empty>
          ) : (
            <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap">
              {prettyJson(persisted)}
            </pre>
          )}
        </Panel>

        <Panel title="拼装与静态自检" testId="lab-static">
          <p className="text-xs">
            静态自检：
            <span className={analysis.check.ok ? "text-emerald-600" : "text-destructive"}>
              {analysis.check.ok ? "通过" : `${analysis.check.errors.length} 个错误`}
            </span>
            ，{analysis.check.warnings.length} 条提示；拼装 warnings {analysis.warnings.length} 条。
          </p>
          <IssueList issues={[...analysis.check.errors, ...analysis.check.warnings, ...analysis.warnings]} />
        </Panel>
      </div>
    </div>
  );
}

function Panel({
  title,
  count,
  testId,
  children,
}: {
  title: string;
  count?: number;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-background p-3" data-testid={testId}>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-medium">
        {title}
        {count !== undefined && <Badge variant="outline">{count}</Badge>}
      </h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 text-xs">
      {issues.map((issue, index) => (
        <li key={index}>
          <code className="font-mono">{formatLocation(issue)}</code> {issue.message}
        </li>
      ))}
    </ul>
  );
}
