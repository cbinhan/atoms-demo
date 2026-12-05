"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { ExportButton } from "@/components/workspace/export-button";
import { PublishButton } from "@/components/workspace/publish-button";
import { useWorkspace } from "@/stores/workspace-store";

export function TopBar() {
  const title = useWorkspace((state) => state.project.title);
  const icon = useWorkspace((state) => state.project.icon);
  const versionNumber = useWorkspace((state) => state.version?.number ?? null);

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3 max-md:gap-2 max-md:px-2">
      <Link
        href="/"
        aria-label="首页"
        className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" />
        <span className="max-md:sr-only">首页</span>
      </Link>
      <h1 className="flex min-w-0 items-center gap-1.5 text-sm font-medium" data-testid="project-title">
        {icon && <span aria-hidden>{icon}</span>}
        <span className="truncate">{title || "未命名项目"}</span>
      </h1>
      <Badge
        variant={versionNumber === null ? "outline" : "secondary"}
        className="shrink-0"
        data-testid="version-badge"
      >
        {versionNumber === null ? "尚未生成" : `v${versionNumber}`}
      </Badge>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <ExportButton />
        <PublishButton />
      </div>
    </header>
  );
}
