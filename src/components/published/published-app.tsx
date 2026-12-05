"use client";

import Link from "next/link";
import { useEffect } from "react";
import { toast } from "sonner";

import { PreviewFrame } from "@/components/preview/preview-frame";
import { getAppDataStore } from "@/lib/runtime/app-data";
import { publishedScope } from "@/lib/slug";

export type PublishedAppProps = {
  slug: string;
  versionId: string;
  files: Readonly<Record<string, string>>;
};

/**
 * A published app filling the window (SPEC §9). Its data lives under
 * `pub:<slug>`, apart from the workspace's, and stays across updates.
 */
export function PublishedApp({ slug, versionId, files }: PublishedAppProps) {
  const scope = publishedScope(slug);

  // The app's data is saved in the background; a failure must not go unseen.
  useEffect(
    () =>
      getAppDataStore().subscribe((event) => {
        if (event.scope === scope && event.error) {
          toast.error(`数据没有保存成功：${event.error.message}`, { id: "app-data-error" });
        }
      }),
    [scope],
  );

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-white">
      {/* The scope doubles as the app's project id, so the real one stays private. */}
      <PreviewFrame files={files} projectId={scope} versionId={versionId} scope={scope} />
      <Link
        href="/"
        className="fixed right-3 bottom-3 z-10 rounded-full border bg-background/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur hover:text-foreground"
        data-testid="made-with"
      >
        由 Atoms Demo 生成
      </Link>
    </main>
  );
}
