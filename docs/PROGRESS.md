# 进度日志

> 由 Claude Code 在每个 Step 结束时更新。状态：⬜ 未开始 · 🟡 进行中 · ✅ 完成

## 总览

| Step | 内容 | 状态 | 完成日期 |
|---|---|---|---|
| 0 | 准备（手动） | ⬜ | |
| 1 | 工程骨架与首次上线 | ✅ | 2026-12-04 |
| 2 | 预览运行时 | ⬜ | |
| 3 | 智能体生成主流程 | ⬜ | |
| 4 | 对话迭代、版本管理、运行错误修复 | ⬜ | |
| 5 | 一键发布为公开应用 | ⬜ | |
| 6 | 上线加固 | ⬜ | |
| 7 | 验收、文档与提交 | ⬜ | |

## 线上信息

- 线上地址：https://atoms-demo-alpha.vercel.app （部署在 Vercel，国内访问需代理）
- GitHub：https://github.com/cbinhan/atoms-demo
- 示例作品：

## Step 记录

### Step 1 — 工程骨架与首次上线（2026-12-04）

- 完成：
  - Next.js 16.5（App Router、`src/`、`@/*`、TS strict）+ Tailwind v4 + ESLint 10 + pnpm 12；脚本 `dev/build/start/lint/typecheck/test/db:generate/db:migrate`。
  - Vitest（node 环境，`tests/unit/**` 与 `src/**/*.test.ts`；`server-only` 在测试中被 stub）。示例单测：`env`（默认值、MOCK_LLM 与 key 的约束、空串视为未设置、报错不泄露值）、`identity`（x-forwarded-for 取首段、加盐哈希、UUID v4 校验）。
  - shadcn/ui（Radix + Nova 预设）：button、input、textarea、tabs、popover、dialog、badge、scroll-area、skeleton、sonner、resizable；lucide-react。
  - `src/lib/env.ts`：zod 校验 §2.3，惰性解析并缓存（`getEnv()`），保证 `next build` 不依赖运行时变量；`.env.example` 与 §2.3 一致。
  - Drizzle + neon-http：`src/lib/db/schema.ts`（四张表、索引、唯一约束、级联删除）、`src/lib/db/client.ts`（惰性 `getDb()`）、`drizzle.config.ts`、首份迁移 `drizzle/0000_slimy_karma.sql`。
  - 匿名身份：`src/proxy.ts` 设置 `atoms_aid`（UUID v4、httpOnly、lax、生产 secure、1 年），并把新 id 转发给本次请求；`src/lib/identity.ts` 提供 `getOwnerId()`、`getIpHash(request)`。
  - `GET /api/health`：`await connection()` 后执行 `select 1`，返回 `{ ok, db, time }`，失败 503 且日志脱敏。
  - `next.config.ts` 安全头（§10）；占位首页；`docs/DEPLOY.md`；README。
- 与 SPEC 的差异及原因：
  - Next 16 中 middleware 已更名为 proxy，文件为 `src/proxy.ts`（§2.2 已预留此情况）。
  - 保留 Next 16.5 模板默认的 `cacheComponents` + `partialPrefetching`。因此路由文件**不能**导出 `dynamic`、`runtime`、`revalidate`、`fetchCache`、`dynamicParams`；需要请求时执行的地方用 `await connection()`。`maxDuration` 仍然支持（Step 3 runs 路由要用）。Tailwind 通过模板默认的 `@tailwindcss/turbopack` loader 处理，没有 PostCSS 配置。
  - `typecheck` 脚本为 `next typegen && tsc --noEmit`：`LayoutProps`、`PageProps` 等全局类型由 `next typegen` 生成，否则全新 clone 上 `tsc` 会失败。
  - `projects.current_version_id`、`published_version_id` 不设外键（与 versions 互相引用会形成循环外键，级联删除时冲突），“属于同一项目”由 repo 层保证；`runs.project_id` 也设为级联删除（SPEC 只写“外键”，不级联会挡住删项目）；`messages.run_id`、`runs.version_id` 不设外键，避免约束 Step 3 的写入顺序。已在 SPEC §3 补充说明。
  - Neon 项目的默认分支实际名为 `production`（SPEC 称 main），DEPLOY.md 按实际名称描述。
  - shadcn 4 用 `cn` 包（shadcn 官方，替代 clsx + tailwind-merge），并把 `shadcn` 作为运行时依赖（globals.css 引入 `shadcn/tailwind.css`）。
  - `drizzle.config.ts` 用 Node 内置的 `process.loadEnvFile` 读取 `.env.local`（不覆盖已有环境变量），没有引入 dotenv。
  - 保留了 `AGENTS.md`：`next dev` 每次都会重新生成它，提交进仓库可以保持工作区干净。
- 已知问题 / 待办：
  - 开发模式下，首次访问页面会返回两条相同值的 `Set-Cookie: atoms_aid`（Expires 差 1 秒）；生产构建（`next start`）只有一条，无影响。
  - `eslint-config-next` 依赖的部分插件声明的 peer 是 eslint ≤ 9，但模板自带 eslint 10；pnpm 会报 peer 警告，lint 运行正常。
  - **暂不做：绑定自定义域名、itdog 国内访问检测**（2026-12-04 决定）。原因：评审方会用代理访问，`*.vercel.app` 在代理下可以正常打开。线上直接使用 https://atoms-demo-alpha.vercel.app ，README 注明“国内访问需要代理”。SPEC §0.3、DEPLOY.md（改为附录）、BUILD_GUIDE、prompts 01/07 已同步，后续 Step 不再检查这两项。
  - 待办（Step 3 上线真实模型前）：确认 Vercel 生产环境 `MOCK_LLM=0`，且已填 `OPENROUTER_API_KEY`。
- 手动验证结果（本地，Claude 执行）：
  - `pnpm typecheck && pnpm lint && pnpm test`（9 个用例）全部通过，`pnpm build` 成功（`.env.local` 中没有 `IP_HASH_SALT` 时也能构建）。
  - `next dev` 和 `next start`：`/api/health` 返回 `{"ok":true,"db":"ok"}`（连接 `.env.local` 中的 Neon 数据库）；首次访问下发 `atoms_aid`，生产模式带 `Secure`；带合法 cookie 时不再下发；非法 cookie 会被替换；首次请求中 `getOwnerId()` 已经能读到新 id（临时路由验证，已删除）；三个安全头齐全。
  - `pnpm db:migrate`（dev 分支）：本会话没有权限读取 `.env.local`，由你补好 `.env.local` 后执行完成。
- 线上验证（2026-12-04）：
  - 你完成：Vercel 部署；生产库（Neon `production` 分支）已迁移，messages、projects、runs、versions 四张表都在；配置了生产环境变量 `DATABASE_URL`、`IP_HASH_SALT`、`APP_URL`（已改为实际地址并 Redeploy）、`MOCK_LLM`、`OPENROUTER_API_KEY`；浏览器中能看到 `atoms_aid`。
  - Claude 复核：`GET https://atoms-demo-alpha.vercel.app/api/health` 返回 200，内容为 `{"ok":true,"db":"ok",…}`；首页下发 `atoms_aid`（Secure、HttpOnly、SameSite=lax、1 年），三个安全头齐全。

<!--
### Step N — 标题（YYYY-MM-DD）
- 完成：
- 与 SPEC 的差异及原因：
- 已知问题 / 待办：
- 手动验证结果：
-->
