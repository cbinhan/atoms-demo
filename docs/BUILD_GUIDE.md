# Atoms Demo 实施指南（精简版 · 配合 Claude Code）

计划只围绕笔试的核心要求展开，共 7 步，每一步都能在线上验证。

## 这套文件

| 文件 | 作用 |
|---|---|
| `CLAUDE.md` | 项目说明与硬性约束，Claude Code 每次启动会自动加载 |
| `docs/SPEC.md` | 详细设计。§0.1 是“笔试要求 → 设计 → Step”的对照表 |
| `docs/prompts/01–07` | 每一步交给 Claude Code 的任务说明 |
| `docs/PROGRESS.md` | 进度日志，由 Claude Code 维护 |
| `.claude/settings.json` | 常用检查命令免确认；禁止读取 `.env` 文件 |

## 7 步总览

| Step | 内容 | 覆盖的笔试要求 | 参考耗时 |
|---|---|---|---|
| 0 | 准备账号与密钥（手动） | — | 1h |
| 1 | 工程骨架与首次上线 | 在线链接、免注册、持久化（数据库） | 1h |
| 2 | 预览运行时：解析、拼装、沙箱、持久化 | 可视化展示、持久化（生成的应用） | 1.5h |
| 3 | 智能体生成主流程 | 智能体驱动生成、可视化展示、初始化流程 | 2.5h |
| 4 | 对话迭代、版本管理、运行错误修复 | 真实交互、核心主流程 | 1.5h |
| 5 | 一键发布为公开应用 | 衍生能力 | 1h |
| 6 | 上线加固（限流、健壮性、小屏可用） | 实际可用而非 PoC | 1h |
| 7 | 验收、文档与提交 | 全部要求的线上验证 | 1h |

总计约 10 小时。笔试要求收到任务后 48 小时内提交，每一步完成后都保证线上可用，随时可以交。

## 每一步的标准操作

1. 在 Claude Code 中输入 `/clear`，开一个新的上下文。
2. 输入 `/plan 执行 docs/prompts/0N-xxx.md`。Claude Code 会先读文件、给出计划，不会改代码。
3. 审阅计划，确认没有超出本步范围、测试覆盖了“完成标准”，然后批准。
4. 实现过程中方向不对就按 `Esc` 打断；偏离太多就用 `/rewind` 回退。
5. 它自测通过后，你按 prompt 末尾的“完成标准”手动验证。有问题直接描述，或用 `Ctrl+V` 粘贴截图（Windows/WSL 用 `Alt+V`）。
6. 确认后让它提交，`git push` 后 Vercel 会自动部署，再到线上验证一遍。

常用命令：`/usage` 看用量；`/model` 切换模型（Step 2、3 逻辑最密集，额度允许的话可以用 Opus）；`claude --continue` 接着上次的会话继续。

## Step 0：准备（手动）

- [ ] **Neon**：
  1. 新建项目，区域选 AWS US East (N. Virginia)。
  2. `main` 分支给线上用，再建一个 `dev` 分支给本地用。
  3. 记下两个分支的连接串。
- [ ] **OpenRouter**：充值 $20 左右，创建 API key 并设置额度上限。要用的模型是 `anthropic/claude-sonnet-5.5`（Alex）和 `anthropic/claude-haiku-5.5`（Mike），开工前到 openrouter.ai/models 确认它们仍然可用。
- [ ] **Vercel、GitHub**：注册好账号；建议安装 `gh` 并执行 `gh auth login`。
- [ ] ~~**自定义域名**~~（**暂不做**，见 SPEC §0.3）：线上先用 `*.vercel.app`。它在国内可能被拦截或限速，所以 README 和提交说明里要写明“部署在 Vercel，国内访问可能需要代理”。
- [ ] **本地环境**：Node 22、git、`corepack enable`（启用 pnpm），然后按官方文档安装 Claude Code：https://code.claude.com/docs/en/quickstart
- [ ] **体验一次 Atoms**（可选）：拿到额度后完整走一遍“描述 → 生成 → 修改 → 看版本 → 发布”，记下你觉得核心的交互。如果和 SPEC §0.2 有出入，开工前告诉 Claude Code 补充进 SPEC。不需要截图。
- [ ] **放置工具包**：新建空目录，放入 `CLAUDE.md`、`docs/`、`.claude/`，执行 `git init`，再运行 `claude`。可以输入 `/context all` 确认 CLAUDE.md 已经加载。

## Step 1–7

| Step | 执行 | 你要手动做的 | 重点验收 |
|---|---|---|---|
| 1 | `/plan 执行 docs/prompts/01-setup-deploy.md` | 1. 填写 `.env.local`：`DATABASE_URL` 用 dev 分支；`IP_HASH_SALT` 可用 `openssl rand -hex 16` 生成；先设 `MOCK_LLM=1`。<br>2. 按 `docs/DEPLOY.md` 在 Vercel 导入仓库、配置生产环境变量、迁移生产库（绑定域名、itdog 检测暂不做，见 SPEC §0.3）。 | 线上 `/api/health` 正常（国内需开代理访问） |
| 2 | `/plan 执行 docs/prompts/02-runtime.md` | — | `/dev/runtime-lab` 中：数据刷新后还在、图表正常、错误能定位到正确的文件和行号 |
| 3 | `/plan 执行 docs/prompts/03-generate.md` | 先用 mock 验证，再把 `MOCK_LLM` 改成 `0` 用真实模型试一次，push 后线上再试一次 | 一句话生成可用的应用；刷新后一切都在 |
| 4 | `/plan 执行 docs/prompts/04-iterate-versions.md` | 按 prompt 里的四轮对话走一遍 | 版本的查看和恢复正确；运行错误能一键修复 |
| 5 | `/plan 执行 docs/prompts/05-publish.md` | 用无痕窗口和另一个浏览器测试 | 公开链接免注册可用；更新发布和下线都正确 |
| 6 | `/plan 执行 docs/prompts/06-harden.md` | 完成后运行 `/security-review`，把发现的问题交给它修 | 限流提示正确；手机上能走完主流程 |
| 7 | `/plan 执行 docs/prompts/07-accept-submit.md` | 1. 线上生成并发布 3 个示例应用。<br>2. 截图放进 `docs/assets/`。<br>3. 复制笔试文档并在标题中写上名字，贴入 `docs/SUBMISSION.md` 的内容，填写线上链接和 GitHub 链接，访问权限设为 public。<br>4. 发给 HR。 | `docs/ACCEPTANCE.md` 中每条要求都在线上验证通过 |

**常见坑**

- **SSE 内容不是逐步出现，而是一次性出来**：说明响应被缓冲了。检查 §6.2 要求的响应头。
- **AI SDK、Next.js 的 API 和预期不一致**：让它先查看已安装版本的类型定义，再动手修改。
- **生成质量不理想**：把具体问题告诉它，让它修改 `src/lib/agents/prompts/` 里的 prompt，而不是去改代码。
- **同一个 bug 反复修不好**：先让它“只分析原因、列出假设，不改代码”；必要时 `/clear` 后只带着问题描述重新开始。

## 如果已经按旧版（17 步）开工

用新版整体替换 `CLAUDE.md`、`docs/`、`.claude/`。已完成的代码可以保留：旧 schema 中多出来的列不影响使用。然后告诉 Claude Code：“对照新版 SPEC 检查现有代码的差异并列给我”，确认后从对应的新 Step 继续。
