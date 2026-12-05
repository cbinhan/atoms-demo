# Atoms Demo 技术规格（精简版）

> 本文是实现的唯一事实来源。所有设计只围绕笔试的核心要求（§0.1）；不在本文范围内的功能一律不做。
> 实现中发现遗漏或矛盾：先在 `docs/PROGRESS.md` 记录并向我确认，再同步修改本文和代码。

---

## §0 目标与范围

### §0.1 核心要求与对应设计

| 笔试要求 | 本项目的做法 | Step |
|---|---|---|
| 以智能体驱动的方式生成代码（应用） | Mike（Team Leader）理解需求、制定计划并交给 Alex（工程师）。Alex 流式写出多文件前端应用，自检发现问题时自动修复一轮 | 3 |
| 生成的应用以可视化网页展示 | 沙箱 iframe 实时预览，可直接操作；同时可查看生成的代码 | 2、3 |
| 具备真实交互（而非纯静态展示） | 对话驱动生成与修改、停止、版本恢复、一键修复、发布；生成的应用本身也能操作 | 3、4、5 |
| 具备数据持久化 | 平台数据（项目、对话、版本）存 Neon Postgres；生成应用自己用 localStorage 存的数据，由平台按项目自动保存 | 1、2、3 |
| 基本使用流程（初始化 / 核心主流程） | 首页一句话创建项目 → 生成 v1 → 对话迭代出 v2、v3 → 查看或恢复历史版本 | 3、4 |
| 至少一个延展或衍生能力 | 一键发布为公开链接 `/p/<slug>`，任何人免注册使用，可更新、可下线；导出代码 ZIP（原始文件 + 用到的第三方库，解压后双击 index.html 即可离线使用）；运行错误一键修复 | 4、5 |
| 可测试的在线链接，无需注册 | Vercel 默认域名（`*.vercel.app`，国内访问可能需要代理，见 §0.3）；匿名 cookie 识别身份 | 1、6 |
| 实际可用的功能，而不是 PoC | 限流与预算保护、出错可恢复、用真实模型生成并发布的示例应用 | 6、7 |

### §0.2 参考的 Atoms 流程（help.atoms.dev）

只复刻流程与能力，不追求视觉一致：

- 首页用一个大输入框描述需求，然后进入项目。
- 项目聊天：
  - Team Leader 把需求整理成 brief，交给工程师；
  - 每条 agent 回复都带可展开的工作步骤；
  - 任务完成后出现版本卡片；
  - 后续只说要改什么，在现有项目上生成新版本；
  - 可以中途停止。
- 预览：生成完成后可以直接使用应用，可以刷新。
- 运行出错：显示问题，点一下让 agent 修复（对应 Atoms 的 Issue Report → Resolve）。
- 版本：查看历史版本，可以恢复。
- 发布：得到公开网址，可以更新、可以下线。

### §0.3 明确不做

- 视觉还原 Atoms、动效打磨、深色模式。
- 注册登录、团队协作、计费。
- Emma、Bob 等更多角色；Race Mode；执行前计划确认；可视化点选编辑；Atoms Cloud 式后端；Discover 广场与 Remix。
- 需要 npm 或构建工具链的生成项目（React/Vite 工程）。
- E2E 测试套件、CI、生成质量评测。核心纯逻辑的单测仍然要写，见 §11。
- **暂不做：绑定自定义域名、用 itdog 检测国内访问**（2026-12-04 决定）。
  - 原因：评审方会用代理访问，`*.vercel.app` 在代理下可以正常打开，不需要为国内直连额外绑定域名。
  - 现状：线上直接使用 Vercel 分配的地址 https://atoms-demo-alpha.vercel.app 。这个地址在国内可能被拦截或限速，所以 README 和提交说明里写明“部署在 Vercel，国内访问可能需要代理”。评审打不开页面时，就知道该开代理，而不会以为服务挂了。
  - itdog 检测的作用是确认自定义域名在国内能访问；不绑定域名，这项检测就没有意义，所以一并不做。
  - 后续 Step 的验收**不检查**这两项。如果以后决定要做，按 `docs/DEPLOY.md` 附录操作，并同步修改这一条。

---

## §1 用户流程与页面（只规定功能，不规定视觉）

### §1.1 主流程

1. 首页输入一句话（点一个示例会把它填进输入框，可以先改再发）→ `POST /api/projects` 创建项目 → 跳转工作区，自动开始第一次生成。
2. Mike 产出计划（标题、需求清单、文件规划、给 Alex 的 brief）→ 聊天里显示计划卡片。
3. Alex 流式写文件（在代码 Tab 能看到文件逐个出现）→ 自检 → 有问题自动修一轮 → 创建 v1 → 预览刷新。
4. 用户继续发消息：Mike 判断这是提问（直接回答，不改代码）还是修改（交给 Alex，产出新版本）。
5. 在版本 Tab 查看任意历史版本（只读），可以把它恢复成一个新版本。
6. 预览运行报错时，预览下方出现问题条，点“让 Alex 修复”即可发起修复。
7. 发布：生成公开链接 `/p/<slug>`；有新版本时可以“更新发布”；可以下线。
8. 首页“我的项目”列出当前浏览器创建过的项目。刷新或重开浏览器后，所有内容都还在。

### §1.2 页面

| 路由 | 内容 |
|---|---|
| `/` | 输入框和发送按钮；4–6 个示例需求；我的项目（标题、更新时间、是否已发布）；一句说明：无需注册，项目保存在当前浏览器 |
| `/project/[id]` | 左侧聊天：消息流 + 输入框（发送/停止）。右侧 Tab：预览 / 代码 / 版本（每个版本可以查看、恢复、导出）。顶栏：标题、当前版本号、“导出代码”（导出当前版本，没有版本时不可用）、发布按钮（弹层内有发布或更新、复制链接、打开、下线）。非所有者访问时显示“这个项目仅创建者可见” |
| `/p/[slug]` | 全屏运行已发布版本；右下角一个小标签“由 Atoms Demo 生成”，链接回首页；不存在或已下线时显示 404 |

聊天中的消息类型：

- 用户消息。
- Mike 的计划卡片：需求清单 + 文件规划。
- Mike 的回答。
- Alex 的消息：说明文字 + 可折叠的步骤列表（写入文件、自检、修复），底部显示耗时和 tokens。
- 版本卡片：版本号 + 摘要，带“查看”“恢复”。
- 错误卡片：失败原因 + 重试。

预览 Tab 的工具栏只有“刷新”和“清空应用数据”。还没有版本时，显示进度文字，例如“Alex 正在写 js/app.js…”。

代码 Tab：左边文件列表，右边只读代码视图；生成过程中自动选中正在写的文件。

小屏（宽度 < 768px）时改成单栏，顶部用切换按钮在“对话”和“预览”之间切换，保证手机上也能走完主流程：

- 两个面板都保持挂载，切换只是隐藏另一个：预览 iframe 不会重载，输入框里的文字也不会丢。“预览”面板里仍然是“预览 / 代码 / 版本”三个 Tab。
- 发起 run 时自动切到“对话”，以便看到进度。产出新版本或恢复版本时，如果当前在“对话”，“预览”按钮上显示一个小圆点，切过去后消失。版本卡片和版本 Tab 里的“查看”会切到“预览”。
- 顶栏的“首页”和“导出代码”只显示图标（保留 `aria-label`）；输入框下方不显示快捷键提示。
- 用 `matchMedia('(max-width: 767px)')` 判断。服务端渲染按宽屏输出，挂载后再切换。

首页和聊天的输入框下方显示“今日剩余 N 次”；用完时改为显示原因，发送按钮不可用（§10）。

出错页面：根目录的 `error.tsx` 显示“页面出错了”，带“重试”和“回到首页”，不显示错误详情；`not-found.tsx` 显示“页面不存在”。

---

## §2 技术栈、目录与环境变量

### §2.1 技术栈

| 层 | 选型 |
|---|---|
| 框架 | Next.js（App Router，最新稳定版）+ React + TypeScript strict。路由参数、middleware/proxy 等 API 以已安装版本的文档为准 |
| UI | Tailwind CSS + shadcn/ui（只用基础组件）+ lucide-react |
| 客户端状态 | Zustand |
| 代码视图 | CodeMirror 6（`@uiw/react-codemirror`，只读，动态 import） |
| Markdown | react-markdown，禁止渲染原始 HTML |
| LLM | Vercel AI SDK（`ai`）+ OpenRouter。优先用 `@openrouter/ai-sdk-provider`；和已安装的 `ai` 版本不兼容时，改用 `@ai-sdk/openai-compatible` 指向 OpenRouter |
| 校验 | zod |
| 数据库 | Neon Postgres + Drizzle ORM（neon-http 驱动） |
| JS 语法检查 | acorn |
| 导出 ZIP | JSZip（只在点“导出”时动态 import，不进首屏包） |
| 测试 | Vitest |
| 部署 | Vercel（暂用默认域名，自定义域名暂不做，见 §0.3）。Hobby 计划下函数最长运行 300 秒 |

### §2.2 目录

```
src/
  app/          page.tsx  project/[id]/page.tsx  p/[slug]/page.tsx  dev/runtime-lab/page.tsx  api/…
                error.tsx  not-found.tsx
  components/   ui/（shadcn） home/ chat/ workspace/ preview/（preview-frame.tsx） published/（公开页） common/
  hooks/        use-run.ts  use-preview-bridge.ts  use-versions.ts（查看与恢复版本）
                use-publish.ts（发布与下线的请求）  use-export.ts（导出 ZIP）
                use-quota.ts（今日剩余次数，首页和工作区共用）  use-media-query.ts（窄屏判断）
  stores/       workspace-store.ts
  lib/
    env.ts  identity.ts  ratelimit.ts（额度计算，纯函数，前后端共用）  slug.ts（slug 生成与校验，前后端共用）  text.ts
    redact.ts（日志里的错误文本打码）  copy-text.ts（复制到剪贴板：http 下和不提供剪贴板接口的浏览器用 execCommand 兜底）
    api-error.ts（统一错误格式）  api-server.ts（路由共用的小工具：归属检查 findOwnedProject、额度检查）
    workspace.ts（加载工作区数据）
    run-signal.ts（run 的中止信号：客户端断开或软超时）
    versions.ts（恢复版本：不是 run，依赖注入 repo）
    publish.ts（发布、下线、读取已发布版本：依赖注入 repo）
    publish-state.ts（当前版本是否比已发布版本新，前后端共用）
    export/     vendor-paths.ts（改写 vendor 引用）  bundle.ts（zip 内容清单与 README）  zip.ts（JSZip 打包与下载）
    db/         schema.ts  client.ts  repo.ts
    llm/        types.ts（真实与 mock 共用的接口）  provider.ts  models.ts  structured.ts  mock.ts  mock-app.ts
    agents/     orchestrator.ts  mike.ts  alex.ts  turn.ts  schemas.ts  plan.ts  prompts/
                fix-request.ts（修复请求在聊天里的文字、发给服务端的请求体，前后端共用）
    context/    builder.ts
    protocol/   file-stream-parser.ts  apply-changes.ts
    runtime/    contract.ts  assemble.ts  bridge.ts  bridge-messages.ts  static-check.ts
                html-scan.ts（拼装与自检共用的标签扫描）  app-data.ts（父页面一侧的应用数据）
                runtime-issues.ts（运行错误的判定窗口，§8.6）
    sse/        events.ts  server.ts  client.ts
  middleware.ts（新版 Next.js 中可能叫 proxy.ts）
public/vendor/  生成应用可用的第三方库（脚本复制，提交进仓库）
scripts/        copy-vendor.mjs
tests/unit/     tests/helpers/（内存版 repo、脚本化的 fake LLM）
vercel.json     给 runs 路由开启请求取消（§6.3）
docs/
```

### §2.3 环境变量

由 `src/lib/env.ts` 用 zod 校验，只在服务端读取。`.env.example` 要和下表保持一致。

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `DATABASE_URL` | 是 | | 本地用 Neon dev 分支；线上用 main 分支（Neon 默认分支，本项目中名为 `production`） |
| `OPENROUTER_API_KEY` | `MOCK_LLM≠1` 时必填 | | |
| `LLM_BASE_URL` | 否 | `https://openrouter.ai/api/v1` | |
| `MODEL_ENGINEER` | 否 | `anthropic/claude-sonnet-5.5` | Alex 用 |
| `MODEL_PLANNER` | 否 | `anthropic/claude-haiku-5.5` | Mike 用 |
| `MOCK_LLM` | 否 | `0` | 设为 `1` 时用本地 mock，不调用真实模型 |
| `APP_URL` | 否 | `http://localhost:3000` | |
| `IP_HASH_SALT` | 是 | | IP 哈希的盐 |
| `RATE_LIMIT_RUNS_PER_DAY` | 否 | `20` | 每个匿名 ID 每天可发起的 run 数 |
| `RATE_LIMIT_RUNS_PER_IP_PER_DAY` | 否 | `100` | 每个 IP 每天可发起的 run 数。要明显比上一项宽松：同一办公网络的人共用出口 IP（IPv6 按 /64 计，§4） |
| `GLOBAL_DAILY_TOKEN_BUDGET` | 否 | `3000000` | 全站每天的 token 上限 |

---

## §3 数据模型（Drizzle + Postgres）

**projects**

- 字段：`id uuid pk`、`owner_id text`（建索引）、`title text`、`icon text`、`plan jsonb`（`ProjectPlan`，见 §5.2；当前版本的计划，没有版本时为空）、`current_version_id uuid`、`slug text unique`、`published_version_id uuid`、`published_at`、`created_at`、`updated_at`

**messages**

- 字段：`id`、`project_id`（外键，级联删除）、`run_id`、`role`（user / agent / system）、`agent`（mike / alex / null）、`kind`（text / plan / code / version / error）、`content text`、`data jsonb`、`steps jsonb`（`ActivityStep[]`）、`meta jsonb`（model、durationMs、tokensIn、tokensOut）、`created_at`
- 索引：`(project_id, created_at)`

**versions**

- 字段：`id`、`project_id`（外键，级联删除）、`number int`、`files jsonb`（`Record<path, content>`）、`summary text`、`source`（generate / edit / fix / restore）、`issues jsonb`（自检后仍遗留的问题，可空）、`plan jsonb`（`ProjectPlan`，这个版本对应的计划快照；迁移 0002 之前创建的版本可能为空）、`created_at`
- 约束：`(project_id, number)` 唯一

**runs**

- 字段：`id`、`project_id`（外键，级联删除）、`owner_id`、`ip_hash`、`trigger`（message / fix）、`status`（running / succeeded / failed / cancelled）、`error`、`tokens_in`、`tokens_out`、`version_id`、`started_at`、`finished_at`
- 索引：`(owner_id, started_at)`、`(ip_hash, started_at)`

**不变量**

- 同一个项目同一时间最多只有一个 running 的 run。超过 6 分钟仍是 running 的视为僵尸，标记为 failed。
  - 由部分唯一索引 `runs_one_running_per_project_idx`（`project_id`，条件 `status = 'running'`）保证。唯一约束冲突表示已有 run 在跑，接口返回 409 `busy`。
  - 僵尸在两处清理：创建 run 时，在同一个 batch 里先清理全站的僵尸（这样“运行中”的计数才准确，见 §10）；打开工作区时（`loadWorkspace`）清理本项目的僵尸，用户回到一个中断过的项目时马上能看到结果。
  - 清理是一条语句：把状态改为 failed，同时为每个被改掉的 run 写一张 `role=system, kind=error` 的卡片，内容为“这次生成意外中断了，没有完成。”，code 为 `internal`。由用户消息触发的 run 会从同一个 run 的用户消息还原请求，可以重试；fix 触发的 run 没法还原 issues，卡片不带重试。只有真正改了状态的语句才写卡片，所以并发清理也不会产生重复卡片。
  - run 的终态只在它仍是 running 时写入，迟到的写入不会覆盖已有的终态。
- 消息的 `created_at` 由应用侧生成，同一个 run 内严格递增。原因：同一个 batch 里的语句共用数据库的 `now()`，交给数据库生成的话，一起写入的消息没有先后。id 也在应用侧生成，这样 `agent.started` 里的 `messageId` 就是落库后的 id。
- 版本只增不删。恢复的做法是把旧快照（文件和计划）复制成一个新版本。恢复不是 run：它的版本卡片消息 `run_id` 为空。
- `projects.plan` 始终等于当前版本的 plan 快照，没有版本时为空。两者只在 `commitVersion` 的同一个 batch 里一起写入（生成、修改、修复、恢复都经过这里），所以失败或被停止的 run 不会改动计划（§5.3）。
  - 迁移 0002：给 versions 加 `plan` 列；把每个项目当前版本的快照回填为 `projects.plan`；还没有版本的项目把 `plan` 清空。更早的版本无法还原当时的计划，留空，恢复它们时按 §9 的退化规则处理。
- `current_version_id` 和 `published_version_id` 必须属于同一个项目。这两列不设外键（和 versions 互相引用会形成循环外键），由 repo 层保证；`messages.run_id`、`runs.version_id` 同样不设外键。

## §4 匿名身份与权限

- middleware 给首次访问者设置 cookie `atoms_aid`：UUID v4，httpOnly，`sameSite=lax`，生产环境加 `secure`，有效期 1 年。
- `getOwnerId()` 读取这个 cookie。
- `getIpHash()` 取 `x-forwarded-for` 的**最后一段**，也就是离应用最近的那层代理写入的地址：
  - 先去掉端口、方括号、zone id 和 IPv4 映射前缀（`::ffff:`）。
  - IPv6 按 /64 网段计数。
  - 存的是 `sha256(salt + 地址或网段)`，不存原始 IP。
  - 最后一段不是合法地址时记为 `unknown`，所有这样的请求共用一个桶。
- 为什么取最后一段：
  - Vercel 会用它看到的地址覆盖客户端传来的 `X-Forwarded-For`，头里只有这一个值。
  - 追加式的反向代理（nginx `proxy_add_x_forwarded_for`）会把它看到的地址放在客户端自填的内容后面。
  - 取第一段就等于信任客户端。
- 为什么 IPv6 按 /64：一个 IPv6 用户通常至少持有一个 /64，可以随意换地址。代价是同一个办公网络里的人会共用一个名额，IPv4 的 NAT 本来也是这样，所以 IP 上限要明显比匿名 ID 上限宽松。
- 部署要求：应用前面必须有一层会写 `X-Forwarded-For` 的代理（Vercel 自带）。
  - 直接对外暴露 `next start` 时，客户端发什么头，Next 就保留什么（它只在没有这个头时补上连接地址），可以伪造。
  - 代理不写这个头时，所有人都落在代理 IP 这一个桶里。
  - 如果在 Vercel 前面再套一层 CDN，Vercel 看到的是 CDN 的出口地址。
  - 本地开发没有代理，用的是浏览器到 dev server 的连接地址。
- 写操作（发起 run、恢复、发布、下线）要求 `project.owner_id === aid`，否则返回 404，不暴露项目是否存在。所有路由和 `loadWorkspace` 都通过 `findOwnedProject`（`lib/api-server.ts`）检查：没有 cookie 或 id 不是 UUID 时直接返回 null，不查库。
- 非所有者只能通过 `/p/<slug>` 访问已发布的版本。

---

## §5 Agent 设计

### §5.1 角色

| Agent | 职责 | 模型 | 输出 |
|---|---|---|---|
| Mike（Team Leader） | 理解本轮请求。新项目时起名、列需求、规划文件；之后判断是提问还是修改；给 Alex 写 brief | `MODEL_PLANNER` | `MikeDecision`（结构化） |
| Alex（工程师） | 按协议写或改文件；修复自检问题和运行错误 | `MODEL_ENGINEER` | 文件协议流（§7） |
| 自检（不调用 LLM） | 检查语法和文件引用 | — | `CheckResult`（§8.5） |

### §5.2 结构化类型（zod，放在 `agents/schemas.ts`）

```ts
type MikeDecision = {
  intent: 'create' | 'edit' | 'question';
  reply: string;              // 给用户看的话：question 时是答案，其他情况是一两句安排说明
  brief: string;              // 给 Alex 的任务（2–5 句）；question 时为空字符串
  title?: string;             // create：≤12 字
  icon?: string;              // create：一个 emoji
  requirements: string[];     // create：3–8 条；edit：本轮新增或变化的需求，可以为空
  files?: Array<{ path: string; purpose: string }>;  // create：文件规划
  targetFiles?: string[];     // edit：可能要改的文件
};

type ProjectPlan = {          // 每个版本存一份快照（versions.plan），projects.plan 是当前版本的那份
  requirements: Array<{ id: string; text: string }>;  // id 依次为 R1、R2…，最多 40 条
  files: Array<{ path: string; purpose: string }>;
};
```

- `agents/plan.ts` 中的 `mergePlan(plan, decision, filePaths)` 是纯函数，要写单测。它负责：
  - 分配需求 id：create 时从 R1 重新编号；edit 时接着已有的最大编号往后排，id 不复用；
  - 对需求去重：去掉空白和句末标点、忽略大小写后相同的算同一条；超过 40 条时保留最新的 40 条；
  - 同步文件：第三个参数是合并后项目里实际存在的文件路径。计划里有但不存在的文件删掉（包括 Mike 规划了、Alex 没写的），新出现的文件以空 purpose 加入。
- 需求 id 在一份计划内唯一。恢复后从恢复的那份计划继续编号，可能和被撤销的需求同号；id 只出现在上下文和导出的 README 里，不影响。
- 交给模型的 schema（`mikeOutputSchema`）所有字段必填，可选字段用 null 表示，这样能用于严格的结构化输出；拿到后由 `normalizeDecision` 归一化成上面的 `MikeDecision`（标题截到 12 字、icon 取第一个字符、需求去重后最多 8 条、路径规范化并丢弃不合法的）。
- 计划里的需求会长期留在 Mike 和 Alex 的上下文里，Alex 被要求保留它们，所以 Mike 不把一次性指令记成需求（§5.5）。
- 结构化输出优先用 AI SDK 的对象生成 API。模型不支持时，退化为“只输出 JSON → zod 校验 → 失败后带着错误信息重试一次”。这部分封装在 `llm/structured.ts`。

### §5.3 编排流程（`agents/orchestrator.ts`）

orchestrator 通过依赖注入接收 `llm`、`repo`、`emit`，这样可以用 fake 做单测。

```text
如果 trigger == 'fix'：
    项目还没有版本 → 失败（validation_error，不可重试）
    跳过 Mike；Alex 第一轮就是修复：上下文按 §5.4 的“修复”列，任务是请求里的 issues
否则：
    decision = Mike(context)
    如果项目还没有版本：强制 intent = create（decision 里没有 brief 时用用户原话，没有标题时保留临时标题）
    如果项目已有版本而 intent = create：改成 edit（否则每条后续消息都会覆盖标题和计划）
    create   → 写入 title、icon，发送 project.updated；新计划（mergePlan）只在内存里交给 Alex
    edit     → 用 mergePlan 合并新需求，同样只在内存里（brief 为空时用用户原话）
    question → 展示 reply，然后结束，不产出版本，计划不变

Alex(context) → 流式解析 → applyChanges（在当前版本的文件上合并）→ staticCheck
    如果有错误且本次 run 还没修过 → Alex 修复一轮 → 再 applyChanges → 再 staticCheck
    创建版本。仍有错误也照常创建，把问题存进 versions.issues，并在聊天里提示
    版本带上 plan 快照（用 mergePlan 按结果同步文件列表），projects.plan 同步为这份快照
    更新 current_version_id，发送 version.created
```

自检与修复的细则：

- 自检的错误包括 `staticCheck` 的错误、`applyChanges` 报出的限制问题、路径不合法的文件（丢弃并记为问题）、被截断的文件，以及输出因长度上限中断且没有 `<summary>` 的情况。静态自检只解析 js 和 css，截断的 html 靠后两项发现。
- Alex 第一轮一个文件都没写：run 直接失败（`llm_error`，可重试），不进修复轮。
- 距软超时不足 90 秒时跳过修复轮，带着问题创建版本。
- 修复轮自己出错或超时：保留第一轮的结果，带着问题创建版本。用户主动停止则整个 run 取消，不产出版本。
- 修复后仍超出 §8.1 的文件数量或大小限制：无法得到合规的文件表，run 失败并说明原因（§7 的“不能静默截断”优先于“照常创建”）。
- 版本（含 plan 快照）、项目的 `current_version_id` 与 plan、Alex 的消息、版本消息、run 的终态在一个 batch 里写入，要么都有要么都没有。开始提交后不再响应取消。
- 版本的摘要取第一轮的 `<summary>`（它描述应用本身；修复轮的摘要只说明修了什么）。fix run 的第一轮就是修复，摘要说明修了什么。没有 `<summary>` 时按来源用默认摘要。
- 计划只在产出版本时落库：create 的新计划和 edit 合并后的计划都只在内存里交给 Alex，作为版本的 plan 快照在同一个 batch 里写入。失败或被停止的 run 不改计划，即使 Mike 已经回复；这样计划里不会多出没有实现的需求。
  - create 被停止或失败时，只留下 Mike 的计划卡片消息和已经写入的标题、图标（标题要在 Alex 开始前显示）；项目仍没有计划，下一次发送重新规划。
  - fix run 沿用当前计划，只同步文件列表。
  - Mike 的 edit 消息是 `kind=text`（只有 reply，没有计划卡片）。
- 版本的 `source`：create → `generate`，edit → `edit`，fix → `fix`。

### §5.4 上下文

`context/builder.ts` 是构建上下文的唯一入口。不把完整聊天记录交给模型。

| 组成部分 | Mike | Alex | 修复 |
|---|---|---|---|
| 角色 prompt | ✓ | ✓ | ✓ |
| 运行时契约（§8.1） | | ✓ | ✓ |
| plan（需求 + 文件职责） | ✓ | ✓ | ✓ |
| 文件清单（路径 + 大小） | ✓ | ✓ | ✓ |
| 文件全文 | | ✓ | 出错文件 + `index.html` |
| 最近 3 轮摘要（成功的 run，且在最近一次恢复之后；用户原话截断到 500 字 + Alex 的 summary） | ✓ | ✓ | |
| 本轮任务（用户消息 / brief / issues） | ✓ | ✓ | ✓ |

补充规则：

- Alex 的“本轮任务”同时包含 Mike 的 brief 和用户原话，避免 brief 丢失细节。修改已有项目时还列出 Mike 的 `targetFiles`（只列存在的文件），并强调“只输出需要改动的文件，没有改动的文件会原样保留，删除用 `<delete>`，保留已有功能”。
- “修复”列的问题标题区分来源：自检发现的问题，或预览运行时报出的错误（fix run）。fix 请求带了 `message` 时作为“用户补充”放进本轮任务。
- “最近 3 轮”按 run 分组，不包含当前这一轮。只算成功结束的 run（产出了版本，或 Mike 直接回答）；失败或被停止的 run 不占名额，即使 Mike 已经回复，按这个 run 的错误卡片或“已停止”提示判断。Mike 直接回答的那一轮标注为“没有改动代码”。用户原话按字符（码点）截断。
- 发生过恢复时，窗口只取最近一次恢复之后的 run，最多 3 轮；不足 3 轮也不往前补，恢复之前的轮次不会出现在窗口里。被撤销的修改如果还留在对话摘要里，模型会把它当成没做完的需求加回去（2026-12-04 线上验收：恢复到 v1 后，v6 又变回了 v2 的绿色）。
  - 恢复之后不足 3 轮时，“最近的对话”开头写一句“用户已恢复到 vN，vN 之后的修改已撤销。”；恢复之后一轮都没有时，这一节只有这句话。恢复之后已有 3 轮时，窗口碰不到这次恢复，不再提示。
  - 恢复卡片的 data 里没有 `restoredFrom`（这个字段加上之前的旧卡片）时，写成“用户恢复过旧版本，之前的修改已撤销。”。
- Mike 的上下文里写明项目是否已有版本及当前版本号。

Alex 的“文件全文”：总量在约 40k tokens 以内时放全部文件；超过时按 `targetFiles` → `index.html` → 它们引用的文件的顺序放，放满预算为止，其余文件只在清单里列出路径和大小。token 用 `ceil(字符数 / 3)` 粗略估算。

### §5.5 Prompt 初稿

放在 `agents/prompts/`，可以优化，但要保留以下要点。

**Mike**

```text
你是 Mike，Atoms Demo 团队的 Team Leader。理解用户这一轮的请求，判断要不要写代码，并把任务交代给工程师 Alex。只输出符合 MikeDecision schema 的 JSON。
- 项目还没有版本 → intent=create：起一个 ≤12 字的中文名和一个 emoji；列出 3–8 条可验证的功能需求（第一版聚焦核心价值，宁少勿滥）；按运行时约束规划 3–8 个文件及其职责；在 brief 里写清楚要做什么。
- 要改功能、样式、文案或修 bug → intent=edit：requirements 只写新增或变化的需求；targetFiles 对照文件清单列出可能要改的文件；brief 提醒必须保留的既有需求。
- 只是提问、不需要改代码 → intent=question：在 reply 里用 2–6 句话直接回答，brief 留空。
reply 使用用户的语言，用一两句话说明你的安排；intent=question 时 reply 就是答案。
requirements 只记应用要长期具备的功能和外观；一次性的指令（为了测试故意制造错误、临时调试、撤销某处改动）只写进 brief，不记成需求。
```

**Alex**

```text
你是 Alex，Atoms Demo 团队的资深前端工程师，负责产出能直接在浏览器里运行的纯前端应用。

# 输出格式（必须严格遵守）
- 只输出以下标签，标签之外不要写任何内容（最开头可以有一句话说明你要做什么）：
  <file path="相对路径">完整文件内容</file>
  <delete path="相对路径" />
  <summary>一到三句话说明本次改动</summary>
- 文件内容是原始代码：不要用 ``` 包裹，不要转义。代码中不得出现字面量 "</file>"，需要时用字符串拼接。
- 新建项目时输出全部文件；修改项目时只输出需要改动的文件，每个文件都给出完整内容。
- <summary> 必须是最后一个标签。

# 运行时约束
{RUNTIME_CONTRACT}

# 质量要求
- 功能真实可用：每个按钮、表单都要有实际行为。首次打开且本地存储为空时，写入合理的示例数据。
- 界面整洁、留白充足，使用 Tailwind 工具类；要有空状态和操作反馈；移动端宽度（390px）下不能出现横向滚动。
- 文案语言跟随用户需求的语言（默认简体中文），不要用 lorem ipsum。图标用 lucide；不引用外部图片。
- 读取本地存储时要容错：解析失败或数据结构不对时，回退到默认数据。

# 修复问题时
- 只修复给出的问题及其直接原因，不要顺手重写其他部分。问题位置的格式是“文件:行号”。
```

---

## §6 API 与 Run 管线

### §6.1 API

```
POST   /api/projects                            {prompt} → {id}
GET    /api/projects                            我的项目
GET    /api/projects/:id                        项目 + 消息 + 当前版本文件 + 版本列表（不含文件）+ activeRun（仅所有者）
POST   /api/projects/:id/runs                   发起 run，返回 SSE 流（§6.2）
GET    /api/projects/:id/versions               版本列表（不含文件内容）
GET    /api/projects/:id/versions/:vid          某个版本的文件和 plan 快照（没有快照时为 null）
POST   /api/projects/:id/versions/:vid/restore  恢复为新版本，返回新版本、文件、plan 快照、项目和版本卡片消息；有 running 的 run 时 409 busy
POST   /api/projects/:id/publish                发布或更新发布，返回 {project}；没有版本时 400 validation_error
DELETE /api/projects/:id/publish                下线，返回 {project}；已下线时照常返回（幂等）
GET    /api/quota                               今日额度 {remaining, blocked, resetsAt}（§10）
GET    /api/health
```

`RunRequest` 的结构：

```ts
type RunRequest = {
  message?: string;   // ≤ 4000 字；trigger 为 fix 时可省略
  trigger: 'message' | 'fix';
  issues?: Issue[];   // trigger 为 fix 时必填，最多 10 条
};
```

runs 路由的配置：`maxDuration = 300`，内部软超时为 280 秒。运行时是 Node.js：已安装的 Next.js 开启 cacheComponents 后不允许导出 `runtime`，Node.js 本来就是默认值。

`GET /api/projects/:id` 带上版本列表，版本 Tab 不需要单独加载；之后由 `version.created` 和恢复的返回值增量更新。`GET /versions` 仍然提供。

`GET /api/projects/:id` 里的 `activeRun` 是仍在运行的 run（`{ id, startedAt }` 或 null），客户端据此判断是否要等待（见 §6.3）。`POST /api/projects` 用 prompt 的前 20 个字作为临时标题，Mike 定名后覆盖。它也检查额度（不消耗次数）：用完时返回 429，不创建一个无法生成的空项目。

### §6.2 SSE 事件

类型定义放在 `sse/events.ts`，前后端共用。

- 传输格式：`event: <type>\ndata: <json>\n\n`。
- 每 15 秒发送一次心跳 `: ping\n\n`。
- 响应头：`Content-Type: text/event-stream`、`Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`。

```ts
type ActivityStep = {
  id: string;
  kind: 'plan' | 'write_file' | 'delete_file' | 'check' | 'fix';
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
};

type RunEvent =
  | { type: 'run.started'; runId: string }
  | { type: 'message.created'; message: MessageDTO }       // agent 回合之外落库的消息：用户消息、系统消息（错误、已停止、版本卡片）
  | { type: 'agent.started'; agent: 'mike' | 'alex'; messageId: string }
  | { type: 'agent.delta'; messageId: string; text: string } // 说明文字，不含代码
  | { type: 'agent.step'; messageId: string; step: ActivityStep } // 新增，或按 id 覆盖
  | { type: 'agent.completed'; message: MessageDTO }       // 完整消息，含 steps、meta、data
  | { type: 'file.delta'; path: string; chunk: string }
  | { type: 'file.completed'; path: string; content: string } // 以这里的内容为准
  | { type: 'file.deleted'; path: string }
  | { type: 'version.created'; version: VersionDTO; files: Record<string, string> }
  | { type: 'project.updated'; project: Partial<ProjectDTO> }
  | { type: 'run.completed'; runId: string; versionId?: string }
  | { type: 'run.failed'; runId: string; error: { code: string; message: string; retryable: boolean } }
  | { type: 'run.cancelled'; runId: string };
```

DTO 与 §3 的表对应，去掉 `owner_id`、`ip_hash` 等内部字段。`messages.data` 用 `type` 字段区分形状：`plan`（计划卡片）、`code`（Alex 的结果：摘要、版本、遗留问题）、`version`（版本卡片：版本 id、版本号、来源；恢复产生的还带源版本号 `restoredFrom`）、`error`（错误码、是否可重试、原请求）、`notice`（系统提示）。`code` 的取值：`rate_limited`、`budget_exceeded`、`busy`、`llm_error`、`timeout`、`validation_error`、`not_found`、`internal`。

### §6.3 生命周期

处理顺序：

1. 校验入参。
2. 检查归属。
3. 限流（§10）：先用一次查询预检，超限直接返回 429。
4. 检查并发：已有 running 的 run 时返回 409 `busy`。
5. 创建 run，用户消息落库。这一步在同一个 batch 里再按额度兜底一次（§10），被兜底拦下时也返回 429。`trigger='fix'` 时也落库一条用户消息，内容由 `fixRequestText(issues, message)` 生成（“请修复以下 N 个问题：”加逐条 `文件:行号 message`），这样聊天里看得到这次修复是谁、为什么发起的，它也会进入后续轮次的“最近 3 轮”。客户端发出请求时先显示同样的文字。
6. 每个 agent 结束时，它的消息落库。
7. 产出版本时，先写库再发 `version.created`。
8. 最后更新 run 的状态。

其他规则：

- **取消**：客户端 abort 请求 → 服务端中止 LLM 调用 → run 标记为 cancelled。已完成的消息保留，Alex 没写完的输出丢弃。
  - 服务端的中止信号由三处触发：`request.signal`、响应流被取消、280 秒软超时。它由 `lib/run-signal.ts` 的 `createRunSignal` 生成：自己持有一个 `AbortController`，用普通定时器做超时，显式监听 `request.signal`，并在 run 结束前一直持有 `request` 对象。不用 `AbortSignal.any`：它对来源信号只是弱引用，而 `Request` 对象一旦被垃圾回收，它的 `signal` 就不再跟随原始信号，之后的断开会丢失（已用强制 GC 实测）。run 比发起它的 handler 活得久，所以必须有人持有 `request`。
  - 在 Vercel 上，只有在 `vercel.json` 里给 runs 路由设置 `supportsCancellation: true`，客户端断开才会传到 `request.signal`。开启后，客户端一断开函数就可能被终止，abort 之后的代码不保证执行，只有交给 `waitUntil` 的工作一定会跑完。
  - 所以 run 的 promise 以 `after(promise)` 的形式交给平台（Next.js 的 `after` 在 Vercel 上就是 `waitUntil`）。传的是 promise 本身而不是回调：promise 在调用时立刻登记，回调要等响应关闭后才执行。这个 promise 覆盖取消时必须完成的全部落库：run 的 cancelled 状态、结束时间、已知的 tokens 和“已停止”消息（同一个 batch）。
  - 中止信号触发的那一刻就开始写 cancelled，不等 LLM 调用退出。这样项目马上可以接受下一条消息，不会因为模型调用退出得慢而返回 409。之后编排逻辑收尾时不会重复写入。
  - 两种情况不算停止：软超时（按失败处理，或保留第一轮结果，见 §5.3）；已经开始提交结果（版本，或提问的回答）之后才到达的停止，这时 run 照常完成。
  - 客户端停止或连接中断后，服务端还需要一点时间收尾。客户端进入“等待”状态，轮询 `GET /api/projects/:id`，等 `activeRun` 为空后用服务端数据替换本地状态。页面加载时发现 `activeRun` 不为空也这样处理。
- **落库的系统消息**：失败时一条 `role=system, kind=error`（`data` 里有错误码、是否可重试和原请求，刷新后仍能重试）；取消时一条 `role=system, kind=text`，内容是“已停止”；产出版本时一条 `kind=version` 的版本卡片消息。
- **LLM 瞬时错误**：在第一个 token 到达前自动重试 1 次（AI SDK 的 `maxRetries: 1`）。
- **所有失败**都要告诉用户原因，并提供“重试”（用同一个请求体重发）。请求在创建 run 之前就被拒绝时（校验失败、409、429 等），错误卡片只显示在当前页面，不落库。其中校验失败、`not_found`、`rate_limited`、`budget_exceeded` 的卡片不带重试：原样重发不会有不同的结果。

---

## §7 代码输出协议（Alex）

```
（可选：一句话说明）
<file path="index.html">……完整内容……</file>
<file path="js/app.js">……</file>
<delete path="js/old.js" />
<summary>一到三句话说明本次改动</summary>
```

**解析器**：`protocol/file-stream-parser.ts`。

```ts
type ParserEvent =
  | { type: 'text'; text: string }                 // 标签外的文字，转成 agent.delta
  | { type: 'file_start'; path: string }
  | { type: 'file_chunk'; path: string; chunk: string }
  | { type: 'file_end'; path: string; content: string; truncated?: boolean }
  | { type: 'delete'; path: string }
  | { type: 'summary'; text: string };

class FileStreamParser {
  push(chunk: string): ParserEvent[];
  end(): ParserEvent[];
}
```

- 增量解析，要能处理被切到两个 chunk 里的标签。
- 属性支持单引号和双引号；容忍多余空白和 CRLF。输入先把 `\r\n` 和单独的 `\r` 统一成 `\n`。
- 去掉开标签后的第一个换行，以及闭标签前的最后一个换行。如果内容被 ``` 包裹，去掉首尾的 fence 行；`.md` 文件除外，它本身可以以 fence 开头和结尾。
- 遇到第一个 `</file>` 就结束当前文件。
- 同一个文件的所有 `file_chunk` 拼起来严格等于 `file_end.content`：可能被裁掉的尾部（半个闭标签、末尾换行、收尾 fence）先扣住不发。
- 标签外的文字：每一段在遇到下一个标签或结束时输出一个 `text` 事件，去掉首尾空白和只含 ``` 的行；纯空白不输出。
- `<summary>` 里如果先出现了合法的 `<file path=…>` 或 `<delete …>`，说明那个 `<summary>` 只是说明文字里提到的，退回成普通文字，后面的文件照常解析。
- 结束时若还有未闭合的文件，输出 `truncated: true`，按自检错误处理。
- 单测要包含分块模糊测试：同一段输入，不管在哪个位置切成两块，或用固定种子随机切成多块，结果都必须与整块输入一致。

**合并**：`protocol/apply-changes.ts` 中的 `applyChanges(prev, changes)` 是纯函数。

- 规范化路径：去掉开头的 `./`，禁止绝对路径和 `..`。路径的每一段只允许字母、数字、`.`、`_`、`-`，扩展名必须在 §8.1 的允许列表里。
- 写入的内容统一成 `\n` 换行，保证静态自检、代码视图和拼装结果里的行号一致。
- 检查 §8.1 中的各项限制（大小按 UTF-8 字节算），超出时报错，不能静默截断。报错方式是抛出 `ApplyChangesError`，它带有结构化的 `issues: Issue[]`（kind 为 `contract`），编排层可以把它们当作自检错误交给 Alex 修复。

---

## §8 预览运行时

### §8.1 运行时契约

`runtime/contract.ts` 的 `RUNTIME_CONTRACT_PROMPT` 是这段约束文本的唯一来源，各个 prompt 都引用它。限制数值也作为常量从这里导出。

```text
## 生成应用运行时约束
1. 纯前端静态应用，入口必须是 index.html。不使用构建工具、npm 包或 ES Module（禁止 type="module"、import/export）。
2. 样式写在 .css 文件里，用 <link rel="stylesheet" href="styles.css"> 引入。脚本写在 .js 文件里，在 body 末尾按依赖顺序用 <script src="js/app.js"></script> 引入；多个文件共享全局作用域，建议都挂在 window.App 下。
3. 允许的文件类型：.html .css .js .json .svg .md。最多 12 个文件，单个文件 ≤ 60KB，总计 ≤ 300KB。
4. 只能使用以下第三方库，用根路径引用，不要使用任何外部 CDN：
   - Tailwind CSS v4 浏览器版：<script src="/vendor/tailwind.js"></script>
   - Lucide 图标：<script src="/vendor/lucide.js"></script>。写 <i data-lucide="plus"></i>，每次渲染后调用 lucide.createIcons()
   - Chart.js：<script src="/vendor/chart.js"></script>，全局变量 Chart
5. 多页面用 hash 路由（#/、#/stats），只有一个 index.html，不要使用 <base> 标签。
6. 数据持久化直接用 localStorage，平台会按项目自动保存。key 加上应用前缀，总量不超过 1MB。不要使用 IndexedDB、Cookie、sessionStorage。
7. 不要发起网络请求（fetch、XMLHttpRequest、WebSocket），不要引用外部图片和字体。
```

第三方库由 `scripts/copy-vendor.mjs` 从 node_modules 复制到 `public/vendor/`，复制结果提交进仓库。用到的包：`@tailwindcss/browser`、`lucide`、`chart.js`。

### §8.2 已实测验证的结论

以下结论已在 Chrome 158 中实测：

- iframe 设置 `sandbox="allow-scripts"`、不加 `allow-same-origin` 时，访问原生 localStorage 会抛出 `SecurityError`。
- `Object.defineProperty(window, 'localStorage', { value: shim, configurable: true })` 有效，直接写 `localStorage` 也会用到 shim。
- iframe 和父页面之间双向 postMessage 可用。父页面收到的 `event.origin` 是字符串 `"null"`，`event.source === iframe.contentWindow`。
- srcdoc 里以 `/` 开头的路径会按父页面的 origin 解析，`/vendor/*.js` 能正常加载。
- 内联脚本报错时，能拿到 message、行号和 stack。`unhandledrejection` 也能捕获。

### §8.3 拼装

`runtime/assemble.ts`：

```ts
assemble(files, { projectId, versionId, initialStore }) → { html, lineMap, warnings }
```

- 以 `index.html` 为基础；缺少时返回一个友好的错误页。
- 引用本地文件的 `<link rel="stylesheet">` 替换成 `<style data-file>`。
- 引用本地文件的 `<script src>` 替换成 `<script data-file>`，内联内容里的 `</script` 要转义成 `<\/script`，`<!--` 要转义成 `\x3C!--`。后者是因为脚本里出现 `<!--` 加 `<script`（例如 HTML 模板字符串）时，浏览器会忽略后面真正的 `</script>`，把页面剩余部分吞掉。
- `/vendor/` 下的引用只认白名单里的三个精确路径，保持不变（写成相对路径 `vendor/xxx.js` 的改成根路径）；其他外部资源和找不到的本地文件注释掉，并加一条 warning。查找本地文件前去掉 `?v=1` 这类后缀。
- 带 `defer` 或 `async` 的本地脚本挪到 `</body>` 前，保持原顺序；vendor 标签上的 `defer`、`async` 去掉。内联脚本无法延迟执行，这样处理后执行顺序和原来一致。
- `<img src>` 指向已存在的本地 `.svg` 时，改写成 data URI（srcdoc 里的相对路径会按父页面的地址去请求，加载不到）。
- 在 `<head>` 最前面依次注入（没有 `<head>` 时依次回退到 `<html>` 之后、doctype 之后、文档开头）：
  1. `<script>window.__ATOMS__=JSON.parse("…")</script>`，内容是 `{projectId,versionId,initialStore}`。JSON 以字符串字面量的形式写入，其中的 `<`、`>`、`&` 转义，存储数据里出现 `</script>` 也不会截断页面。
  2. bridge 脚本
- 不要注入 `<base>`：它会把 `#/xxx` 这样的链接解析到父页面，导致 iframe 跳走。用户 HTML 里自带的 `<base>` 也注释掉，并加一条 warning。
- `lineMap` 记录最终 HTML 中每一段来自哪个源文件。配套的 `mapLine(lineMap, line)` 返回 `{ file, line }`，放在 `bridge-messages.ts`；平台注入的行（bridge 脚本等）返回 `null`。
- 这是纯函数，要写单测。

### §8.4 iframe 与 Bridge

**iframe**

- `sandbox="allow-scripts allow-forms allow-modals allow-popups"`。永远不加 `allow-same-origin`、`allow-top-navigation`。
- 用 srcdoc 加载，`key = scope + versionId + refreshNonce + 自重载次数`。
- assemble 只在这个 key 对应的文档挂载时执行一次（相当于按 `versionId` 做 memo），避免无关状态变化导致 iframe 重载；`refreshNonce` 变化时重新拼装，这样才能带上最新的应用数据。
- 组件只在浏览器里渲染（`use(browser())` + `<Suspense>`），因为拼装需要读取 localStorage 里的应用数据。

**Bridge 脚本**

- 由 `runtime/bridge.ts` 的 `buildBridgeScript()` 生成。
- 写成 ES5 风格的 IIFE，不依赖任何外部库，在用户脚本之前执行。
- 发给父页面的每条消息都带 `__atoms: 1` 和 `doc`。`doc` 是每个文档加载时生成的随机标识。

| type | 字段 | 触发时机 |
|---|---|---|
| `ready` | `versionId` | DOMContentLoaded |
| `error` | `message, line?, col?, stack?` | `window` 的 `error` 事件。只有错误发生在本文档的内联脚本里时才带 `line`、`col`；vendor 库内部的错误不带，避免映射到错误的用户文件 |
| `rejection` | `message, stack?` | `unhandledrejection` |
| `storage` | `op: 'set' \| 'remove' \| 'clear', key?, value?` | localStorage shim 的写操作 |

**storage shim**

- 无条件安装，初始数据来自 `window.__ATOMS__.initialStore`。
- 完整实现 `getItem`、`setItem`、`removeItem`、`clear`、`key`、`length`。key 和 value 先转成字符串。
- 总量（所有 key 和 value 的字符数之和）超过 1MB 时拒绝写入，并输出 `console.warn`。

**父页面**（`hooks/use-preview-bridge.ts`）

- 只处理同时满足以下条件的消息，其余一律忽略：
  - `event.source === iframe.contentWindow`
  - `event.origin === 'null'`
  - `data.__atoms === 1`
  - 通过 zod 校验（schema 放在 `bridge-messages.ts`）
- 用 `lineMap` 把错误行号映射回 `文件:行号`，按 `message + file + line` 去重。`rejection` 没有行号，取 stack 里第一个能映射到用户文件的位置。
- 应用数据存到主站自己的 localStorage，key 为 `atoms:appdata:<scope>`，写入做 300ms 防抖，页面隐藏或卸载时立刻落盘。scope 规则：
  - 工作区里用 `projectId`；
  - 发布页用 `pub:<slug>`。
- 父页面自己再校验一次 1MB 上限，并限制序列化后的长度：iframe 里的代码可以绕过 shim 直接发消息，不能让一个 scope 占满整个站点的配额。写入失败要报出来，不能静默吞掉。
- 记住每次挂载收到的第一个 `doc`。之后出现不同的 `doc`，说明应用自己重载了页面（例如 `location.reload()`）：重载出来的文档带的是拼装时写死的旧数据，所以忽略它的消息，并用最新数据重新挂载 iframe。

```ts
type Issue = {
  kind: 'runtime' | 'rejection' | 'syntax' | 'reference' | 'contract' | 'truncated';
  message: string;
  file?: string;
  line?: number;
  col?: number;
  stack?: string;   // ≤ 1KB
};
```

### §8.5 静态自检

`runtime/static-check.ts`：`staticCheck(files) → { ok, errors: Issue[], warnings: Issue[] }`。

- `index.html` 必须存在。
- HTML 引用的本地文件必须存在。
- 用 acorn（`ecmaVersion: 'latest'`，`sourceType: 'script'`）解析每个 `.js` 文件和 HTML 中的内联 script。
- 出现 `type="module"`、`import`/`export`（含动态 `import()`）、`<base>`，或引用了非 `/vendor` 的外部资源（HTML 标签，以及 CSS 里的 `url()` 和 `@import`），都算错误。
- 存在但没有被 `index.html` 引用的 `.js`、`.css` 文件给一条 warning。

### §8.6 运行错误修复

- 预览加载新版本后，`ready` 之前和之后 4 秒内出现的 `error`、`rejection` 视为运行错误。
- 出现运行错误时，预览下方显示问题条：问题数量；展开后逐条列出 `文件:行号` 和 message；带一个“让 Alex 修复”按钮。
- 点击按钮后发起 `trigger='fix'` 的 run：跳过 Mike；Alex 的上下文按 §5.4 的“修复”列构建；产出的版本 `source='fix'`。
- 判定逻辑在 `runtime/runtime-issues.ts`（纯函数）：问题按文档（版本 + 刷新次数）归属，换了文档就清空；同一文档内按 `message + file + line` 去重，最多 20 条；应用自己重载后再次 `ready` 会重新开始 4 秒窗口。
- 发起修复时最多带 10 条，去掉 `stack`（上下文用不到）。
- 只读查看旧版本时，问题条照常显示，但不提供修复按钮（修复只作用于当前版本）。
- 自检后仍有遗留问题的版本（`versions.issues`），Alex 的消息里列出问题；该版本是当前版本时提供同样的“让 Alex 修复”按钮。

---

## §9 版本与发布

- **版本列表**：按版本号倒序，标出当前版本。“查看”进入只读模式：预览和代码都切到该版本，顶部显示“正在查看 v3 · 回到最新 · 恢复此版本”。
  - 查看当前版本等于回到最新。发送消息或发起修复时自动回到最新。
  - 预览的应用数据 scope 仍是 `projectId`，所以切换版本时应用数据保留。
  - 版本文件按 id 缓存在客户端（版本不会再变）。
- **恢复**：把旧快照复制成新版本，`source='restore'`，摘要写“恢复自 v3”，并设为当前版本。
  - 逻辑在 `lib/versions.ts` 的 `restoreVersion`；不是 run，不调用模型。
  - 复制 `files`、`issues` 和 `plan` 快照，`projects.plan` 改为这份快照：恢复同时撤销计划的变化。否则被撤销的需求留在计划里，下次修改时会被当成没实现的需求加回去。
  - 源版本没有 plan 快照（迁移 0002 之前创建）时退化为原来的做法：沿用当前计划，只按恢复后的文件同步文件列表。
  - 写一条版本卡片消息（`run_id` 为空，data 带源版本号 `restoredFrom`）。新版本、项目和消息在一个 batch 里写入（`commitVersion` 的 `runId` 为 null）。
  - 之后的 run 里，“最近的对话”只取恢复之后的轮次，并说明已经恢复（§5.4）。
  - 有 running 的 run 时返回 409 `busy`（否则 run 提交时会覆盖恢复结果）；版本号唯一约束冲突（例如连点两次）也返回 409。
  - 客户端在生成进行中、或恢复请求还没返回时，不允许恢复和发送。
- **发布**：
  - 第一次发布时生成 slug：`<标题的 ascii 化结果，没有则用 app>-<6 位随机后缀>`，全部小写。
    - ascii 化：NFKD 分解后去掉附加符号，转小写，连续的非 `[a-z0-9]` 字符变成一个 `-`，去掉首尾的 `-`，最多 30 个字符。纯中文标题得到 `app`。
    - 随机后缀取自 `0-9a-z`，用 `crypto.getRandomValues` 加拒绝采样生成（不引入 nanoid）。
    - 合法的 slug 匹配 `^[a-z0-9]+(-[a-z0-9]+)*$`，长度不超过 64；`/p/[slug]` 收到不合法的 slug 时不查库，直接 404。
    - 生成逻辑放在 `lib/slug.ts`，是纯函数（随机源可注入），要写单测。
  - 发布和更新发布是同一条原子 UPDATE：`slug = coalesce(slug, 新 slug)`、`published_version_id = current_version_id`、`published_at = now`，条件是 `current_version_id` 不为空（没有版本时接口返回 400）。
    - 已有 slug 的项目保留原 slug，所以更新发布和下线后重新发布都沿用同一个链接。
    - slug 撞上唯一约束时换一个重试，最多 5 次。逻辑在 `lib/publish.ts`，依赖注入 repo。
    - 有 running 的 run 时不拦截：发布的总是此刻的当前版本。
  - `published_at` 是最近一次发布或更新发布的时间。
  - 当前版本比已发布版本新时（id 不同且版本号更大；恢复产生的新版本也算），弹层提示并启用“更新发布”。判断逻辑在 `lib/publish-state.ts`，是纯函数。
  - 下线时清空 `published_version_id` 和 `published_at`，slug 保留；对已下线的项目再次下线照常返回。
  - 下线不清除访客的应用数据：数据存在访客自己浏览器的 `atoms:appdata:pub:<slug>` 里，服务器碰不到。重新发布沿用同一个 slug，所以同一浏览器再打开时会看到原来的数据；下线期间链接显示 404 页面，不加载应用，数据也不会被改动。下线相当于暂时关闭，不是删除（2026-12-04 确认）。
- **`/p/[slug]` 页面**：服务端读取已发布版本，全屏渲染 PreviewFrame，应用数据的 scope 为 `pub:<slug>`。右下角有小标签“由 Atoms Demo 生成”，链接回首页。
  - 每次请求都读最新数据（`connection()`），更新发布和下线立即生效。`generateMetadata` 与页面通过 React `cache()` 共用一次查询。
  - OG 元数据：标题取项目标题，简介取已发布版本的摘要。
  - 不存在或已下线时用 `notFound()` 显示友好的 404 页面，页面带 `<meta name="robots" content="noindex">`。**HTTP 状态码是 200**：开启 cacheComponents 后，响应以 200 开始，请求时才做的检查无法再改状态码。2026-12-04 用生产构建（`next build` + `next start`）实测了三种写法：
    - 查询放在 Suspense 之外：构建失败（“uncached or runtime data accessed outside of `<Suspense>`”）。
    - 同上，再加 `export const instant = false`（允许阻塞的路由）：能构建，但不存在的 slug 仍返回 200，带 noindex。
    - 查询用 `"use cache"`，再加 `generateStaticParams`：第一次访问不存在的 slug 返回 200，结果被缓存后才返回 404；而且已发布的内容会被缓存，发布和下线都要主动失效缓存，否则“下线后立即 404”无法保证。
    - 结论：在页面里做不到。要得到真正的 404，只能在 proxy 里查库，代价是每次访问多一次查询；不采用（2026-12-04 决定）。不存在的路由（例如 `/nope`）仍返回 404。
  - 公开页不收集运行错误，也没有问题条；应用数据保存失败时弹出提示。
  - 传给浏览器的只有 slug、版本 id 和文件，不暴露项目 id。
- **导出代码**：
  - 入口：顶栏“导出代码”导出当前版本；版本 Tab 的每一行有“导出”（聊天里的版本卡片不加）。没有版本时不可用。
  - 在浏览器里用 JSZip 打包，不新增 API。当前版本的文件已在客户端；其他版本用 `GET /versions/:vid` 读取，与“查看”共用客户端缓存。同一时间只进行一个导出，失败时提示并可以重试。
  - 导出的是版本的**原始文件**，不是拼装后的 HTML：不含 bridge、storage shim 和 `__ATOMS__`，应用直接使用浏览器原生的 localStorage。
  - **离线可用**：
    - 用到的白名单库（`public/vendor/` 下的文件，同源 fetch 获取）打进 zip 的 `vendor/` 目录。
    - HTML 文件中 `src` / `href` 属性指向白名单库的引用（`/vendor/x.js`、`vendor/x.js`、`./vendor/x.js`；`?v=1` 之类的后缀去掉）改写为相对这个 HTML 文件的路径：根目录下是 `vendor/x.js`，子目录下是 `../vendor/x.js`。
    - 根路径形式的应用自身文件引用（例如 `/js/app.js`，预览允许这种写法）也改成相对路径，保留 `?…` / `#…` 后缀。否则在 file:// 下它会指向磁盘根目录。
    - 只改写标签属性，不改脚本、样式、注释和正文里的文字；非 HTML 文件原样导出。
    - 应用里如果有和白名单库同路径的文件（例如 `vendor/tailwind.js`），用平台的库覆盖。单文件上限 60KB，这样的文件不可能是真正的库。
    - 改写在 `lib/export/vendor-paths.ts`，是纯函数，要写单测。
  - **README.md**（附在 zip 里）：项目名；版本号和摘要；需求清单（优先用被导出版本的 plan 快照；版本没有快照（迁移 0002 之前创建）时用项目当前的 plan，并注明这是项目当前的需求清单，可能和这个版本不完全一致。当前版本的快照就是 `projects.plan`，其他版本的快照来自 `GET /versions/:vid`）；打开方式：解压后双击 index.html，不需要联网或安装；数据保存在当前浏览器的 localStorage 里，和平台预览、公开链接里的数据互不相通。应用自己已有 `README.md` 时，说明文件改名为 `README.atoms.md`。
  - **文件名**：`<slug 或 ascii 化标题>-v<版本号>.zip`，ascii 化规则与 slug 相同（没有 slug 的纯中文标题得到 `app-v3.zip`）。zip 里有一个与文件名同名的顶层目录，所有文件都在它下面。
  - zip 内容清单（路径与内容）由 `lib/export/bundle.ts` 的纯函数生成，`lib/export/zip.ts` 负责打包和下载；单测覆盖路径改写和 zip 内容清单。

---

## §10 稳定性、成本与安全

- **限流**：按自然日（UTC，即北京时间 8:00 重置）统计每个匿名 ID 和每个 IP 的 run 数，以及全站 token 总量，阈值见 §2.3。
  - 口径：run 数是当天开始的 run 数，减去退还的次数（见下一条）。token 是当天所有 run 的 `tokens_in + tokens_out`，再给每个仍在运行（6 分钟内）的 run 预留 30,000（`IN_FLIGHT_TOKEN_RESERVE`）：run 结束时才记账，不预留的话，同时发起的一批 run 看到的都是它们开始前的余额。
  - **退还**：失败且没有产出版本的 run 不计入次数。
    - 包括：Mike 出错、Mike 出了计划后 Alex 失败、Alex 写到一半失败、超时，以及崩溃后被清理的僵尸。超过 6 分钟仍是 running 的 run 马上就会被清理成这样，所以也不计，不必等清理真正发生。
    - 每个匿名 ID、每个 IP 每天最多退还 3 次（`REFUNDS_PER_DAY`）。不设上限的话，模型服务宕机期间，一个人可以无限次地发起请求。
    - 用户主动停止的 run、产出了版本或回答的 run 照常计数。
    - 退还的只是次数，tokens 照常计入全站预算。
    - 判断只用 runs 表已有的列：`commitVersion` 在同一个 batch 里插入版本，同时把 run 置为 succeeded 并写入 `version_id`，所以“失败且没有产出版本”就是 `status = 'failed' and version_id is null`。
  - 计算在 `lib/ratelimit.ts`（纯函数，前后端共用）。`checkQuota` 先看个人维度：匿名 ID 或 IP 任一用完都返回 `rate_limited`，用同一句文案，不透露是哪一个；再看全站预算，返回 `budget_exceeded`。
  - 严格执行：路由先预检，超限直接返回 429。`repo.startRun` 在一个 batch（Neon HTTP 上是一个事务）里依次执行 `pg_advisory_xact_lock`（所有 run 的创建串行化，锁只在这个 batch 内持有）、清理全站僵尸、`INSERT … SELECT … WHERE <和 checkQuota 相同的条件>`；用户消息只在 run 插入成功时写入。用量子查询和 `getQuotaUsage` 由同一个函数生成，口径一致。并发请求不会超出阈值。
  - 429 的响应体是统一错误格式，文案是“今日体验次数已用完，明天再来吧（每天北京时间 8:00 重置）。”或“今天的全站体验额度已经用完，明天再来吧（每天北京时间 8:00 重置）。”，带 `Retry-After`（距下一个 UTC 零点的秒数），并输出一行 `{"event":"quota","code","route"}` 日志（不含 IP 和匿名 ID）。
  - 前端通过 `GET /api/quota` 在首页和聊天输入框下方显示“今日剩余 N 次”，服务端接受或拒绝 run 请求时刷新一次，run 结束时（包括等待服务端收尾之后）再刷新一次，因为失败的 run 会被退还；用完时显示原因并禁用发送。服务端始终是最终依据。
  - 没有上报用量的调用（停止、超时、出错时中断的调用）按字符估算 tokens：输入加上已收到的输出，每 3 个字符算 1 个 token，向上取整。只有收到第一段输出之后才计入，在第一个 token 之前就失败的调用（例如 401）不计。估算值只记入 runs，消息上显示的仍是模型上报的用量。
- **单次上限**：
  - Alex：`maxOutputTokens = 20000`
  - Mike：`2000`
  - 用户消息：≤ 4000 字
- **API 规范**：所有入参用 zod 校验；错误统一返回 `{ error: { code, message } }`；提供 `error.tsx` 和 `not-found.tsx`。
- **安全要求**：
  - 遵守 iframe 规则（§8.4）和 postMessage 校验（§8.4）。sandbox 的值只在 `PREVIEW_SANDBOX`（`runtime/contract.ts`）定义一份；三项校验加 zod 在 `acceptBridgeEvent`（`runtime/bridge-messages.ts`）里，都有单测。
  - Markdown 不渲染原始 HTML。
  - API key 只在服务端使用，不能出现在日志和 SSE 里。
  - IP 只存哈希。
  - `/dev/*` 在生产环境返回 404。
- **安全响应头**（在 `next.config` 中配置）：`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: SAMEORIGIN`。
- **日志**：每个 run 结束时输出一行结构化日志，包含 runId、projectId、trigger、status、error、耗时、tokens、模型；429 时输出一行 `event: quota`。日志里的错误文本都经过 `redactSecrets`（`lib/redact.ts`）：打码 `sk-…`、`Bearer …` 和数据库连接串，最长 500 字。

---

## §11 测试与验收

**单测（Vitest，必须写）**

- 解析器（含分块模糊测试）、applyChanges、assemble（含 lineMap）、bridge 消息 schema、staticCheck
- mergePlan、上下文构建、slug、限流计算、统一错误格式、归属检查（`findOwnedProject`）
- 发布：权限（非所有者 404、没有版本 400）、slug 冲突重试、“当前版本是否比已发布版本新”
- 导出：vendor 路径改写、zip 内容清单（含 README；README 的需求清单优先用版本快照，没有快照时用当前计划并注明）
- SSE 客户端解析
- orchestrator：用 fake 的 llm 和 repo 测以下场景：create、edit、question、自检后修复、fix 触发；恢复（`lib/versions.ts`）会创建新版本
- 恢复与计划（回归，2026-12-04）：生成 v1 → 修改出 v2（计划多一条需求）→ 恢复到 v1 → 再发一个无关修改。Mike 和 Alex 的上下文里不出现 v1 之后被撤销的需求和对话，有“用户已恢复到 v1”的说明；新版本的 plan 快照和 `projects.plan` 也不含被撤销的需求。另测：被停止或失败的 create、edit 不改计划，也不进入最近的对话；源版本没有快照时按退化规则恢复

**Mock LLM（`MOCK_LLM=1`）**

- Mike 返回固定的 decision。
- Alex 以小块加 20–50ms 延迟流式输出一个固定的记账本应用（3–4 个文件）。
- 用户消息中的关键字可以触发特定场景。只看本轮的用户消息（通过 LLM 接口的 `userMessage` 字段传入，不扫描 prompt），历史消息里的关键字不会再次触发：
  - `[mock:syntax-error]`：第一次输出带语法错误
  - `[mock:runtime-error]`：版本运行时报错
  - `[mock:question]`：Mike 判定为提问

**最终验收**：在线上环境按 §0.1 逐条验证，每条都要有可复现的操作步骤和结果。见 Step 7。
