import Link from "next/link";

/** A slug that does not exist, or an app its creator took offline (SPEC §9). */
export default function PublishedNotFound() {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-3 p-8 text-center" data-testid="published-not-found">
      <p className="text-5xl font-semibold tracking-tight text-muted-foreground">404</p>
      <h1 className="text-lg font-medium">这个应用不存在，或已经下线</h1>
      <p className="max-w-sm text-sm text-muted-foreground">链接可能输错了，或者创建者已经把它下线。</p>
      <Link href="/" className="text-sm underline underline-offset-4">
        去 Atoms Demo 用一句话生成你自己的应用
      </Link>
    </main>
  );
}
