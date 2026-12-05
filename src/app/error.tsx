"use client";

import Link from "next/link";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";

/**
 * Any page that fails to render (SPEC §10). The error's text is not shown:
 * in production it is a generic message anyway, and the digest is enough to
 * find the server log.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
    console.error("[page] render failed", digest ?? "");
  }, [error]);

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center" data-testid="error-page">
      <h1 className="text-lg font-medium">页面出错了</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        可能是网络波动或服务暂时不可用。你的项目和数据都还在，重试一下通常就好。
      </p>
      <div className="mt-2 flex items-center gap-3">
        <Button onClick={() => retry()}>重试</Button>
        <Link href="/" className="text-sm underline underline-offset-4">
          回到首页
        </Link>
      </div>
    </main>
  );
}
