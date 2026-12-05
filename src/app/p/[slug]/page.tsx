import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";

import { PublishedApp } from "@/components/published/published-app";
import { getRepo } from "@/lib/db/repo";
import { getEnv } from "@/lib/env";
import { loadPublishedApp } from "@/lib/publish";
import { publicPath } from "@/lib/slug";
import { collapseWhitespace, truncateChars } from "@/lib/text";

/**
 * A published app, full screen, for anyone (SPEC §9). Read for every request,
 * so an update or taking it offline shows at once.
 *
 * A missing or offline app renders the not-found page with status 200: with
 * Cache Components the response starts before a request-time check can run
 * (SPEC §9 has the measurements).
 */

const DESCRIPTION_CHARS = 120;
const DEFAULT_DESCRIPTION = "由 Atoms Demo 生成的应用，打开即可使用，无需注册。";

/** One lookup per request, shared by the metadata and the page. */
const getPublished = cache((slug: string) => loadPublishedApp(getRepo(), slug));

export async function generateMetadata({ params }: PageProps<"/p/[slug]">): Promise<Metadata> {
  // Request-time APIs stay outside the try block.
  const { slug } = await params;
  await connection();

  let app: Awaited<ReturnType<typeof getPublished>>;
  try {
    app = await getPublished(slug);
  } catch {
    // The page reports the failure; the metadata just stays generic.
    return { title: "Atoms Demo" };
  }
  if (!app) return { title: "应用不存在 · Atoms Demo", robots: { index: false, follow: false } };

  const title = app.title || "未命名应用";
  const description =
    truncateChars(collapseWhitespace(app.version.summary), DESCRIPTION_CHARS, "…") || DEFAULT_DESCRIPTION;
  return {
    metadataBase: new URL(getEnv().APP_URL),
    title,
    description,
    openGraph: { title, description, type: "website", siteName: "Atoms Demo", url: publicPath(app.slug) },
    twitter: { card: "summary", title, description },
  };
}

function FullScreenNotice({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-lg font-medium">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{detail}</p>
      <Link href="/" className="text-sm underline underline-offset-4">
        回到首页
      </Link>
    </main>
  );
}

async function PublishedLoader({ params }: { params: PageProps<"/p/[slug]">["params"] }) {
  // Request-time APIs stay outside the try block.
  const { slug } = await params;
  await connection();

  let app: Awaited<ReturnType<typeof getPublished>>;
  try {
    app = await getPublished(slug);
  } catch {
    console.error("[p.page] failed to load the published app");
    return <FullScreenNotice title="加载失败" detail="暂时无法读取这个应用，请刷新页面重试。" />;
  }
  if (!app) notFound();

  // Only what the browser needs: no project id leaves the server.
  return <PublishedApp slug={app.slug} versionId={app.version.id} files={app.files} />;
}

export default function PublishedPage({ params }: PageProps<"/p/[slug]">) {
  return (
    <Suspense fallback={<div className="h-dvh bg-white" aria-busy="true" />}>
      <PublishedLoader params={params} />
    </Suspense>
  );
}
