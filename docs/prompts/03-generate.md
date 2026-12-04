# Step 3：智能体生成主流程

## 背景

这是整个 Demo 的核心，要跑通这条链路：首页一句话 → 创建项目 → Mike 制定计划 → Alex 流式写代码 → 自检，出错时自动修复 → 生成 v1 → 预览可用 → 刷新后一切都在。

这一步同时覆盖笔试要求中的“智能体驱动生成”“可视化展示”和“数据持久化”。

相关章节：SPEC §1、§5、§6、§7、§8.5、§11（mock）。

## 任务

1. **LLM 层** `src/lib/llm/`
   - `provider.ts`：接入 OpenRouter（见 §2.1）。先确认已安装的 `ai` 版本里流式调用、`abortSignal`、usage 的具体用法。
   - `models.ts`：角色到模型的映射。
   - `structured.ts`：结构化输出，以及失败后的退化重试（§5.2）。
   - `mock.ts`：按 §11 实现，3 个关键字都要支持。mock 和真实调用必须走同一套接口。
2. **SSE** `src/lib/sse/`
   - `events.ts`：定义 §6.2 的所有事件类型。
   - `server.ts`：负责发送事件、15 秒心跳、§6.2 要求的响应头。
   - `client.ts`：用 fetch（POST）+ ReadableStream 解析事件，并写单测（覆盖跨 chunk 的情况）。
3. **数据访问** `src/lib/db/repo.ts`：实现 `Repo` 接口，并提供本步需要的查询和写入。
4. **Agent 与编排**
   - Mike、Alex 的 prompt 写在 `src/lib/agents/prompts/`，基于 §5.5，并引用 `RUNTIME_CONTRACT_PROMPT`。
   - 实现 `schemas.ts`、`plan.ts`（mergePlan）、`mike.ts`、`alex.ts`、`orchestrator.ts`，严格按 §5.3 的流程。本步先完成 create 和 question 分支。
   - `context/builder.ts`：按 §5.4 构建上下文。
   - Alex 的输出流经过解析器后转成事件：每个文件对应一个 write_file 步骤（`agent.step`），并发出 `file.delta`、`file.completed`、`agent.delta`。
   - 自检和修复也作为步骤显示，每个 agent 消息都要记录 meta（模型、耗时、tokens）。
5. **API**（按 §6.1，实现本步需要的部分）
   - `POST /api/projects`、`GET /api/projects`、`GET /api/projects/:id`
   - `POST /api/projects/:id/runs`：按 §6.3 处理落库时机、并发冲突（409）、取消、软超时和错误事件。限流先留好调用位置，Step 6 再实现。
6. **前端**（§1.2，只要求功能完整）
   - **首页**：
     - 输入框、4–6 个示例需求、我的项目列表。
     - 创建项目后，把 prompt 存进 `sessionStorage` 的 `atoms:pending:<id>`，然后跳转到工作区。工作区挂载时读取它并自动发起首个 run，读完立即删除，避免刷新后重复触发。
   - **工作区**：
     - 左右两栏，宽度可调整；顶栏显示标题和版本号。
     - 左侧聊天：用户消息、Mike 的计划卡片、Alex 的消息（可折叠的步骤列表、耗时和 tokens）、错误卡片和重试按钮、输入框（运行中显示停止按钮）。
     - 右侧两个 Tab：预览（使用 Step 2 的 PreviewFrame，还没有版本时显示进度文字）、代码（文件列表 + CodeMirror 只读，生成时自动跟随正在写的文件）。
   - `stores/workspace-store.ts`（Zustand）和 `hooks/use-run.ts`（`start` / `stop`）。
7. **测试**
   - orchestrator（fake llm + fake repo）：
     - create 时事件顺序为 Mike → Alex → check → version；
     - question 不产出版本；
     - `[mock:syntax-error]` 会走一次自检修复；
     - 取消时不产出版本。
   - mergePlan 和上下文构建的单测。

## 不要做

- 不做迭代修改、版本列表、发布、限流（分别在后面的 Step 实现）。

## 完成标准

- [ ] `pnpm typecheck && pnpm lint && pnpm test` 通过。
- [ ] `MOCK_LLM=1`：
  - 首页输入需求后进入工作区；
  - Mike 的计划卡片出现；
  - Alex 的文件逐个出现，预览中的记账本可以使用；
  - 刷新页面后消息和预览都还在；
  - 首页的“我的项目”能看到这个项目。
- [ ] 生成过程中点击停止，显示“已停止”，没有产出版本，之后可以继续使用。
- [ ] 真实模型（`MOCK_LLM=0`）：输入“做一个番茄钟，可以设置专注时长，并统计今天完成的番茄数”，生成的应用可以正常使用。
- [ ] push 之后，在线上用真实模型再验证一次。
