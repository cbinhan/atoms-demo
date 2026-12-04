# Atoms Demo

ROOT（Atoms 团队）AI Native 全栈岗位的笔试作品，是一个“迷你 Atoms”：

1. 用户用一句话描述想要的应用。
2. Mike（Team Leader）制定计划，交给 Alex（工程师）。
3. Alex 生成纯前端应用，在沙箱 iframe 中实时预览。
4. 用户通过对话继续迭代，生成新版本。
5. 一键发布成公开链接。

只围绕笔试的核心要求做（见 `docs/SPEC.md` §0.1）：

- 智能体驱动生成
- 可视化展示
- 真实交互
- 数据持久化
- 主流程 + 至少一个衍生能力
- 在线免注册可用

视觉是否像 Atoms 不在范围内；不要做 §0.3 列出的功能。

## 文档（按需读取，不要一次全读）

- `docs/SPEC.md`：详细设计，唯一事实来源，按 § 编号引用。
- `docs/prompts/0N-*.md`：每个 Step 的任务说明。我会让你执行其中一个。
- `docs/BUILD_GUIDE.md`：给人看的操作手册。
- `docs/PROGRESS.md`：进度日志，每完成一个 Step 都要更新。

## 技术栈

Next.js（App Router）+ TypeScript strict · Tailwind + shadcn/ui · Zustand · CodeMirror 6 · Vercel AI SDK + OpenRouter · zod · Drizzle + Neon Postgres · acorn · Vitest · pnpm · Vercel

## 常用命令

```bash
pnpm dev           # 本地开发；.env.local 中 MOCK_LLM=1 时不调用真实模型
pnpm build
pnpm typecheck
pnpm lint
pnpm test          # Vitest
pnpm db:generate   # 生成迁移
pnpm db:migrate    # 执行迁移（本地指向 Neon dev 分支）
pnpm vendor        # 把白名单第三方库复制到 public/vendor/
```

这些脚本在对应的 Step 中创建；还没创建的不要当作已经存在。

## 代码地图（详见 SPEC §2.2）

- `src/lib/protocol/`：解析 Alex 的输出流、合并文件变更。纯函数，有单测。
- `src/lib/runtime/`：运行时契约、HTML 拼装、bridge 脚本、静态自检。纯函数，有单测。
- `src/lib/agents/`：orchestrator、Mike、Alex。依赖注入 llm、repo、emit。
- `src/lib/context/builder.ts`：构建模型上下文的唯一入口。
- `src/lib/sse/`：SSE 事件类型（前后端共用）、服务端写入、客户端解析。
- `src/hooks/`、`src/stores/`：客户端的运行状态。

## 硬性约束（任何时候都不能违反）

1. 预览和发布用的 iframe 必须设置 `sandbox`，并且永远不加 `allow-same-origin`、`allow-top-navigation`（§8.4）。
2. 父页面处理 postMessage 时，必须同时校验三项：`event.source === iframe.contentWindow`、`event.origin === "null"`、`data.__atoms === 1`，并用 zod 校验消息内容。
3. LLM 只在服务端调用。API key 不得出现在客户端代码、日志或 SSE 中。
4. 生成的应用只能用 `public/vendor/` 下的白名单库，不能引入外部 CDN。拼装 HTML 时不要注入 `<base>`。
5. 模型上下文只能通过 `src/lib/context/builder.ts` 构建，禁止把完整聊天记录交给模型。
6. 所有 API 入参用 zod 校验；所有写操作都要校验项目归属（匿名 ID）。
7. runs 路由设置 `maxDuration = 300`，内部软超时 280 秒。
8. 运行时契约文本只在 `src/lib/runtime/contract.ts` 定义一份。

## 代码规范

- TypeScript strict，不用 `any`。服务端模块加 `import "server-only"`。
- 纯逻辑放在 `src/lib/` 并写单测。
- 用 Next.js、AI SDK、Drizzle 的 API 前，先确认已安装版本的用法（看 node_modules 里的类型定义或官方文档）。不要凭记忆写。
- 错误要让用户看得到、能恢复（toast 或卡片，配合重试），不要静默吞掉。
- 界面文案用简体中文；代码标识符、注释、commit message 用英文。
- 新增依赖前先说明理由。

## 每个 Step 的工作流程

1. 先读当前 Step 的 prompt 和它引用的 SPEC 章节。只做当前 Step 的范围。
2. 非平凡的改动先给出计划（改哪些文件、关键决策、测试计划），等我确认后再动手。
3. 完成后运行 `pnpm typecheck && pnpm lint && pnpm test`，全部通过才算完成。
4. 需要我手动验证的部分，列出具体操作步骤和预期结果。
5. 更新 `docs/PROGRESS.md`，写清楚：做了什么、和 SPEC 不一致的地方及原因、已知问题。设计有变动时同步修改 SPEC。
6. 用 Conventional Commits 提交。除非我要求，不要 push。
7. 遇到 SPEC 没写到或自相矛盾的地方，先问我。

## 压缩上下文时（Compact instructions）

保留以下信息：当前 Step 和目标、已修改的文件、未通过的测试及报错原文、待办事项、和 SPEC 不一致的地方。
