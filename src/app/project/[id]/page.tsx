import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { Workspace } from "@/components/workspace/workspace";
import { isUuid, NOT_FOUND_MESSAGE } from "@/lib/api-server";
import { getRepo } from "@/lib/db/repo";
import { getOwnerId } from "@/lib/identity";
import type { WorkspaceDTO } from "@/lib/sse/events";
import { loadWorkspace } from "@/lib/workspace";

function Notice({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-lg font-medium">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{detail}</p>
      <Link href="/" className="text-sm underline underline-offset-4">
        回到首页
      </Link>
    </main>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="flex h-dvh flex-col" aria-busy="true">
      <div className="flex h-12 items-center gap-3 border-b px-3">
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-[38%] space-y-3 border-r p-4">
          <Skeleton className="ml-auto h-9 w-2/3" />
          <Skeleton className="h-24 w-5/6" />
        </div>
        <div className="flex-1 p-4">
          <Skeleton className="size-full" />
        </div>
      </div>
    </div>
  );
}

async function WorkspaceLoader({ params }: { params: Promise<{ id: string }> }) {
  // Request-time APIs stay outside the try block.
  const { id } = await params;
  const ownerId = await getOwnerId();
  // The workspace is per user and must be current: render it for the actual
  // request, never ahead of time for a prefetch.
  await connection();
  if (!ownerId || !isUuid(id)) return <Notice title="无法打开这个项目" detail={NOT_FOUND_MESSAGE} />;

  let workspace: WorkspaceDTO | null;
  try {
    workspace = await loadWorkspace(getRepo(), id, ownerId);
  } catch {
    console.error("[project.page] failed to load the workspace");
    return <Notice title="加载失败" detail="暂时无法读取项目数据，请刷新页面重试。" />;
  }
  // The same notice for "does not exist" and "not yours" (SPEC §4).
  if (!workspace) return <Notice title="无法打开这个项目" detail={NOT_FOUND_MESSAGE} />;

  return <Workspace key={workspace.project.id} initial={workspace} />;
}

export default function ProjectPage({ params }: PageProps<"/project/[id]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <WorkspaceLoader params={params} />
    </Suspense>
  );
}
