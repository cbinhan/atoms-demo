import { HomeComposer } from "@/components/home/home-composer";
import { ProjectList } from "@/components/home/project-list";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center gap-10 px-4 py-16">
      <header className="text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Atoms Demo</h1>
        <p className="mt-3 text-muted-foreground">
          一句话描述你的想法，Mike 制定计划，Alex 把它写成可以直接使用的应用。
        </p>
        <p className="mt-1 text-xs text-muted-foreground">无需注册，项目保存在当前浏览器。</p>
      </header>
      <HomeComposer />
      <ProjectList />
    </main>
  );
}
