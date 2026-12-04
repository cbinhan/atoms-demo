# 进度日志

> 由 Claude Code 在每个 Step 结束时更新。状态：⬜ 未开始 · 🟡 进行中 · ✅ 完成

## 总览

| Step | 内容 | 状态 | 完成日期 |
|---|---|---|---|
| 0 | 准备（手动） | ⬜ | |
| 1 | 工程骨架与首次上线 | ✅ | 2026-12-04 |
| 2 | 预览运行时 | ✅ | 2026-12-04 |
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
  - **暂不做：绑定自定义域名、itdog 国内访问检测**（2026-12-04 决定）。原因：评审方会用代理访问，`*.vercel.app` 在代理下可以正常打开。线上直接使用 https://atoms-demo-alpha.vercel.app ，README 注明“国内访问需要代理”。SPEC §0.3、DEPLOY.md（改为附录）、BUILD_GUIDE、prompts 01/07 已同步，后续 Step 不再检查这两项。- 手动验证结果（本地，Claude 执行）：
  - `pnpm typecheck && pnpm lint && pnpm test`（9 个用例）全部通过，`pnpm build` 成功（`.env.local` 中没有 `IP_HASH_SALT` 时也能构建）。
  - `next dev` 和 `next start`：`/api/health` 返回 `{"ok":true,"db":"ok"}`（连接 `.env.local` 中的 Neon 数据库）；首次访问下发 `atoms_aid`，生产模式带 `Secure`；带合法 cookie 时不再下发；非法 cookie 会被替换；首次请求中 `getOwnerId()` 已经能读到新 id（临时路由验证，已删除）；三个安全头齐全。
  - `pnpm db:migrate`（dev 分支）：本会话没有权限读取 `.env.local`，由你补好 `.env.local` 后执行完成。
- 线上验证（2026-12-04）：
  - 你完成：Vercel 部署；生产库（Neon `production` 分支）已迁移，messages、projects、runs、versions 四张表都在；配置了生产环境变量 `DATABASE_URL`、`IP_HASH_SALT`、`APP_URL`（已改为实际地址并 Redeploy）、`MOCK_LLM=0`、`OPENROUTER_API_KEY`（已填）；浏览器中能看到 `atoms_aid`。
  - Claude 复核：`GET https://atoms-demo-alpha.vercel.app/api/health` 返回 200，内容为 `{"ok":true,"db":"ok",…}`；首页下发 `atoms_aid`（Secure、HttpOnly、SameSite=lax、1 年），三个安全头齐全。

### Step 2 — 预览运行时（2026-12-04）

- 完成：
  - 协议层：`src/lib/protocol/file-stream-parser.ts`（增量解析，分块无关）、`apply-changes.ts`（路径规范化、三项限制，超限抛 `ApplyChangesError`）。
  - 第三方库：`scripts/copy-vendor.mjs` + `pnpm vendor`，产物已提交到 `public/vendor/`。版本：`@tailwindcss/browser` 4.3.5（281KB）、`lucide` 1.87.0（509KB）、`chart.js` 4.6.2（208KB）。升级时改 `package.json` 里锁定的版本，再执行 `pnpm vendor`。
  - 运行时：`src/lib/runtime/` 下的 `contract.ts`（契约文本、限制常量、vendor 白名单）、`bridge-messages.ts`（zod schema、`Issue`、`mapLine`、`toIssue`、`issueKey`）、`bridge.ts`（ES5 的 bridge 脚本）、`assemble.ts`、`static-check.ts`（acorn），以及两个内部辅助模块 `html-scan.ts`、`app-data.ts`。
  - 预览：`src/components/preview/preview-frame.tsx`、`src/hooks/use-preview-bridge.ts`。
  - 调试页 `/dev/runtime-lab`（3 个示例；`src/app/dev/layout.tsx` 让整个 `/dev/*` 在生产环境返回 404）。
  - 新增依赖：`acorn`（dependencies，§8.5 指定）；`@tailwindcss/browser`、`lucide`、`chart.js`（devDependencies，只作为复制来源）。
  - `eslint.config.mjs` 忽略 `public/vendor/**`。
- 与 SPEC 的差异及原因（都已同步进 SPEC §2.2、§7、§8.3、§8.4、§8.5）：
  - **你确认过的两处**：带 `defer` / `async` 的本地脚本在拼装时挪到 `</body>` 前（内联脚本无法延迟执行）；`<img src="本地.svg">` 改写成 data URI（srcdoc 里的相对路径加载不到）。
  - bridge 消息多了一个 `doc` 字段（每个文档的随机标识）。应用自己调用 `location.reload()` 后，iframe 会用拼装时写死的旧数据重新渲染；父页面靠 `doc` 变化发现这一点，忽略旧文档的消息并用最新数据重新挂载。已在 Chrome 里实测：重载确实会重新渲染 srcdoc。
  - 拼装时除了 `</script`，还把内联 JS 里的 `<!--` 转义成 `\x3C!--`。否则脚本里同时出现 `<!--` 和 `<script`（HTML 模板字符串）时，真正的 `</script>` 会失效。
  - `window.__ATOMS__` 用 `JSON.parse("…")` 的形式注入，而不是对象字面量：这样可以转义 `<`、`>`、`&`，名为 `__proto__` 的 key 也不会丢。
  - `error` 消息只有发生在本文档内时才带行号；`rejection` 的位置从 stack 里取。用户 HTML 里的 `<base>` 会被注释掉。
  - iframe 的 key 是 `scope + versionId + refreshNonce + 自重载次数`，拼装在挂载时执行一次。只按 `versionId` 缓存的话，刷新后拿到的是旧的应用数据。
  - 解析器：输入先统一换行；标签外文字每段输出一个 `text` 事件（不逐字流式）；`.md` 文件不去围栏；说明文字里提到的 `<summary>` 不会吞掉后面的文件。
  - `applyChanges`：路径每段只允许字母、数字、`.`、`_`、`-`；内容统一成 `\n` 换行。
  - 静态自检额外检查 `<base>`、动态 `import()`、CSS 的 `@import` 和外部 `url()`，并对没被引用的 `.js` / `.css` 给 warning。
  - 1MB 上限按“key 与 value 的字符数之和”计算，shim 和父页面各校验一次。
  - 调试页的示例选择记在 URL 的 hash 里（`#todo` / `#chart` / `#error`）。
- 已知问题 / 待办：
  - 外部图片、iframe、CSS `url()` 只由静态自检报错，运行时不强制拦截。要强制需要给拼装结果加 CSP，可在 Step 6 评估。
  - vendor 库内部抛出的错误，浏览器只给 “Script error.”，没有位置信息。
  - 同一个 scope 在两个标签页同时打开时，后写入的一方覆盖先写入的。
  - JS 源码里的 U+2028 / U+2029 会被浏览器算作换行，这种文件的行号映射会偏。
  - 生产环境的 `/dev/*` 返回 404，但调试页的 JS 仍会被打包（不可访问，也不含敏感信息）。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（10 个测试文件，269 个用例；解析器含逐位置切分、逐字符切分和固定种子随机切分三种模糊测试）。
  - `pnpm build` 成功。`pnpm start` 下 `/dev/runtime-lab`、`/dev`、`/dev/anything/else` 都返回 404；`/vendor/{tailwind,lucide,chart}.js` 返回 200，`Content-Type: application/javascript`。
  - Claude 用本机 Chrome（headless，通过 DevTools 协议驱动）对 `pnpm dev` 实测：
    - Todo：Tailwind 样式和 lucide 图标生效；iframe 的 origin 是 `null`，sandbox 为 `allow-scripts allow-forms allow-modals allow-popups`；添加一条待办后整页刷新，3 条数据都在，打开次数变成 2。
    - Todo 的“重置并刷新”（应用内 `localStorage.clear()` + `location.reload()`）：预览回到初始的 2 条示例数据，已持久化的数据同步更新。
    - 图表：Chart.js 4.6.2 正常绘制，没有运行问题。
    - 故意出错：显示 2 条问题，第一条是 `js/app.js:14`（`undefinedFn()` 所在行），第二条 rejection 定位到 `js/app.js:11`。
  - 你已在浏览器里复核（2026-12-04，`http://localhost:3000/dev/runtime-lab`）：`#todo`、`#chart`、`#error` 三项都正常。
  - 复核后的调整：图表示例里折线原先被柱子挡住，给数据集加了 `order`，让折线画在柱子上层（只改示例，不涉及运行时）。
- 线上验证（2026-12-04，push 后 Vercel 自动部署，Claude 复核）：
  - `https://atoms-demo-alpha.vercel.app/vendor/{tailwind,lucide,chart}.js` 都返回 200，`Content-Type: application/javascript`。
  - `/dev/runtime-lab` 和 `/dev` 返回 404。
  - 首页 200；`/api/health` 返回 `{"ok":true,"db":"ok",…}`。

<!--
### Step N — 标题（YYYY-MM-DD）
- 完成：
- 与 SPEC 的差异及原因：
- 已知问题 / 待办：
- 手动验证结果：
-->
