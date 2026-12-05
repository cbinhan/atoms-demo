import Link from "next/link";

/** Any address that matches no page. */
export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center" data-testid="not-found">
      <p className="text-5xl font-semibold tracking-tight text-muted-foreground">404</p>
      <h1 className="text-lg font-medium">页面不存在</h1>
      <p className="max-w-sm text-sm text-muted-foreground">地址可能输错了，或者这个页面已经不在了。</p>
      <Link href="/" className="text-sm underline underline-offset-4">
        回到首页
      </Link>
    </main>
  );
}
