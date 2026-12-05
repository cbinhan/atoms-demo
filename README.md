# Atoms Demo

一个“迷你 Atoms”。用一句话描述想要的应用，由两个 AI 智能体协作完成：Mike（Team Leader）制定计划，Alex（工程师）写出可以直接使用的前端应用。之后可以对话迭代、管理版本，并一键发布成免注册的公开链接。

- **线上地址**：https://atoms-demo-alpha.vercel.app （部署在 Vercel，国内访问可能需要代理）
- **GitHub**：https://github.com/cbinhan/atoms-demo
- **示例作品**：都在线上用真实模型生成并发布，打开即可使用，不需要注册。

| 作品 | 类型 | 公开链接 |
|---|---|---|
| 番茄钟 | 工具 | https://atoms-demo-alpha.vercel.app/p/app-0xnkfa |
| 记忆翻牌 | 游戏 | https://atoms-demo-alpha.vercel.app/p/app-ce0m98 |
| 个人支出看板 | 数据看板 | https://atoms-demo-alpha.vercel.app/p/app-stlu6a |

| 首页 | 工作区 | 公开页 |
|---|---|---|
| ![首页](docs/assets/home.png) | ![工作区](docs/assets/workspace.png) | ![公开页](docs/assets/published.png) |

## 评审体验路径（3 步，约 3 分钟）

1. **点一个示例生成**：打开首页，点示例“做一个番茄钟…”，再点“开始生成”。
   - 左侧先出现 Mike 的计划卡片，然后 Alex 逐个写文件。切到“代码”Tab 能看到文件逐个出现。
   - 约 1 分钟后出现 v1，“预览”里是可以操作的应用。
2. **说一句修改**：例如“把主色改成绿色”。
   - Mike 判断这是修改，Alex 只改相关文件，得到 v2。
   - 如果只是提问（例如“数据存在哪里？”），Mike 直接回答，不产出版本。
3. **发布后用无痕窗口打开**：点顶栏“发布”→“复制链接”，在无痕窗口打开。
   - 不需要登录就能使用。在里面录入的数据，刷新后还在。
   - 无痕窗口打开工作区地址（`/project/…`）时，会显示“仅创建者可见”。

每个浏览器每天可以发起 20 次生成（北京时间 8:00 重置），输入框下方显示剩余次数。

## 核心要求对照

引用 [SPEC §0.1](docs/SPEC.md)，最后一列是完成情况。逐行的线上操作步骤和实际结果见 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)。

| 笔试要求 | 本项目的做法 | 完成情况 |
|---|---|---|
| 以智能体驱动的方式生成代码（应用） | Mike（Team Leader）理解需求、制定计划并交给 Alex（工程师）。Alex 流式写出多文件前端应用，自检发现问题时自动修复一轮 | ✅ 线上验证通过。自动修复一轮在线上没有被触发（真实模型的输出都一次通过了自检），这条路径用 mock 和单测验证 |
| 生成的应用以可视化网页展示 | 沙箱 iframe 实时预览，可直接操作；同时可查看生成的代码 | ✅ 线上验证通过 |
| 具备真实交互（而非纯静态展示） | 对话驱动生成与修改、停止、版本恢复、一键修复、发布；生成的应用本身也能操作 | ✅ 线上验证通过 |
| 具备数据持久化 | 平台数据（项目、对话、版本）存 Neon Postgres；生成应用自己用 localStorage 存的数据，由平台按项目自动保存 | ✅ 线上验证通过 |
| 基本使用流程（初始化 / 核心主流程） | 首页一句话创建项目 → 生成 v1 → 对话迭代出 v2、v3 → 查看或恢复历史版本 | ✅ 线上验证通过。验收中发现“恢复后被撤销的修改又回来了”，已修复并重测通过 |
| 至少一个延展或衍生能力 | 一键发布为公开链接 `/p/<slug>`，任何人免注册使用，可更新、可下线；导出代码 ZIP（原始文件 + 用到的第三方库，解压后双击 index.html 即可离线使用）；运行错误一键修复 | ✅ 三项都已实现并在线上验证。导出在 Chrome、Safari 里都能用 |
| 可测试的在线链接，无需注册 | Vercel 默认域名（`*.vercel.app`，国内访问可能需要代理）；匿名 cookie 识别身份 | ✅ 线上验证通过，桌面和手机都走通了 |
| 实际可用的功能，而不是 PoC | 限流与预算保护、出错可恢复、用真实模型生成并发布的示例应用 | ✅ 线上用完 20 次后正确提示重置时间。全站 token 预算没有在线上耗尽，由单测和本地实测覆盖 |

## 架构

```mermaid
flowchart LR
  subgraph Browser["浏览器"]
    WS["工作区 /project/[id]<br/>聊天 · 预览 · 代码 · 版本"]
    Pub["公开页 /p/[slug]"]
    Frame["沙箱 iframe（srcdoc）<br/>bridge + storage shim"]
    LS[("localStorage<br/>atoms:appdata:scope")]
  end
  subgraph Vercel["Vercel · Next.js"]
    API["API 路由<br/>项目 · 版本 · 恢复 · 发布 · 额度"]
    Runs["runs 路由（SSE）"]
    Orch["orchestrator<br/>Mike → Alex → 自检 → 修复一轮"]
    Ctx["context builder"]
    Render["公开页渲染"]
    Vendor["白名单库 /vendor<br/>Tailwind · Lucide · Chart.js"]
  end
  OR["OpenRouter<br/>Mike：Haiku 5.5<br/>Alex：Sonnet 5.5"]
  DB[("Neon Postgres<br/>projects · messages<br/>versions · runs")]

  WS -->|REST| API
  WS -->|SSE| Runs
  Runs --> Orch
  Orch --> Ctx
  Orch --> OR
  Orch --> DB
  API --> DB
  Render --> DB
  Render --> Pub
  WS -->|拼装 HTML| Frame
  Pub -->|拼装 HTML| Frame
  Frame -->|postMessage：数据写入、运行错误| WS
  Frame -->|加载白名单库| Vendor
  WS --> LS
  Pub --> LS
```

一次 run（生成或修改）的时序：

```mermaid
sequenceDiagram
  participant B as 浏览器
  participant R as runs 路由
  participant O as orchestrator
  participant M as Mike（Haiku）
  participant A as Alex（Sonnet）
  participant D as Neon
  B->>R: POST /api/projects/[id]/runs
  R->>R: zod 校验、项目归属、额度预检
  R->>D: startRun：加锁，按额度条件插入 run 和用户消息
  R-->>B: SSE 开始（run.started）
  R->>O: executeRun
  O->>D: 读取消息和当前版本
  O->>M: 计划、文件清单、最近对话、本轮消息
  M-->>O: MikeDecision（create / edit / question）
  O-->>B: agent.completed（计划卡片或回答）
  alt 提问
    O->>D: run 记为成功，不产出版本
  else 生成或修改
    O->>A: 计划、文件全文、最近对话、本轮任务
    loop 流式输出
      A-->>O: 文件协议文本
      O-->>B: file.delta 和 file.completed
    end
    O->>O: applyChanges，staticCheck（acorn）
    opt 自检发现错误
      O->>A: 修复一轮
      A-->>O: 修改后的文件
    end
    O->>D: commitVersion：版本和计划快照、当前版本、消息、run 终态，一个 batch 写入
    O-->>B: version.created
  end
  O-->>B: run.completed
  B->>B: 用新文件重新拼装预览
```

**Agent 编排**
- `orchestrator` 通过依赖注入接收 `llm`、`repo`、`emit`，同一套代码可以跑真实模型和数据库，也可以跑测试替身。
- Mike 用结构化输出（zod schema）判断本轮是生成、修改还是提问，给出需求清单、文件规划，以及写给 Alex 的 brief。
- Alex 用 XML 风格的文件协议流式输出，服务端边收边解析，逐个文件推给前端。
- 写完后在当前版本的文件上合并，再做静态自检：用 acorn 解析 JS，检查 CSS 和文件引用。有错误时让 Alex 修复一轮。
- 版本、计划快照、消息和 run 终态在一个 batch 里提交，要么都写入，要么都不写。
- 模型上下文只由 `context/builder.ts` 构建，不交完整聊天记录，只给计划、文件、最近 3 轮摘要和本轮任务。

**预览运行时**
- 生成的应用是纯静态的 HTML、CSS、JS。浏览器把文件拼装成一份 HTML，放进 `srcdoc` 沙箱 iframe，不需要构建，也不需要容器。
- 注入的 bridge 脚本负责两件事：
  - 把运行错误按“文件:行号”报给父页面，显示在预览下方的问题条里，点一下即可让 Alex 修复。
  - 提供 localStorage shim。
- 第三方库只能用站内 `/vendor/` 下的 Tailwind、Lucide、Chart.js。

**持久化**
- 平台数据（项目、消息、版本、run）存在 Neon Postgres。版本只增不删，恢复就是把旧版本（文件和计划）复制成一个新版本。
- 生成应用写入 localStorage 的数据，经 bridge 交给父页面，存在父页面自己的 `atoms:appdata:<projectId>` 里；公开页的作用域是 `pub:<slug>`，每个访客各存一份。
- 用户身份是匿名 cookie `atoms_aid`，所以同一个浏览器重开后，项目还在。

代码结构（详见 [SPEC §2.2](docs/SPEC.md)）：

| 目录 | 内容 |
|---|---|
| `src/lib/agents/` | orchestrator、Mike、Alex、计划合并 |
| `src/lib/context/` | 上下文构建 |
| `src/lib/protocol/` | 文件协议的流式解析和合并 |
| `src/lib/runtime/` | 运行时契约、HTML 拼装、bridge、静态自检 |
| `src/lib/sse/` | SSE 事件类型，前后端共用 |
| `src/lib/db/` | Drizzle schema 和 repo |
| `src/app/` | 页面和 API 路由 |

## 关键取舍

**1. 静态运行时，而不是 WebContainer 或 E2B**

- 笔试要求的核心是智能体驱动的生成和迭代。纯前端静态应用已经能做出可以真实操作、带数据持久化的应用。
- 静态运行时的好处：
  - 版本一生成就能预览，没有启动和安装依赖的等待；
  - 预览和发布都不产生运行成本，发布就是把某个版本的文件交给浏览器；
  - 安全边界简单，只是一个不带 `allow-same-origin` 的沙箱 iframe。
- 另外两种方案的代价：
  - WebContainer 要在浏览器里跑 Node 和 npm 安装，还要求页面开启跨源隔离；
  - E2B 每次预览都要启动一台云端沙箱，多一个外部服务和按用量的费用。
- 代价：不能生成需要 npm 或构建工具的工程（例如 React/Vite），这已列入 [SPEC §0.3](docs/SPEC.md) 的“明确不做”，也是后续规划的第 3 项。

**2. 沙箱不开 `allow-same-origin`，用 storage shim 解决持久化**

- 生成的代码不可信。同时开 `allow-scripts` 和 `allow-same-origin` 的话，iframe 里的脚本和父页面同源，可以读写平台的 cookie 和存储，甚至移除自己的 sandbox。所以 sandbox 只开 `allow-scripts allow-forms allow-modals allow-popups`。
- 不同源的代价是：iframe 里访问原生 localStorage 会抛出 `SecurityError`（已在 Chrome 里实测）。解决办法是 bridge 在应用脚本运行前替换 `window.localStorage`：
  1. 用父页面传入的初始数据填充一个内存存储；
  2. 写入经过防抖，用 postMessage 发给父页面；
  3. 父页面同时校验 `event.source`、`event.origin === "null"` 和 `__atoms === 1`，再用 zod 校验内容，然后存进自己的 localStorage。
- 效果：生成的应用照常使用 localStorage，刷新后数据还在。数据只在当前浏览器里，不跨设备。

**3. Alex 用 XML 风格的协议，而不是 JSON**

- Alex 的输出主要是完整的代码文件。放进 JSON 的话，每个引号和换行都要转义，模型容易出错；而且 JSON 要等整段结束才好解析，没法边写边看。
- `<file path="…">原始代码</file>` 里的代码不需要转义，服务端可以增量解析，前端能看到文件逐个写出。
- 输出被截断时，已经完整的文件照常可用，被截断的文件会被标记出来交给修复轮。
- 代价是要自己写一个增量解析器。它有分块模糊测试：同一段输入，不管怎么切块，解析结果都必须一致。
- Mike 的输出小而结构化，所以用的是 JSON（zod 结构化输出）。

**4. 只设两个 agent**

- 单页静态应用的生成，需要的分工只有两步：
  - 理解需求、制定计划，由 Mike 负责，用便宜、快速的 Haiku，一次约 4 秒；
  - 写代码，由 Alex 负责，用 Sonnet，生成第一版约 1 分钟。
- 再加产品经理、架构师等角色，每次 run 会多出一轮调用的延迟和 tokens，但对这类应用的结果帮助不大。
- 自检不用 LLM，用确定性的语法和引用检查，又快又可靠。
- “计划 + brief”的交接已经体现了团队协作的流程。

**5. Neon，而不是 Supabase**

- 这个项目只需要 Postgres，不需要 Supabase 的认证和存储。
- Supabase 的免费项目闲置一周会被暂停，评审可能在提交几天后才打开链接，那时页面会因为数据库暂停而不能用。
- Neon 免费版闲置时把计算缩到零，下一次查询时自动恢复，不需要人工介入。
- Neon 的分支正好用来隔离开发库（`dev`）和生产库（`production`）。
- `neon-http` 驱动按请求走 HTTP，适合 Vercel 的 serverless 函数。

## 本地运行

需要 Node ≥ 22 和 pnpm 12。

```bash
pnpm install
cp .env.example .env.local   # 填写 DATABASE_URL 和 IP_HASH_SALT
pnpm db:migrate              # 对 .env.local 里的数据库执行迁移
pnpm dev                     # http://localhost:3000
```

环境变量（[SPEC §2.3](docs/SPEC.md)，由 `src/lib/env.ts` 用 zod 校验，只在服务端读取）：

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `DATABASE_URL` | 是 | | Postgres 连接串（本项目用 Neon） |
| `IP_HASH_SALT` | 是 | | IP 哈希的盐，例如 `openssl rand -hex 16` |
| `OPENROUTER_API_KEY` | `MOCK_LLM≠1` 时必填 | | |
| `MOCK_LLM` | 否 | `0` | 设为 `1` 时用本地 mock，不调用真实模型 |
| `MODEL_PLANNER` / `MODEL_ENGINEER` | 否 | `anthropic/claude-haiku-5.5` / `anthropic/claude-sonnet-5.5` | Mike 和 Alex 用的模型 |
| `LLM_BASE_URL` | 否 | `https://openrouter.ai/api/v1` | |
| `APP_URL` | 否 | `http://localhost:3000` | |
| `RATE_LIMIT_RUNS_PER_DAY` | 否 | `20` | 每个匿名 ID 每天的 run 数 |
| `RATE_LIMIT_RUNS_PER_IP_PER_DAY` | 否 | `100` | 每个 IP 每天的 run 数 |
| `GLOBAL_DAILY_TOKEN_BUDGET` | 否 | `3000000` | 全站每天的 token 上限 |

**Mock 模式**（`MOCK_LLM=1`）：不调用模型，也不需要 key。Mike 返回固定的计划，Alex 流式写出一个固定的记账本应用。在消息里加入关键字可以触发特定场景：

- `[mock:syntax-error]`：第一次输出带语法错误，演示自检和修复轮；
- `[mock:runtime-error]`：生成的应用运行时报错，演示问题条和一键修复；
- `[mock:question]`：Mike 判定为提问。

**测试与检查**：

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

- `pnpm test` 是 Vitest 单测，共 43 个文件、710 个用例。覆盖：
  - 文件协议解析（含分块模糊测试）、合并、HTML 拼装、bridge 消息校验、静态自检；
  - 计划合并、上下文构建；
  - orchestrator 的各种场景（生成、修改、提问、自检修复、修复 run、停止、超时、恢复后的回归）；
  - 限流计算、发布、导出等。
- 没有 E2E 测试和 CI（[SPEC §0.3](docs/SPEC.md)）。界面和线上流程按 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 人工验收。
- `pnpm vendor` 从 node_modules 重新复制 `public/vendor/` 下的白名单库。部署步骤见 [docs/DEPLOY.md](docs/DEPLOY.md)。

## 已知问题

- **计划里的需求只能追加，不能删除或替换。**
  - 先说“改成绿色”、再说“改回红色”，两条需求会同时留在计划里；说“去掉某个功能”，原来那条需求也还在。
  - Alex 被要求保留计划里的需求，所以可能出现自相矛盾的要求。
  - 恢复旧版本不受影响：恢复时计划会一起回退。
- **迁移 0002（2026-12-05）之前创建的版本大多没有计划快照。** 迁移只给当时每个项目的当前版本回填了快照；恢复其他旧版本时沿用当前计划，只同步文件列表。之后创建的版本都有快照。
- **生成应用的数据只存在当前浏览器里。** 换设备或清除浏览器数据后从初始状态开始；公开链接的每个访客各有一份，互不相通。
- **只支持纯前端静态应用**，不支持 npm 工程和后端接口。
- **自检后的自动修复轮在线上没有被触发过**：真实模型的输出都一次通过了自检。这条路径用 mock 和单测验证。
- **不存在的公开链接 `/p/<slug>` 显示 404 页面，但 HTTP 状态码是 200**（带 `noindex`）。这是 Next.js 开启 cacheComponents 后的限制，原因见 [SPEC §9](docs/SPEC.md)。
- **线上地址是 Vercel 默认域名，国内访问可能需要代理。** 没有绑定自定义域名（[SPEC §0.3](docs/SPEC.md)）。

## 后续规划

在下面 5 项之前，先修已知问题里的“需求只能追加”：让 Mike 能指明要删除或替换的需求。改动小（Mike 的输出加一个字段，合并计划时删除对应需求），而且直接影响对话迭代的正确性。

判断优先级时看三点：对核心流程（生成 → 迭代 → 发布）的提升有多大；能复用多少现有能力；成本和风险有多高。

1. **运行错误自动修复。**
   - 现在预览报错后要点一下“让 Alex 修复”。bridge 已经能把错误定位到“文件:行号”，修复 run 也已就绪，改成新版本出现运行错误时自动修一次，改动很小。
   - 好处是直接提高“一次生成就能用”的比例。
   - 风险是循环修复和次数消耗，所以每个版本最多自动修一次，计入次数。
2. **Discover 广场和 Remix。**
   - 发布已经产出了可公开访问的静态版本，“Remix”就是把某个版本的文件和计划复制成自己的新项目，和现有的恢复逻辑几乎一样。
   - 这能形成“看到作品 → 改成自己的”的增长闭环。
   - 前提是要有公开内容的审核和下架机制，所以排第二。
3. **用 WebContainer 支持 npm 工程。**
   - 能力跃升最大，可以生成 React/Vite 工程。
   - 但要新增一套运行时和构建步骤，工作区要开启跨源隔离，预览变慢，发布还需要构建和托管产物。
   - 成本和风险都高，放在前两项便宜的改进之后。
4. **更多 agent 角色。**
   - 对单页静态应用帮助有限。等支持了多页面、npm 工程或后端之后，任务变大，架构师、测试等角色才有价值。
   - 加之前要先有一套生成质量评测，用数据证明多一个角色确实更好，而不是只多了延迟和 tokens。
5. **生成应用的云端共享数据。**
   - 让访客之间共享数据（例如留言板），要给每个生成的应用提供后端存储、身份和配额，并防止滥用。
   - 安全面最大，放在最后。

## AI 协作方式

本项目用 Claude Code 开发，采用“规格驱动 + 分步 prompt”的方式。这些文件都在仓库里：

- [`CLAUDE.md`](CLAUDE.md)：项目背景、技术栈、硬性约束（例如 iframe 不加 `allow-same-origin`、API key 只在服务端使用、上下文只能经 builder 构建），以及每个 Step 的工作流程。
- [`docs/SPEC.md`](docs/SPEC.md)：详细设计，是唯一的事实来源，按 § 编号引用。设计有变动时先改 SPEC，再改代码。
- [`docs/prompts/`](docs/prompts/)：7 个 Step 的任务说明。从工程骨架、预览运行时、生成主流程、对话迭代与版本、发布与导出、上线加固，一直到验收与提交。
- [`docs/PROGRESS.md`](docs/PROGRESS.md)：每个 Step 做了什么、和 SPEC 的差异及原因、已知问题、验证结果。
- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md)：线上验收报告。

每个 Step 的流程：

1. Claude 读当前 Step 的 prompt 和相关 SPEC 章节，先给出计划。
2. 开发者确认关键决策后，Claude 再实现，同时写单测。
3. `typecheck`、`lint`、`test` 全部通过后，更新 PROGRESS，按 Conventional Commits 提交。

真实模型的调用、线上验证、生产数据库迁移和环境变量配置都由开发者确认或执行。

一个例子：线上验收时发现，恢复旧版本之后，被撤销的修改在后续版本里又回来了。处理过程是：

1. 用测试替身按验收顺序重放，取出模型实际收到的上下文，确认原因（恢复没有回退计划）；
2. 先改 SPEC，开发者确认后再改代码；
3. 补上能复现这个问题的回归测试；
4. 开发者执行生产库迁移后上线，再用新项目重测通过。

完整记录在 PROGRESS 的 Step 7 和 ACCEPTANCE 的第 5 节。
