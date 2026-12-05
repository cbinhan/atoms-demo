# 进度日志

> 由 Claude Code 在每个 Step 结束时更新。状态：⬜ 未开始 · 🟡 进行中 · ✅ 完成

## 总览

| Step | 内容 | 状态 | 完成日期 |
|---|---|---|---|
| 0 | 准备（手动） | ✅ | 2026-12-04 |
| 1 | 工程骨架与首次上线 | ✅ | 2026-12-04 |
| 2 | 预览运行时 | ✅ | 2026-12-04 |
| 3 | 智能体生成主流程 | ✅ | 2026-12-04 |
| 4 | 对话迭代、版本管理、运行错误修复 | ✅ | 2026-12-04 |
| 5 | 一键发布为公开应用 + 导出代码 ZIP | ✅ | 2026-12-04 |
| 6 | 上线加固 | ✅ | 2026-12-04 |
| 7 | 验收、文档与提交 | ✅ | 2026-12-05 |

## 线上信息

- 线上地址：https://atoms-demo-alpha.vercel.app （部署在 Vercel，国内访问可能需要代理）
- GitHub：https://github.com/cbinhan/atoms-demo
- 示例作品（线上用真实模型生成并发布）：
  - 番茄钟（工具）：https://atoms-demo-alpha.vercel.app/p/app-0xnkfa
  - 记忆翻牌（游戏）：https://atoms-demo-alpha.vercel.app/p/app-ce0m98
  - 个人支出看板（数据看板）：https://atoms-demo-alpha.vercel.app/p/app-stlu6a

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
- 手动验证结果（本地，Claude 执行）：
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

### Step 3 — 智能体生成主流程（2026-12-04）

- 完成：
  - **LLM 层** `src/lib/llm/`：`types.ts`（真实与 mock 共用的 `Llm` 接口）、`provider.ts`（OpenRouter + AI SDK 7，`maxRetries: 1`，错误统一包成 `LlmError`，日志里的 key 会被打码）、`models.ts`、`structured.ts`（原生结构化输出，失败后退化为“只输出 JSON → zod 校验 → 带错误重试一次”）、`mock.ts` + `mock-app.ts`（固定的记账本应用，三个关键字）。
  - **SSE** `src/lib/sse/`：事件与 DTO 类型、带 15 秒心跳的服务端流、增量解析的客户端。
  - **数据层**：`repo.ts`（`Repo` 接口 + Drizzle 实现）；jsonb 列补上类型；迁移 `0001`（部分唯一索引，保证一个项目只有一个 running 的 run）。
  - **Agent**：`schemas.ts`、`plan.ts`（mergePlan）、`prompts/`、`mike.ts`、`alex.ts`、`turn.ts`、`orchestrator.ts`（`executeRun`），`context/builder.ts`。
  - **API**：`POST/GET /api/projects`、`GET /api/projects/:id`、`POST /api/projects/:id/runs`；`vercel.json` 给 runs 路由开启请求取消。
  - **前端**：首页（输入框、5 个示例、我的项目）；工作区（可调宽度的两栏、计划卡片、Alex 的步骤与耗时/tokens、版本卡片、错误卡片与重试、停止、预览与代码 Tab、只读 CodeMirror 跟随正在写的文件）；`stores/workspace-store.ts`、`hooks/use-run.ts`。
  - 新增依赖（都是 SPEC §2.1 指定的）：`ai`、`@openrouter/ai-sdk-provider`、`zustand`、`@uiw/react-codemirror` 和四个 `@codemirror/lang-*`、`react-markdown`。
- 本步范围内的临时处理（Step 4 接上）：
  - 项目已有版本时，Mike 判定为 edit 的消息只显示他的回复和一句“修改已有应用的能力将在下一步开放”，不调用 Alex。
  - `trigger='fix'` 的 run 会以 `validation_error` 失败。
  - 版本卡片只显示版本号和摘要，没有“查看 / 恢复”。
- 与 SPEC 的差异及原因（都已同步进 SPEC §1.1、§2.2、§3、§5.2–§5.4、§6.1–§6.3、§11）：
  - **你确认过的**：`runs` 表加部分唯一索引；创建 run 前先清理同项目超过 6 分钟的僵尸；唯一约束冲突返回 409 `busy`。
  - **AI SDK 是 v7**，写法和旧版不同：`instructions`（原 `system`）、`result.stream`（原 `fullStream`）、结构化输出用 `generateText` + `Output.object`。`@openrouter/ai-sdk-provider@3` 与它兼容，没有用到 `@ai-sdk/openai-compatible`。
  - `ai` 锁在 `7.0.188` 而不是当天最新的 `7.1.0`：后者发布不到一天，过不了 pnpm 的 minimumReleaseAge 检查。pnpm 当时自动往 `pnpm-workspace.yaml` 里加了三条豁免，我撤掉了，改用旧一点的版本。以后升级时注意不要让它再加豁免。
  - runs 路由没有导出 `runtime = 'nodejs'`（Next 16.5 开启 cacheComponents 后不允许，Node.js 是默认值）。
  - 修复后仍超出文件数量或大小限制时 run 失败，而不是照常创建版本；Alex 一个文件都没写时直接失败，不进修复轮；修复轮出错或超时则保留第一轮结果；剩余时间不足 90 秒时跳过修复轮。
  - 失败、取消、产出版本时各落库一条系统消息（错误卡片带原请求，刷新后还能重试；“已停止”；版本卡片）。
  - `GET /api/projects/:id` 多返回 `activeRun`。停止、断线或刷新后，客户端先等服务端把 run 收尾，再用服务端数据替换本地状态，这样马上重发不会撞上 409。
  - `mergePlan` 的第三个参数是合并后的文件路径列表；需求超过 40 条时保留最新的。
  - Alex 的本轮任务同时带 Mike 的 brief 和用户原话；mock 的关键字只看本轮用户消息。
  - 消息的 `created_at` 和 id 都由应用侧生成。
  - 首页点示例是把它填进输入框，而不是直接创建项目（避免误点就消耗一次生成）。
  - 工作区页面调用了 `await connection()`：页面内容因人而异，必须按实际请求渲染，不能被预取缓存。
- 顺带修掉的两个问题（都是在浏览器里实测发现的）：
  - **预览数据过期**（Step 2 的 `use-preview-bridge.ts`）：Next 会把离开的页面留在后台，再回来时浏览器会用拼装时的旧数据重新加载 iframe，而那时没有人在监听。结果是回到工作区后应用显示旧数据，下一次写入还会被丢弃。现在页面重新显示时会用最新数据重建 iframe。
  - **向右拖动分隔条没反应**：预览 iframe 是独立文档，鼠标移到它上面后主页面收不到移动事件。现在分隔条被悬停或拖动时，iframe 不响应鼠标。
- 取消落库的加固（2026-12-04，你提出：开启 `supportsCancellation` 后函数可能在客户端断开时被立即终止）：
  - 原来的实现已经把整个 run 交给了 `after()`，但有两处不够稳：用的是回调写法 `after(() => promise)`，回调要等响应关闭后才执行；cancelled 是在编排逻辑的 catch 里写的，要等 LLM 调用因 abort 退出之后才落库。
  - 现在：路由用 `after(promise)`，promise 在调用时立刻登记到平台的 `waitUntil`；中止信号触发的那一刻就写入 cancelled、结束时间、已知的 tokens 和“已停止”消息，不等模型调用退出，之后收尾时不重复写。
  - 用的是 Next.js 的 `after`，没有新增 `@vercel/functions`：`after` 在 Vercel 上底层就是 `waitUntil`，本地 `next start` 也同样生效，不用多一个依赖。
  - 顺带理清了两点：tokens 改为从各个 agent 回合实时汇总，取消时能记下已经返回的模型调用的用量；“开始提交结果”成为一个明确的界线，之前的停止一定取消，之后的停止不再生效（提问的回答也适用）。
  - 客户端停止后第一次检查服务端状态的间隔从 400ms 改为 200ms。
  - 测试：编排层用一个“不理会 abort、由测试手动放行”的模型调用，验证 abort 之后模型调用还没返回时 run 已经是 cancelled、马上能再发起 run、之后不会重复写“已停止”；路由层把 `after` 换成记录器，模拟客户端断开后**只等待交给 `after` 的那个 promise**，验证 cancelled 和“已停止”都已落库、下一条消息得到 200。两处改动各做了一次反向验证（改回旧写法，对应用例会失败）。
  - 实测（生产构建 + mock，真实 HTTP）：停止后不做任何等待立刻再发，5 次都是第一次就被接受，没有出现 409。
  - **顺带发现并修掉一个会让线上“停止”偶尔失效的问题**。新加的路由测试偶发失败（约 20 次全量测试出现 1 次）：客户端断开后 run 没有被取消，照常跑完并产出了版本。原因和垃圾回收有关：路由原来用 `AbortSignal.any([request.signal, …])`，返回响应后没有任何地方再引用 `request`；而 `Request` 对象一旦被回收，它的 `signal` 就不再跟随原始信号，断开传不到 run。用 `node --expose-gc` 单独验证过：只留 `request.signal`、回收 `Request` 后再 abort，信号不会触发。之前手动测试每次都成功，只是因为那几秒里还没发生回收；线上一次生成要一分钟左右，被回收的机会大得多。
    - 修法：新增 `src/lib/run-signal.ts`，自己持有 `AbortController`，用普通定时器做 280 秒软超时，显式监听 `request.signal`，并在 run 结束前一直持有 `request`。
    - 测试：`vitest.config.mts` 加了 `--expose-gc`；新增用例在强制 GC 之后再断开，旧实现下 3 次都失败，新实现下通过；全量测试连跑 20 次没有再失败。
- 已知问题 / 待办：
  - 线上的取消依赖 `vercel.json` 里 `functions` 的键 `src/app/api/projects/*/runs/route.ts`。Vercel 文档没有说明 App Router 加 `src/` 目录、带 `[id]` 的路径该怎么写；这个写法已在线上验证有效（见下方“线上验证”）。以后移动这个路由文件时要同步改这个键，否则取消会失效而且不报错。
  - 被中途停止的 Alex 调用不计 tokens：流没有走到结束，拿不到用量（OpenRouter 仍会按已输出的部分计费）。Step 6 做预算时要考虑。
  - 用户停止时如果恰好已经开始提交版本，这个版本会保留（提交不可中断）。客户端等服务端收尾后会显示它。
  - 开发模式下 Alex 的 mock 输出约 12 秒，是为了方便手动点停止。
  - `error.tsx` / `not-found.tsx`、限流、小屏布局按计划留给 Step 6；工作区加载失败时目前显示一段文字和刷新提示。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（24 个测试文件，484 个用例），`pnpm build` 成功。
  - mock 模式，Claude 用本机 headless Chrome 实测（`MOCK_LLM=1`，dev 库）：
    - 首页输入需求 → 进入工作区 → 出现计划卡片 → 代码 Tab 里 4 个文件逐个出现并自动跟随 → v1 → 预览里的记账本添加一笔账目成功；
    - 刷新后消息、v1、应用里新加的账目都在，没有重新触发生成；首页“我的项目”列出该项目；
    - 生成途中点停止：先显示“正在停止…”，随后显示“已停止”，没有版本，刷新后仍是如此；再次发送可以正常生成；
    - `[mock:syntax-error]`：步骤里出现“自检发现 1 个问题 → 修复 → 再次自检通过”，最终应用可用；
    - `[mock:question]`（已有版本后）：只有 Mike 的回答，版本号不变；
    - 同时发起两个 run：一个 200，一个 409 `busy`；另一个浏览器访问项目地址：显示“这个项目不存在，或仅创建者可见”，接口返回 404；
    - 生成途中回到首页再回来：生成继续进行并正常结束；左右拖动分隔条都能调整宽度；浏览器控制台没有报错。
  - 真实模型，Claude 实测（`MOCK_LLM=0`，只用命令行覆盖变量，没有读取或修改 `.env.local`；共 3 次调用）：
    - “做一个番茄钟，可以设置专注时长，并统计今天完成的番茄数”：Mike（`anthropic/claude-haiku-5.5`）5.2 秒给出计划，原生结构化输出可用；Alex（`anthropic/claude-sonnet-5.5`）49.9 秒写出 3 个文件，自检通过，全程约 58 秒；内容是逐步到达的。tokens：Mike 1,475 入 / 580 出，Alex 1,751 入 / 8,986 出。
    - 生成的番茄钟实测可用：选预设时长、设为 1 分钟并开始、倒计时走完后“今日完成番茄数”变为 1 并有完成提示，刷新页面后计数仍是 1。
    - 追问“番茄数的数据存在哪里？”：Mike 3.6 秒直接回答，没有新版本。
    - 新项目生成途中点停止：显示“已停止”，没有版本，服务端日志里该 run 为 `cancelled`。
- 线上验证（2026-12-04）：
  - 你完成：对生产库（Neon `production` 分支）执行迁移 0001。
  - Claude 完成：push `b1f4f2d..fb7681c`（13 个提交），Vercel 自动部署成功，`vercel.json` 没有让构建失败。
  - Claude 复核（都不调用模型，也不往生产库写数据）：
    - 首页 200，是新首页（输入框、示例、我的项目）；`/api/health` 返回 `{"ok":true,"db":"ok",…}`；`atoms_aid`（Secure、HttpOnly、SameSite=lax）和三个安全头都在；`/dev/runtime-lab` 返回 404。
    - 新浏览器 `GET /api/projects` 返回空列表；不存在的项目，读取和发起 run 都返回 404；非法入参返回 400；工作区页面显示“这个项目不存在，或仅创建者可见”。
  - 你在浏览器里用真实模型验证，两项都通过：
    - A. 线上生成一次：应用可用，刷新后都在。
    - B. 线上生成途中点停止，马上再发一条消息：没有遇到 409；等十几秒后刷新，被停止的那次没有出现版本。
  - B 通过说明两件事：`supportsCancellation` 在线上生效（否则被停止的 run 会跑完并产出版本）；迁移 0001 的唯一索引没有妨碍正常发起 run。

### Step 4 — 对话迭代、版本管理、运行错误修复（2026-12-04）

- 完成：
  - **edit**：Mike 判定为 edit 后交给 Alex。合并后的计划（新需求接着编号）只在内存里交给 Alex，和版本一起落库；Alex 在当前版本的文件上修改，只输出改动的文件，`applyChanges` 合并，版本 `source='edit'`。Alex 的任务里列出 Mike 的 `targetFiles`（只列存在的），并强调没改的文件不要输出。edit 的 brief 为空时用用户原话。
  - **question**：只显示 Mike 的回答，不产出版本（Step 3 已有，保留）。
  - **fix**：`trigger='fix'` 跳过 Mike，Alex 第一轮就是修复（上下文按 §5.4 的“修复”列，问题标题注明“预览运行时报出的错误”），之后照常自检、可再修一轮，版本 `source='fix'`；项目没有版本时以 `validation_error` 失败。
  - **版本 API**：`GET /versions`、`GET /versions/:vid`、`POST /versions/:vid/restore`（都校验 uuid 与归属，否则 404）。恢复逻辑在 `src/lib/versions.ts` 的 `restoreVersion`。
  - **前端**：版本卡片（版本号、摘要、来源、“当前版本”、查看 / 恢复）；版本 Tab（倒序列表、标出当前与正在查看）；只读查看（预览和代码都切到所选版本，右栏顶部横幅“正在查看 vN · 回到最新 · 恢复此版本”）；顶栏版本号随新版本和恢复实时更新。
  - **运行错误修复**：预览下方的问题条（数量、可展开的 `文件:行号 + message`、“让 Alex 修复”）；Alex 消息里的“自检后仍有问题”在该版本是当前版本时也有同样的按钮。判定窗口在 `src/lib/runtime/runtime-issues.ts`（纯函数）。
  - **预览工具栏**：“刷新”重新挂载 iframe；“清空应用数据”弹窗确认后清除 `atoms:appdata:<projectId>` 并刷新。
  - **失败体验**：`run.failed` 的错误卡片 + 重试、SSE 中途断开的提示 + 重试在 Step 3 已有，fix 请求的重试会重发同一组 issues（有用例）。
  - 新文件：`src/lib/versions.ts`、`src/lib/agents/fix-request.ts`、`src/lib/runtime/runtime-issues.ts`、`src/hooks/use-versions.ts`、`src/components/workspace/{versions-panel,version-buttons,viewing-banner,issue-bar,fix-button}.tsx`、三个版本路由。没有新增依赖。
- 与 SPEC 的差异及原因（都已同步进 SPEC §2.2、§3、§5.3、§5.4、§6.1、§6.3、§8.6、§9、§11）：
  - **你确认过的**：fix run 也落库一条用户消息，内容由 `fixRequestText` 根据 issues 生成（“请修复以下 N 个问题：- js/app.js:3 …”）。聊天里看得到这次修复是怎么发起的，刷新后还在，也会进入后续轮次的“最近 3 轮”。
  - `GET /api/projects/:id` 多返回 `versions`（不含文件），版本 Tab 不需要单独加载和处理加载失败；`GET /versions` 仍按 §6.1 提供。
  - 恢复不是 run：有 running 的 run 时返回 409 `busy`（否则 run 提交时会覆盖恢复结果），版本号唯一约束冲突（连点）也回 409。恢复复制 `files` 和 `issues`，同步 plan 的文件列表，版本卡片消息的 `run_id` 为空；用 `commitVersion`（`runId`、`totals` 改为可空）在一个 batch 里写入。客户端在生成中或恢复请求未返回时不允许恢复、发送和重试。
  - 只读查看旧版本时问题条照常显示，但不给修复按钮（修复只作用于当前版本）；发送消息或修复时自动回到最新；查看当前版本 = 回到最新。
  - 运行错误按文档（版本 + 刷新次数）归属，同一文档按 `message + file + line` 去重、最多 20 条；发起修复时最多带 10 条并去掉 `stack`。
  - 顺带补上 §8.4 的“写入失败要报出来”：工作区的预览订阅应用数据的保存错误，失败时弹 toast（之前只有调试页显示）。
- 已知问题 / 待办：
  - 只看加载阶段（`ready` 后 4 秒内）的错误是 §8.6 的规定；用户点按钮后才出现的错误不会进问题条。
  - mock 模式下 edit 也会重新输出全部 4 个文件、摘要仍是第一版的摘要（mock 的 Alex 不区分新建和修改），真实模型只输出改动的文件（见下方实测）。
  - 版本文件的客户端缓存只在当前页面内有效，刷新后重新拉取。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（28 个测试文件，530 个用例），`pnpm build` 成功。
  - 新增 / 改动的测试：orchestrator 的 edit（只经过 Mike → Alex 一次写入、只写改动的文件、其余文件原样保留、需求接着编号、失败时计划和当前版本不变、最近对话也给 Alex）、fix（不调用 Mike、`purpose='repair'`、上下文只有出错文件和入口文件、`source='fix'`、mock 的 `[mock:runtime-error]` 被修好、重试带同一组 issues、没有版本时失败）；`restoreVersion`（新版本、文件相同、成为当前、卡片消息、run 进行中 busy、编号冲突 busy、别的项目的版本 not_found）；三个版本路由；上下文构建器在超出预算时按 targetFiles → index.html → 其引用的文件选取；store 的查看 / 回到最新 / 恢复 / 版本列表；运行错误的 4 秒窗口。
  - mock 模式，Claude 用本机 headless Chrome 实测（`MOCK_LLM=1`，dev 库），全部通过：
    - 生成 v1，在应用里加一笔账（4 → 5 条）；“把主色换成绿色”得到 v2（来源“修改”）；`[mock:question] 数据存在哪里？` 只有 Mike 的回答，版本号仍是 v2；
    - 刷新浏览器后仍是 v2，应用里还是 5 条；
    - 版本 Tab 查看 v1：横幅出现，预览里的文档就是 v1（`__ATOMS__.versionId` 一致），代码 Tab 也是 v1 的文件，应用数据仍是 5 条；
    - “恢复此版本”得到 v3：来源 restore、摘要“恢复自 v1”、文件与 v1 完全一致，横幅消失、顶栏变成 v3；
    - `[mock:runtime-error] 加一个统计` 得到 v4，问题条显示“预览运行时出现 1 个问题”，展开后是 `js/app.js:3 Uncaught TypeError: … (reading 'track')`；点“让 Alex 修复”后聊天里出现“请修复以下 1 个问题：…”，得到 v5（来源 fix，文件与 v1 一致），问题条消失；
    - “刷新”后数据仍是 5 条；“清空应用数据”确认后回到 4 条示例数据，刷新浏览器后仍是 4 条；
    - 主页面控制台没有报错（iframe 里只有故意制造的那条运行错误）。
  - 真实模型，Claude 实测（`MOCK_LLM=0`，只用命令行覆盖变量，没有读取或修改 `.env.local`；4 次 Mike + 3 次 Alex 调用，headless Chrome 驱动），全部通过：
    - 生成 v1（“做一个记账本，可以记录每一笔收入和支出，并显示合计”）：约 50 秒，3 个文件，自检通过，主色是靛蓝。
    - “把主色换成绿色” → v2（来源“修改”）：Mike 2.6 秒，Alex 20.7 秒、**只写了 `index.html` 和 `styles.css`**，`app.js` 原样保留；预览里按钮、图标都变成绿色。
    - “增加按月份筛选” → v3：Alex 48 秒，改了 3 个文件；预览顶部出现月份选择、“本月”“全部记录”，合计随月份变化，绿色主色保持不变。
    - “数据存在哪里？” → Mike 1.6 秒直接回答（localStorage、只在当前浏览器），没有新版本，顶栏仍是 v3。
    - 计划的需求从 R7 接着编到 R11（R8 主色、R9–R11 月份筛选）。
    - 查看 v1：预览是靛蓝、没有月份筛选的 v1，代码 Tab 的内容与 v1 的文件一致；“恢复此版本”得到 v4，来源 restore、摘要“恢复自 v1”，文件与 v1 完全一致。
    - 主页面和预览的控制台都没有报错。
    - tokens：Mike 每次约 1.5k–2.3k 入 / 0.2k–0.5k 出；Alex 新建 1.7k 入 / 8.4k 出，修改 9.2k–9.5k 入（带上了现有文件全文）/ 4.1k–9.9k 出。
- 线上验证（2026-12-04）：
  - 本步没有改表结构，不需要迁移；Vercel 配置不变。
  - Claude 完成：push `2e2a89d..094163c`（4 个提交），Vercel 自动部署成功。
  - Claude 复核（都不调用模型，也不往生产库写数据）：
    - 首页 200；`/api/health` 返回 `{"ok":true,"db":"ok",…}`；`atoms_aid`（Secure、HttpOnly、SameSite=lax）和三个安全头都在；`/dev/runtime-lab` 返回 404。
    - 新浏览器 `GET /api/projects` 返回空列表；不存在的项目，版本列表、单个版本、恢复、fix run 都返回 404（恢复的响应体是“这个项目不存在，或仅创建者可见。”）；`issues` 为空的 fix 请求返回 400；工作区页面显示“这个项目不存在，或仅创建者可见”。
  - 你在浏览器里用真实模型验证，通过：生成 → 修改 → 提问不出新版本 → 查看 / 恢复旧版本 → 清空应用数据（问题条修复是可选项）。

### Step 5 — 一键发布为公开应用 + 导出代码 ZIP（2026-12-04）

- 完成：
  - **发布（API）**：
    - `POST /api/projects/:id/publish` 发布或更新发布，`DELETE` 下线。
    - 只有所有者能操作，其他人一律 404；没有版本时返回 400 `validation_error`；下线可以重复调用。
    - 逻辑在 `src/lib/publish.ts`（依赖注入 repo）。repo 新增 `publishProject`、`unpublishProject`、`getPublishedApp` 三个方法。
    - 发布是一条原子 UPDATE：`slug = coalesce(slug, 新 slug)`，`published_version_id = current_version_id`，条件是当前版本不为空。
  - **slug**（`src/lib/slug.ts`）：
    - 格式是 `<ascii 化标题或 app>-<6 位 0-9a-z>`。
    - 随机后缀用 `crypto.getRandomValues` 加拒绝采样生成，没有引入 nanoid。
    - 撞上唯一约束时换一个重试，最多 5 次。
  - **“当前版本是否比已发布版本新”**：`src/lib/publish-state.ts`，纯函数。
  - **工作区顶栏**：
    - “发布”一键发布，成功后弹层打开。
    - 已发布时按钮显示“已发布”，有新版本时带一个橙点。弹层里有：
      - 公开链接（复制、新标签页打开）；
      - 有新版本时显示提示，“更新发布”可用；
      - “下线”需要在弹层内二次确认。
  - **`/p/[slug]`**：
    - 全屏运行已发布的版本，应用数据的 scope 是 `pub:<slug>`。右下角“由 Atoms Demo 生成”链接回首页。
    - `generateMetadata` 生成 OG 标签：标题取项目标题，简介取版本摘要。
    - 不存在或已下线时显示友好的 404 页面（`not-found.tsx`，带 noindex）。
    - 传给浏览器的只有 slug、版本 id 和文件，不暴露项目 id。
  - **首页“我的项目”**：已发布的项目在行旁多一个“公开链接”按钮，新标签页打开。
  - **导出代码 ZIP**（你在本步新增的需求）：
    - 入口：顶栏“导出代码”导出当前版本；版本 Tab 每行有“导出”。
    - 在浏览器里用 JSZip 打包，不新增 API：
      - 当前版本的文件已在客户端，其他版本用现有的 `GET /versions/:vid` 读取（与“查看”共用缓存，`VersionController.loadFiles`）。
      - 白名单库同源 fetch `/vendor/*.js`。
    - zip 的内容：
      - 版本的原始文件（不含 bridge、shim、`__ATOMS__`）；
      - 用到的库，放在 `vendor/`；
      - `README.md`：项目名、版本号与摘要、需求清单、打开方式、文件清单。
      - 所有文件放在与文件名同名的顶层目录里，文件名为 `<slug 或 ascii 化标题>-v<N>.zip`。
    - 路径改写（`src/lib/export/vendor-paths.ts`，纯函数）：
      - 用 `scanHtml` 定位 `src` / `href` 属性。白名单库的引用改成相对当前 HTML 文件的路径，并去掉 `?v=` 之类的后缀。
      - 根路径形式的应用自身文件引用（`/js/app.js`）也改成相对路径。
      - 脚本、样式、注释、正文里的文字不动。
    - 内容清单：`src/lib/export/bundle.ts`（纯函数）；打包和下载：`src/lib/export/zip.ts`。
  - 新增依赖：`jszip` 3.10.2（你指定的），只在第一次导出时动态 import。
- 与 SPEC 的差异及原因（都已同步进 SPEC §0.1、§1.2、§2.1、§2.2、§6.1、§9、§11）：
  - **你确认过的**：
    - 导出放在本步，作为第二个衍生能力；
    - zip 内保留顶层目录；
    - 应用里与平台库同路径的文件用平台库覆盖。
  - **404 的状态码是 200**（你要求尽量返回真正的 404）。我用生产构建实测了三种写法：
    - 查询放在 Suspense 之外：构建失败。
    - 加 `instant = false`：能构建，但仍然返回 200。
    - `"use cache"` 加 `generateStaticParams`：第一次访问 200，缓存后才是 404；而且发布和下线都要失效缓存。

    结论是开启 cacheComponents 后，在页面里做不到。页面带 `<meta name="robots" content="noindex">`，已确认。原因和实测写进了 SPEC §9。不存在的路由（如 `/nope`）仍是 404。
  - 导出时，根路径形式的应用自身文件引用也改成相对路径：SPEC 原来只写了 vendor。不改的话，`/js/app.js` 在 file:// 下会指向磁盘根目录，“双击 index.html 就能用”就不成立。
  - 下线时 `published_at` 也一起清空；它的含义是“最近一次发布的时间”。
  - SPEC 补充（你确认）：下线不清除访客的应用数据。数据在访客自己浏览器的 `atoms:appdata:pub:<slug>` 里，服务器碰不到；重新发布沿用原 slug，同一浏览器会看到原来的数据。
  - 运行中的 run 不拦截发布：发布的总是此刻的当前版本。恢复版本进行中时不能发布。
- 已知问题 / 待办：
  - `/p/<slug>` 不存在或已下线时，HTTP 状态码是 200（原因见上），页面带 noindex。
  - **开发模式**下，用链接预览机器人的 UA（如 `facebookexternalhit`）请求 `/p/<slug>` 时，终端会打印一条 Next.js 的 `InvariantError: Route "/p/[slug]" did not produce a static shell … This is a bug in Next.js`。响应本身正常：200，`<head>` 里有 OG 标签。生产构建（`next start`）用同样的请求不会出现。普通浏览器和 curl 都不会触发。
  - 公开页不收集运行错误，也没有问题条；应用数据保存失败时会弹提示。
  - plan 不按版本保存，所以导出旧版本时，README 里的需求清单是项目当前的，README 会注明这一点。
  - 弹出的 toast 位于顶部中间，会短暂盖住右侧 Tab 栏（Step 3 起就是这样）；几秒后自动消失。
  - 本地的 `APP_URL` 是 `http://localhost:3000`，所以在其他端口运行时 `og:url` 指向 3000；线上是实际域名。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（35 个测试文件，602 个用例），`pnpm build` 成功：`/p/[slug]` 和 `/project/[id]` 一样是 Partial Prerender。
  - 新增测试：
    - slug：ascii 化、拒绝采样、合法性。
    - “当前版本是否更新”：6 种情况。
    - 发布逻辑：首次发布、更新沿用 slug、没有版本、冲突重试、5 次后放弃、下线后重新发布沿用 slug、公开页读的是已发布版本。
    - 发布路由：他人、没有 cookie、id 不合法时 404 且数据不变；没有版本 400；数据库出错 500；下线幂等。
    - 路径改写：三种写法、后缀、引号、子目录、白名单外、注释和脚本里的文字、`/js/app.js`。
    - zip 内容清单：命名、原样保留、只带用到的库、不含运行时、README 内容与改名、库路径覆盖。
    - JSZip 打包后读回：条目清单完全一致、库按字节一致、只请求用到的库、库加载失败时整体失败。
    - store 的 `publishChanged`。
  - 中间提交 `d3d73a9`（只有发布）单独检出后，typecheck 和 572 个用例也通过。
  - mock 模式（`MOCK_LLM=1`，dev 库），Claude 用两个独立的 headless Chrome 配置（所有者 / 访客，相当于两个浏览器）实测，32 项全部通过：
    - 生成 v1 → 点“发布”：弹层出现 `/p/app-xxxxxx`，提示“已发布”。
    - 访客打开公开链接：
      - 应用可用，`__ATOMS__.projectId` 是 `pub:<slug>`，页面 HTML 里没有项目 id；
      - 访客加一笔账（4 → 5），刷新后仍是 5；
      - 所有者工作区里仍是 4 条，两边数据互相独立。
    - 访客打开工作区 URL：显示“这个项目不存在，或仅创建者可见”；但仍能打开公开链接。
    - 首页：该项目显示“已发布”和“公开链接”（新标签页）。
    - 改出 v2：按钮出现橙点，弹层提示“当前版本 v2 比已发布的 v1 新…”。点“更新发布”后，访客刷新，`__ATOMS__.versionId` 变成 v2，访客数据仍是 5 条。
    - 下线：先出现确认，再点“确认下线”；访客刷新后看到 404 页面，HTML 带 noindex。
    - 重新发布：链接不变。
    - OG：用 `facebookexternalhit` 请求时，`<head>` 里有 `og:title`（记账本）、`og:description`（版本摘要）、`og:type`、`og:site_name`。
    - 不存在的 slug 和不合法的 slug 都显示 404 页面。
    - API：
      - 他人 POST / DELETE 返回 404；
      - 没有版本时 POST 返回 400 和“还没有可以发布的版本，生成出第一个版本后再发布。”
    - 导出：
      - 顶栏导出得到 `app-xxxxxx-v2.zip`，版本 Tab 里 v1 的“导出”得到 `-v1.zip`。
      - zip 内容：`index.html`、`styles.css`、`js/app.js`、`js/store.js`、`README.md`、`vendor/tailwind.js`、`vendor/lucide.js`。库与 `public/vendor/` 按字节一致；`index.html` 引用 `vendor/tailwind.js`、`vendor/lucide.js`；全文没有 `__ATOMS__`；v1 的 README 带“需求清单来自当前计划（当前版本 v2）”的说明。
    - 主页面和公开页的控制台都没有报错和异常。
  - **解压后从 file:// 打开**：
    - **Chrome**：v1、v2 各 8 项全部通过（新的 Chrome 配置）：
      - Tailwind 样式生效（按钮背景是 `oklch(0.596 0.145 163.225)`，卡片圆角 12px）；
      - lucide 渲染出 10 个 `svg.lucide`，没有剩下的 `<i data-lucide>`；
      - 表单能加一笔账（4 → 5），数据在原生 localStorage（`ledger:records`）；
      - reload 后仍是 5 条；
      - 只请求了 file:// 资源；没有异常和控制台报错或警告。
    - **Safari 26.5.2**（通过 safaridriver，需要先在 Safari 设置里开启“允许远程自动化”）：v1、v2 各 7 项全部通过：
      - file:// 下 localStorage 可读写；
      - Tailwind 样式生效（与 Chrome 相同）；lucide 渲染出 10 个 `svg.lucide`；
      - 表单能加一笔账（4 → 5），数据在 `ledger:records`；
      - reload 后仍是 5 条；先跳到 about:blank 再重新打开文件，仍是 5 条。

      Safari 的自动化窗口和日常浏览隔离，会话结束后数据就清空，所以“退出 Safari 再打开”没有覆盖到，列入手动验证。Safari 在 file:// 下 localStorage 可用，README 不需要专门写 Safari；README 里已有通用的兜底说明（数据丢失时改用 Chrome，或在目录里运行 `npx serve`）。
- 线上验证（2026-12-04）：
  - 本步没有改表结构，不需要迁移；Vercel 配置不变。
  - Claude 完成：push `4ed9e3e..82c4c1f`（6 个提交），Vercel 自动部署成功。
  - Claude 复核，14 项全部通过（都不调用模型，也不往生产库写数据）：
    - `/p/no-such-app-zz9` 和不合法的 `/p/BAD_Slug` 都显示 404 页面：标题“应用不存在 · Atoms Demo”，带 noindex，状态码 200（原因见上）。不存在的路由 `/nope-zz9` 仍是 404。
    - 首页 200 并下发 `atoms_aid`；`/api/health` 返回 `{"ok":true,"db":"ok",…}`。
    - `/vendor/{tailwind,lucide,chart}.js` 都是 200、`application/javascript`（导出时从这里取库）。
    - 不是自己的项目：没有 cookie 或带新 cookie 时，publish 的 POST 和 DELETE 都返回 404“这个项目不存在，或仅创建者可见。”；id 不合法时也是 404。
  - 你在浏览器里用真实模型验证，全部通过：
    - 发布 → 无痕窗口打开公开链接，加数据后刷新仍在，与工作区数据互不影响；
    - 改出 v2 → “更新发布” → 公开页显示新版本，访客数据保留；
    - 首页显示“已发布”和公开链接；另一个浏览器打开工作区显示“仅创建者可见”；
    - 下线 → 公开页 404 → 重新发布，链接不变（同一浏览器的访客数据还在，符合设计，见上）；
    - 顶栏和版本 Tab 导出 zip，解压后双击 `index.html`，Chrome 和 Safari 都正常，完全退出浏览器再打开数据仍在。

### Step 6 — 上线加固（2026-12-04）

- 完成：
  - **限流与预算**（§10，按你的决定做成严格限流）：
    - `src/lib/ratelimit.ts`：纯函数，前后端共用。按 UTC 自然日（北京时间 8:00 重置）统计三个维度：匿名 ID 的 run 数、IP 的 run 数、全站 tokens。每个运行中的 run 预留 3 万 tokens。个人维度先判断，匿名 ID 和 IP 用同一句文案。
    - `repo.getQuotaUsage`：一条聚合查询。`repo.startRun` 在一个 batch 里依次执行 `pg_advisory_xact_lock`、清理全站僵尸、带条件的 `INSERT … SELECT`（条件和 `checkQuota` 相同），用户消息只在 run 插入成功时写入。用量子查询由同一个函数生成，两边口径一致。
    - 路由：`POST /runs` 在归属检查之后预检，超限返回 429（统一错误格式 + `Retry-After` + 一行 `event: quota` 日志）；被 SQL 兜底拦下时重新查一次用量，再决定错误码。`POST /api/projects` 也预检（不消耗次数）。新增 `GET /api/quota`。
    - 前端：`use-quota.ts`（模块级 store），首页和聊天输入框下方显示“今日剩余 N 次”，每次 run 请求结束后刷新；用完时显示原因并禁用发送。429 的卡片不带重试。
    - 被中断的调用也计 tokens（Step 3 的待办）：`AgentTurn` 按字符估算还没上报用量的调用，模型上报后用真实值替换。
  - **健壮性**：
    - 僵尸 run：一条语句把状态改为 failed，同时写一张“这次生成意外中断了，没有完成。”错误卡片（能还原请求时可重试）。创建 run 时清理全站，打开工作区时清理本项目。
    - LLM 瞬时错误重试：行为原本就是 `maxRetries: 1`；这一步给 provider 加了可注入的 `fetch`，用脚本化的网络证明 503 只重试一次、400 不重试，日志里没有 key。
    - 统一错误格式：逐个复核路由，除 SSE 流以外的错误都经过 `jsonError`；`jsonError` 支持额外的响应头。
    - 新增根目录的 `error.tsx`（“页面出错了”，重试 / 回到首页，不显示错误详情）和 `not-found.tsx`（“页面不存在”）。
  - **小屏**（< 768px）：单栏，顶栏下方是“对话 / 预览”切换；两个面板都保持挂载。发起 run 时切到对话，产出新版本时“预览”上出现小圆点，“查看”会切到预览。顶栏按钮只显示图标。
  - **日志**：run 结束时的结构化日志原本就有（Step 3）。新增 429 的 `event: quota` 日志；所有错误日志都经过 `redactSecrets`（`src/lib/redact.ts`）。
  - **归属检查**：6 处重复的检查合并为 `findOwnedProject`（`src/lib/api-server.ts`），所有路由和 `loadWorkspace` 都改用它。
- 安全自查：

  | 项 | 结论 | 依据 |
  |---|---|---|
  | 写操作校验归属 | ✅ | runs、restore、publish（POST / DELETE）都经过 `findOwnedProject`，只读的项目和版本路由也是；他人、没有 cookie、id 不合法都返回 404，且不查库。`ownership.test.ts` 加各路由的测试。 |
  | iframe sandbox | ✅ | 值只在 `PREVIEW_SANDBOX` 定义一份：`allow-scripts allow-forms allow-modals allow-popups`。工作区和公开页都通过 `PreviewFrame` 使用它。单测确认不含 `allow-same-origin`，也不含任何 `allow-top-navigation*`。 |
  | postMessage 三重校验 | ✅ | `acceptBridgeEvent`：`event.source === iframe.contentWindow`、`event.origin === "null"`、`data.__atoms === 1`，再用 zod 校验。每个条件都有单测。 |
  | Markdown 不渲染原始 HTML | ✅ | 只有 `components/common/markdown.tsx` 使用 react-markdown，没有 rehype-raw，HTML 会被转义；全仓库没有 `dangerouslySetInnerHTML`。 |
  | key 不进日志和 SSE | ✅ | key 只在 `env.ts` 和 `llm/provider.ts`（都是 server-only）中读取。日志里的错误文本都经过 `redactSecrets`；SSE 里的错误文案都来自固定表。构建后检查客户端 bundle，见验证结果。 |
  | IP 只存哈希 | ✅ | `runs.ip_hash = sha256(salt + ip)`，日志（包括 quota 行）里没有 IP 和匿名 ID。IP 取 `X-Forwarded-For` 的最后一段，IPv6 按 /64 计（见下面的“Step 6 补充”和 §4）。 |
  | `/dev/*` 生产环境 404 | ✅ | `src/app/dev/layout.tsx` 在生产构建中调用 `notFound()`，见验证结果。 |

  - `/security-review`（你来运行，范围是没有 push 的 11 个提交）：**没有发现问题**，所以没有需要修复的。
    - 它逐项检查了：所有项目路由和 `/project/[id]` 页面的归属校验、新增 SQL 全部使用参数绑定（唯一的原始 SQL 是固定的锁键）、清理僵尸时卡片只写进被清理 run 所在的项目、`GET /api/quota` 不返回别人的数据、sandbox 和 postMessage 校验、日志打码、错误页、复制链接的兜底，以及可注入的 `fetch` 只在测试里用到。
    - 它明确不审查限流和资源消耗类问题（绕过限额、滥用退还、伪造 X-Forwarded-For、token 计数是否准确）。这些在本步的处理：IP 取最后一段并对 IPv6 按 /64 计、退还每天最多 3 次、全站 token 预算兜底；剩下的问题列在已知问题里（清 cookie 可以换一个新的匿名 ID，靠 IP 上限约束；崩溃的 run 不记 tokens；估算比例对中文偏少）。

- 与 SPEC 的差异及原因（SPEC 已同步：§1.2、§2.2、§3、§4、§6.1、§6.3、§10、§11）：
  - `POST /api/projects` 也检查额度，但不消耗：用完时不该再创建一个无法生成的空项目。
  - 全站 token 预算给每个运行中的 run 预留 3 万 tokens：run 结束时才记账，不预留的话，同时发起的一批 run 都会通过。
  - 估算的 tokens 只在收到第一段输出之后才计入：在第一个 token 之前就失败的调用（例如 401）多半没有计费，不该占用预算。估算值只记入 runs，消息上显示的仍是模型上报的用量。
  - 僵尸 run 改为写一张错误卡片（SPEC 原来只写“标记为 failed”），不然用户回到项目时看不到发生了什么。fix 触发的僵尸卡片不带重试：issues 无法从聊天文字还原。
  - `repo.startRun` 的 `quota` 参数是必填的（可以为 null）：生产路由必须显式给出额度条件，测试里传 null。
  - Next 16.5 的 `error.tsx` props 是 `{ error, retry }`，不是旧版本的 `reset`。
- 已知问题 / 待办：
  - 全站统计（tokens、运行中的 run 数）按 `started_at` 扫描 runs 表，没有单列索引。以 demo 的数据量没问题；runs 多起来以后加 `(started_at)` 索引。
  - 所有 run 的创建在 advisory lock 上串行化，锁只在一个 batch 内持有（毫秒级）。demo 的并发量下不是瓶颈。
  - 本地开发时所有请求来自同一个地址，共用一个 IP 桶；线上按真实 IP 统计。
  - tokens 估算按每 3 个字符算 1 个 token，对代码大致准确，对中文偏少。
  - 崩溃的 run 的 tokens 不会记入全站预算：进程在记账之前就没了，清理僵尸时也不知道它用了多少。只在它被清理之前，在途预留（3 万）会把它算进去。
  - 创建空项目不单独限流：只要还有次数，就可以创建任意多个没有 run 的项目。
  - 服务器崩溃后，最多 6 分钟内项目仍显示为“生成中”，之后才出现中断卡片。
    - **单实例自建部署时的可选项**（暂不实现，也不加开关）：在 `instrumentation.ts` 的 `register()` 里，把启动之前遗留的 running 直接标为中断，复用清理僵尸的语句，不用改表。`register()` 在每个服务器实例启动时调用一次，并且在开始处理请求之前完成。
    - 前提是同一时间只有一个进程在写这个库。Vercel 会同时运行多个实例、随时冷启动，新实例会把别的实例上正在跑的 run 标为失败，所以线上不能这样做。滚动发布、多个容器、本地开发连到线上库，也都不满足这个前提。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（42 个测试文件，670 个用例）。
  - 新增测试：
    - 限流计算：UTC 日界、个人和 IP 取较小值、最小为 0、预算加运行中预留、两种错误码的先后、文案、`toQuotaDTO`。
    - 统一错误格式：每个错误码的状态码、响应体结构、`no-store`、额外的 `Retry-After` 头；`readApiError` 能读回自己的格式，遇到非 JSON 或结构不对时返回 null。
    - 归属检查：本人、他人、没有 cookie、id 不合法时不查库、项目不存在。
    - 路由：个人超限、IP 超限、预算用完都返回 429 并带 `Retry-After`，不建 run、不写消息；昨天的 run 不计入；预检通过但被 SQL 兜底拦下时返回 429；他人的项目先返回 404 而不是 429；创建项目时额度用完返回 429；`GET /api/quota`。
    - 僵尸：清理后出现可重试的错误卡片，第二次加载不会重复。
    - 其他：打码、sandbox 常量、`acceptBridgeEvent`、503 只重试一次、tokens 估算、小屏的 store 状态、429 卡片不带重试。
  - 中间提交 `0a3f984`、`ee3c06f`、`8158f5d`、`c3b81d3` 分别单独检出，typecheck、lint、test 都通过（依次 615、654、661、661 个用例）。
  - 本地实测（dev 库，`MOCK_LLM=1`，阈值只在命令行覆盖：`RATE_LIMIT_RUNS_PER_DAY=2 RATE_LIMIT_RUNS_PER_IP_PER_DAY=1000`，没有改 `.env.local`，所以不需要恢复）：
    - **严格并发**：同一个身份建 5 个项目，同时发出 5 个 `POST /runs`：恰好 2 个 200，3 个 429，这 3 个都是被 SQL 兜底拦下的（预检时都还剩次数）。被拒的项目没有消息、没有遗留的 run；之后再创建项目返回 429。
    - **阈值 2 的界面**（headless Chrome，9 项全部通过）：首页显示“今日剩余 2 次” → 生成 v1 后剩 1 次 → 在标签页 B 改出 v2，剩 0 次，发送按钮被禁用 → 仍显示“剩 1 次”的标签页 A 发送时出现“今日体验次数已用完…”的卡片，没有“重试”，剩余次数刷新为 0，界面回到空闲 → 首页的“开始生成”被禁用 → 控制台没有报错。
    - **手机**（390×844，触摸，iPhone UA；15 项全部通过）：没有横向溢出；单栏；生成时在“对话”里看进度；“预览”上出现小圆点；切到预览后应用可以用触摸操作（加一笔账 4 → 5）；改出 v2；顶栏放得下；发布弹层在屏幕内；公开页全屏；控制台没有报错。
    - **僵尸**（5 项全部通过，另有 3 次刷新确认）：
      - 新身份建项目并发起 run。Alex 写文件时，用 `kill -9` 杀掉 dev 服务器：客户端仍连着，所以模拟的是崩溃，而不是取消。
      - 重启服务器，过 6 分钟后在 headless Chrome 里打开项目：
        - 出现“这次生成意外中断了，没有完成。”的卡片和“重试”，Mike 已完成的计划仍在，工作区是空闲状态；
        - 点“重试”生成出 v1；
        - 之后连续刷新 3 次，卡片始终只有 1 张；
        - 崩溃的 run 和重试各计 1 次，所以剩余次数显示已用完；
        - 控制台没有报错。
    - **生产模式**（6 项全部通过）：在 HEAD 的独立 worktree 里执行 `next build && next start`，不带 `.env.local`。
      - `/dev/runtime-lab` 和不存在的路由都返回 404，显示新的“页面不存在”页面。
      - 页面渲染出错时显示 `error.tsx` 的“页面出错了”，不显示错误详情；点“重试”会重新渲染，没有客户端异常。用来触发错误的页面只在那个 worktree 里临时添加，没有提交。
      - 客户端 bundle（`.next/static`）里没有 `OPENROUTER` 和 `sk-or-`。

### Step 6 补充 — IP 取值、失败退还次数（2026-12-04）

- 按你的决定修改：
  - **IP 取值**（`src/lib/identity.ts`，§4）：
    - 改为取 `X-Forwarded-For` 的**最后一段**。在 Vercel 上结果不变；在追加式反代后面，客户端没法再伪造。
    - 去掉端口、方括号、zone id 和 `::ffff:` 前缀；不是合法地址时记为 `unknown`。
    - IPv6 按 /64 网段计数，防止一个人在自己的地址段里换地址重新计数。
    - 已有的 IPv4 哈希不变；IPv6 用户的哈希变了，今天已有的计数等于重新开始。
  - **失败退还次数**（`ratelimit.ts`、`repo.ts`，§10）：
    - 规则：失败且没有产出版本的 run 不计入次数；超过 6 分钟仍是 running 的 run 也按这条处理。
    - 每个匿名 ID 和每个 IP 每天最多退还 3 次。
    - 用户停止的 run 照常计数；tokens 照常计入全站预算。
    - 不用改表：版本和 run 的 `succeeded`、`version_id` 在同一个 batch 里写入，所以用 `status = 'failed' and version_id is null` 判断。
    - 用量查询和创建 run 时的 SQL 兜底共用同一个子查询，所以规则只写了一份。
    - 前端在 run 结束时（以及等待服务端收尾之后）再刷新一次剩余次数。
  - 启动时清理遗留的 running：不做，记入上面的已知问题。
  - **复制公开链接**（`src/lib/copy-text.ts`）：你用手机通过 `http://<局域网 IP>` 测试时发现没法一键复制。
    - 原因：浏览器只在 https 和 localhost 下提供剪贴板接口，原来没有接口就只能选中链接、提示手动复制。
    - 现在：有接口照旧用接口；没有或被拒绝时，选中链接输入框，再用 `document.execCommand("copy")` 复制。
    - 没有接口时，兜底在点击处理里同步执行，不经过 `await`。Safari 要求复制发生在用户手势之内。
    - 两种方式都失败时，仍然选中链接并提示手动复制。
  - **默认限额**：改为每个浏览器 20 次、每个 IP 100 次（原来是 30 和 60）。改的是代码默认值（`env.ts`、`.env.example`、§2.3），Vercel 上不配这两个变量。
    - 原来的 IP 上限只有 ID 上限的 2 倍：同一办公网络里第一个人用满，后面的人只剩一半。
    - 按线上真实数据，新建一次约 13k tokens，修改一次 16–22k，300 万的预算大约够每天 150–200 次。评审一个人通常用 5–10 次，20 次足够；100 次可以让同一个办公室的 5 个人各自用满 20 次，用满时约占预算的一半到三分之二。
    - 如果本地 `.env.local` 是从 `.env.example` 复制的，里面仍然写着 30 和 60，本地开发会继续用那两个值。
- 补充核实：run 跑满 `maxDuration` 会不会走僵尸那条路？正常情况下不会：
  - runs 路由在 280 秒时由 `createRunSignal` 主动中止，按超时失败收尾，tokens 包括进行中调用的估算值。会写一张可重试的“生成时间太长，已超时…”卡片；如果第一轮已经有结果，就保留第一轮。
  - 这时离 Vercel 在 300 秒时强制结束还有约 20 秒，收尾只需要一次数据库写入。
  - 只有进程异常终止（崩溃、内存不足、平台故障），或者收尾本身超过这 20 秒，才会变成僵尸。
  - 已有测试：`run-signal.test.ts` 测 280 秒的定时；`orchestrator.test.ts` 测超时按失败处理、修复轮超时保留第一轮。
- 验证结果：
  - `pnpm typecheck && pnpm lint && pnpm test` 全部通过（42 个测试文件，689 个用例）。
  - 新增测试：
    - IP：取最后一段、各种写法的规范化、非法地址进 `unknown`、IPv6 的 /64（含 `::` 的各种位置、IPv4 尾部）、`getIpHash` 不受客户端填在前面的内容影响。
    - 退还规则：哪些 run 退还、每天最多 3 次。
    - runs 路由：失败退还、停止照常计数、上限 3 次、IP 维度同样退还、还没被清理的崩溃 run 已经退还、退还后 tokens 仍计入预算。
    - 前端：run 结束后、等待收尾后各刷新一次剩余次数。这两个测试在撤掉修改时会失败。
  - 真实 dev 库（阈值 2，模型地址指向本机一个关闭的端口，所以每次生成都在第一个 token 之前失败，不对外发请求），7 项全部通过：
    - 新身份剩 2 次；连续失败 3 次后仍剩 2 次；第 4 次后剩 1 次，第 5 次后剩 0 次；再发起返回 429。
    - 日志里 5 次 run 的 tokens 都是 0，没有 key。
    - 之前僵尸验证用的身份（一次崩溃加一次重试），剩余次数从 0 变成 1：崩溃的那次被退还了。
  - 复制链接：
    - 单测：有接口时走接口，不碰输入框；没有接口时在同一个调用栈里选中整段并复制；接口被拒绝时兜底；兜底失败时返回 false；输入框不存在或内容不一致时不复制。
    - headless Chrome 模拟手机（触摸），dev server 绑定局域网 IP，8 项全部通过：
      - 通过 `http://10.0.0.63:3111` 打开：不是安全上下文，没有剪贴板接口，和你手机上的情况一样。点“复制链接”后提示“链接已复制”，`execCommand` 调用 1 次，复制到的是完整链接。
      - 用 Chrome 参数把同一个地址当作安全来源：走剪贴板接口，没有用到兜底，剪贴板里读回来的就是链接，控制台没有报错。
    - 改之前在同样情况下复制失败，就是你截图里那条提示。
  - 说明：MOCK 模式下 Mike 和 Alex 的输出是写死的（§11），所以手机上“把主题改成蓝色”得到的 v2 和 v1 一样。这不是问题，真实模型的修改在 Step 4 线上验证过。

### Step 6 线上验证（2026-12-04）

- 本步没有改表结构，不需要迁移；Vercel 不需要新的环境变量（限额用代码默认值 20 和 100）。
- Claude 完成：
  - push 前在独立的 worktree 里执行 `pnpm build`，成功。
  - push `ac65668..253baf8`（12 个提交）。Vercel 部署成功（GitHub 上的提交状态为 success），push 后约 45 秒线上的 `/api/quota` 开始返回 200。
- Claude 复核，16 项全部通过（不调用模型，不往生产库写数据，浏览器里也不提交任何需求）：
  - 首页 200，下发 `atoms_aid`（Secure、HttpOnly、SameSite=lax）；三个安全头都在；`/api/health` 返回 `{"ok":true,"db":"ok"}`。
  - `/api/quota`：新浏览器剩 20 次，`resetsAt` 是下一个 UTC 零点，`Cache-Control` 带 `no-store`。
  - 请求在写入之前就被拒绝：
    - 对不存在或不属于自己的项目发起 run、读工作区、发布，都返回 404 `not_found`；
    - id 不是 UUID 时也是 404；
    - 创建项目时请求体不合法，返回 400 `validation_error`。
    - 错误响应都是统一格式，并且带 `no-store`。
  - `/dev/runtime-lab` 和不存在的路由都返回 404，显示新的“页面不存在”页面。
  - 首页引用的 14 个客户端 JS 文件里，没有 `OPENROUTER_API_KEY`，也没有 `sk-or-v1-` 开头的 key。
  - headless Chrome：
    - 桌面和手机（390px）的首页都显示“今日剩余 20 次”，手机上没有横向溢出；
    - 404 页面正常渲染；
    - 控制台除了 404 本身没有报错。
- 你在手机上用真实模型验证（线上 https），全部通过：
  - 创建 → 在“对话”里看生成进度 → 切到“预览”试用 → 回到“对话”提一个修改（比如换主题色），v2 确实变了 → 发布 → 点“复制链接”后提示“链接已复制” → 打开公开链接，应用可以正常使用；
  - 输入框下方的剩余次数随生成递减。

### Step 7 — 验收、文档与提交（2026-12-04 至 12-05）

- 完成：
  - 首页示例（`d624e79`）：
    - 先在本地用真实模型预跑。连 dev 库，`MOCK_LLM=0` 只在命令行覆盖，用 headless Chrome 驱动。
    - 番茄钟、记忆翻牌、支出看板各跑 2 次，待办清单和单位换算各跑 1 次，共 8 次生成。
    - 8 次都是一次 run 出 v1，自检一次通过，没有触发修复轮。每次 43–78 秒、11k–16k tokens。
    - 每次都实测了核心交互，刷新后应用数据还在，截图外观正常，控制台没有报错。
    - “制造运行错误 → 让 Alex 修复”预跑 1 次：出现问题条 `app.js:1 Uncaught TypeError`，修复后得到新版本，问题条消失。
    - 首页去掉“记账本”和“习惯打卡”，换成记忆翻牌和支出看板。5 条示例覆盖工具、游戏、数据看板。
  - 线上预检（Claude，只读，不调用模型，不写生产库）：12-04 执行 22 项，12-05 修复上线后重跑 21 项，都通过。见 `docs/ACCEPTANCE.md` 第 1 节。
  - 线上验收：
    - 你按 ACCEPTANCE 第 2 节的清单执行，并在手机上走了一遍。
    - §0.1 的 8 行全部通过。
    - 步骤 7 发现“恢复后被撤销的修改又回来了”，修复后用新项目重测通过，见下一节。
  - 示例作品：
    - 3 个应用由你在线上生成并发布，链接见“线上信息”。
    - 12-05 Claude 用 headless Chrome 以访客身份复核，见 ACCEPTANCE 第 4 节。
    - 3 个应用都能操作，刷新后数据还在。
    - 页面不暴露项目 id，sandbox 没有 `allow-same-origin`。
    - 1440px 和 390px 下都没有横向溢出，控制台没有报错。
    - 你对番茄钟 v6 绿色的判断已复核：绿色只是休息状态的颜色（`.timer-card.is-break`），专注状态是玫红。
  - 文档：
    - 新建 `docs/ACCEPTANCE.md` 和 `docs/SUBMISSION.md`。
    - 重写 `README.md`：按 prompt 的 8 节，另加“已知问题”；截图在 `docs/assets/`。
    - README 的两张 Mermaid 图在 headless Chrome 里用 mermaid 12.4.1 渲染过，没有语法错误。GitHub 用的 mermaid 版本可能不同。
- 与 SPEC 的差异及原因：
  - 代理提示的措辞：按你 12-05 的决定，改为“部署在 Vercel，国内访问可能需要代理”。
    - 已同步：SPEC §0.1 和 §0.3、DEPLOY.md、BUILD_GUIDE。
    - 没改：prompts 01、07 是任务原文。
    - 没改：上面 Step 1 记录里的原话是当时的记录。
  - 与计划的差异：
    - “制造错误 → 修复”的本地预跑只做了 1 次（计划 2 次）。线上验收步骤 6 又走了两轮，都通过。
    - 步骤 1 和步骤 7 时的剩余次数没有记录，所以“少 7 次”没有逐个核对。
    - 限额用完在线上实测过：重测当天 A 窗口用完 20 次，界面正确提示“北京时间 8:00 重置”。全站 token 预算没有在线上耗尽，由单测和 Step 6 的本地实测覆盖。
- 已知问题 / 待办（README 和 SUBMISSION 的“已知问题”与此一致）：
  - 计划里的需求只能追加，不能删除或替换。已列入后续规划的第一项，详见下一节。
  - 迁移前的老版本大多没有计划快照，恢复它们时沿用当前计划。
  - 生成应用的数据只存在当前浏览器，不跨设备。
  - 自检后的自动修复轮在线上没有被触发过（真实模型的输出都一次通过了自检），这条路径由 mock 和单测验证。
- 最终检查（2026-12-05）：
  - 生产环境变量：你在 Vercel 确认了 5 个变量，类型都是 Secret；没有设置 `RATE_LIMIT_*` 和 `GLOBAL_DAILY_TOKEN_BUDGET`，用代码默认值。
  - 生产库迁移：你在 Neon 确认迁移记录 3 行（0000–0002）。
  - OpenRouter：你确认 key 设了 $50 的额度上限。
  - 限流阈值：代码默认值是每个浏览器 20、每个 IP 100、全站每天 300 万 tokens，与 `.env.example` 一致。线上新身份的 `/api/quota` 返回 `remaining: 20`。
  - 仓库：`gh repo view` 显示 PUBLIC。
  - git 历史里只出现过 `.env.example`，是 SPEC §2.3 要求提交的空模板。
  - 历史里形如 `sk-or-v1-…`、`postgres://…` 的字符串都是测试和脱敏逻辑里的假值，或正则。
  - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` 全部通过，43 个文件、710 个用例。
  - README 和 SUBMISSION 的线上地址旁都有“部署在 Vercel，国内访问可能需要代理”。

### Step 7 验收中发现的问题：恢复版本后被撤销的需求又回来了（2026-12-05）

- 现象：线上验收时恢复到 v1（得到 v3，红色），之后制造错误 → 修复 → 一次被停止的修改 → 重发，得到的 v6 主色变回了 v2 的绿色，而用户没有要求换色。
- 原因（本地用 fake 的 llm 和 repo 重放同样的顺序，取出 v6 那次 run 里 Mike 和 Alex 实际收到的 prompt 确认）：
  - 恢复只复制了文件；按原 SPEC §9，plan 的“需求不变”。v2 加入的“主色改为绿色”一直留在计划里。
  - Mike 的提示词要求修改时“brief 提醒必须保留的既有需求”，Alex 的任务里有“保留需求清单里已有的功能”。Alex 看到计划要求绿色、文件却是红色，就把它当成没做完的需求补上了。
  - 两份上下文里都没有提到恢复：恢复卡片没有 `run_id`，“最近的对话”跳过了它。
  - v6 的“最近 3 轮”里并没有“改绿色”（它在 5 轮之前），但 v4 那次 run 的窗口里有，而且没有任何恢复提示。
  - 被停止的 run 没有改计划（edit 的计划本来就只随版本落库）。但只要 Mike 已经回复，它就占一个“最近的对话”名额，还被标成“Mike 直接回答，没有改动代码”。另外 create 被停止时计划会提前写入。
  - 线上数据确认（你在工作区用 DevTools 读出的项目数据）：
    - 计划里仍有 v2 加入的 R7“主色调整为绿色…”和 R8“绿色按钮的悬停和激活状态…”。
    - v6 的摘要直接写着“同时按 R7/R8 把主色统一改为绿色”。
    - R9–R13（休息计时）只出现一次，说明被停止的那次没有写入计划。
    - v4 的“制造错误”没有被记成需求。
- 修复（SPEC §3、§5.2、§5.3、§5.4、§6.1、§6.2、§9、§11 已先更新并提交）：
  - versions 表加 `plan`：每个版本保存当时的计划快照，`projects.plan` 始终等于当前版本的快照，两者只在 `commitVersion` 里一起写入。迁移 `drizzle/0002_version_plan.sql`：加列；把每个项目当前版本的快照回填为 `projects.plan`；没有版本的项目把 plan 清空。更早的版本留空。
  - 恢复同时恢复 files 和 plan（`lib/versions.ts`）；源版本没有快照时沿用当前计划并同步文件列表。恢复卡片的 data 带 `restoredFrom`。
  - 计划只在产出版本时落库：create 的新计划也推迟到 v1 提交时写入，标题和图标仍在 Alex 开始前写入（`project.updated` 不再带 plan）。`ProjectPatch` 去掉了 `plan`，计划只能经 `commitVersion` 改变。
  - 上下文（`context/builder.ts` 的 `recentHistory`）：只算成功结束的 run；窗口只取最近一次恢复之后的轮次，不足 3 轮也不往前补；恢复之后不足 3 轮时，“最近的对话”开头写“用户已恢复到 vN，vN 之后的修改已撤销。”（旧卡片没有 `restoredFrom` 时写“用户恢复过旧版本，之前的修改已撤销。”）。
  - 导出的 README 优先用被导出版本的 plan 快照；没有快照时用当前计划并注明。`GET /versions/:vid` 和恢复的返回值带 `plan`；当前版本的快照取 `project.plan`。
  - Mike 的提示词（SPEC §5.5）加一条：requirements 只记应用要长期具备的功能和外观，一次性的指令（测试、调试、撤销某处改动）只写进 brief。线上这次虽然没有把“制造错误”记成需求，但需求一旦记下就会一直要求 Alex 保留，所以预先加上。
- 测试：回归测试按验收顺序重放（生成 → 改绿色 → 提问 → 恢复 v1 → 制造错误 → 修复 → 被停止的修改 → 重发），断言 Mike 和 Alex 的 prompt 里没有“绿色”、有恢复提示、没有被停止的那一轮，新版本的计划快照不含被撤销的需求；另一条是恢复后直接做一个无关修改。把修复去掉（恢复仍保留当前计划，或不在恢复处截断）时这两条测试都会失败。另补：被停止的 edit、失败的 create 不改计划；无快照版本的退化恢复；README 需求清单的取法。`pnpm typecheck && pnpm lint && pnpm test` 通过，43 个文件、710 个用例。
- 迁移验证：本机没有 Postgres，用 PGlite（WASM 版 Postgres，只装在临时目录，不进项目依赖）依次执行 0000–0002，回填结果符合预期。Claude 对 dev 库执行 `pnpm db:migrate` 被权限拦下，dev 和生产库都由你执行。
- 与 SPEC 的差异：无。
- 迁移：你已对 dev 和生产库执行 0002（生产库迁移记录 3 行）。
- 已知问题 / 待办：
  - 计划里的需求只能追加，不能删除或替换。先“改成绿色”再“改回红色”，两条需求会同时留在计划里；说“去掉某功能”，原来那条也还在。彻底解决要让 Mike 的输出能指明要删除的需求 id。这次不做（2026-12-05 决定），写进 README 和 SUBMISSION 的已知问题，并列入后续规划。
  - 线上已有项目里，迁移前的老版本没有计划快照，恢复它们时仍沿用当前计划。验收中的番茄钟项目当前计划里还有“主色改为绿色”，所以修复上线后要用新项目重测步骤 3–7。
  - edit 时 Mike 给 Alex 的 brief 不入库，事后无法从数据完整还原 Alex 收到的 prompt。

<!--
### Step N — 标题（YYYY-MM-DD）
- 完成：
- 与 SPEC 的差异及原因：
- 已知问题 / 待办：
- 手动验证结果：
-->
