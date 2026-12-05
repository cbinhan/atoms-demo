"use client";

import { ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProjectSummaryDTO } from "@/lib/sse/events";
import { publicPath } from "@/lib/slug";

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; projects: ProjectSummaryDTO[] };

const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

/** "My projects": the projects created in this browser (SPEC §1.2). */
export function ProjectList() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Fetched in the browser every time the page is shown, so a project made a
  // moment ago is listed when the user comes back from its workspace.
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/projects", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`status ${response.status}`);
        const body = (await response.json()) as { projects: ProjectSummaryDTO[] };
        setState({ status: "ready", projects: body.projects });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className="w-full" aria-labelledby="my-projects">
      <h2 id="my-projects" className="mb-3 text-sm font-medium">
        我的项目
      </h2>

      {state.status === "loading" && (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}

      {state.status === "error" && (
        <div className="flex items-center gap-3 rounded-lg border p-3 text-sm" role="alert">
          <p className="flex-1 text-muted-foreground">项目列表加载失败。</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((count) => count + 1);
            }}
          >
            重试
          </Button>
        </div>
      )}

      {state.status === "ready" && state.projects.length === 0 && (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          还没有项目。在上面描述一个想法，生成的应用会保存在这里。
        </p>
      )}

      {state.status === "ready" && state.projects.length > 0 && (
        <ul className="space-y-2" data-testid="project-list">
          {state.projects.map((project) => (
            <li key={project.id} className="flex items-stretch gap-2">
              <Link
                href={`/project/${project.id}`}
                prefetch={false}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border bg-background px-3 py-2.5 hover:bg-muted"
              >
                <span aria-hidden className="text-lg">
                  {project.icon ?? "📄"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{project.title || "未命名项目"}</span>
                  <span className="block text-xs text-muted-foreground">
                    更新于 {dateFormat.format(new Date(project.updatedAt))}
                  </span>
                </span>
                {!project.hasVersion && <Badge variant="outline">尚未生成</Badge>}
                {project.published && <Badge variant="secondary">已发布</Badge>}
              </Link>
              {/* Beside the row, not inside it: links cannot nest. */}
              {project.published && project.slug && (
                <Button variant="outline" asChild className="h-auto shrink-0 px-2.5">
                  <a
                    href={publicPath(project.slug)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="打开公开链接"
                    data-testid="project-public-link"
                  >
                    <ExternalLinkIcon />
                    <span className="sr-only sm:not-sr-only">公开链接</span>
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
