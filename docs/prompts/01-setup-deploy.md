# Step 1：工程骨架与首次上线

## 背景

目录里已经有 `CLAUDE.md`、`docs/`、`.claude/`。这一步要搭好工程骨架，并且把应用部署上线：从一开始就有可测试的在线链接，后面每一步都能在线上验证。
相关章节：SPEC §2（技术栈、目录、环境变量）、§3（数据模型）、§4（匿名身份）、§10（安全头）。

## 任务

1. **初始化 Next.js**：使用最新稳定版，配置 pnpm、TypeScript strict、Tailwind、ESLint、App Router、`src/` 目录、`@/*` 别名。
   - 目录不是空的，`create-next-app` 可能会拒绝。可以先在临时子目录里生成，再把文件移上来。不要覆盖已有的文件。
2. **package.json 脚本**：`dev`、`build`、`start`、`lint`、`typecheck`（`tsc --noEmit`）、`test`（`vitest run`）。
   - 配置 Vitest，`src/lib` 下的测试使用 node 环境。
   - 写一个示例测试，确认测试能跑起来。
3. **shadcn/ui**：安装以下基础组件：button、input、textarea、tabs、popover、dialog、badge、scroll-area、skeleton、sonner、resizable。另外装上 lucide-react。
4. **环境变量**：
   - `src/lib/env.ts`：按 §2.3 用 zod 校验，并加上 `import "server-only"`。
   - 生成 `.env.example`。
   - `.gitignore` 中包含 `.env*.local`、`.vercel`。
5. **数据库**：
   - 用 Drizzle + Neon（neon-http）定义 §3 中的四张表，包括索引、唯一约束和级联删除。
   - 准备 `drizzle.config.ts`，以及 `db:generate`、`db:migrate` 两个脚本。
   - 生成第一份迁移。
6. **匿名身份**：
   - 用 middleware 实现 §4 中的 `atoms_aid` cookie（新版 Next.js 中 middleware 可能叫 proxy，以已安装版本为准）。
   - `src/lib/identity.ts` 提供 `getOwnerId()` 和 `getIpHash(request)`。
7. **健康检查**：`GET /api/health` 实际执行一次 `select 1`，返回 `{ ok, db, time }`。
8. **安全头**：在 `next.config` 中加上 §10 列出的安全响应头。
9. **占位首页**：只显示产品名和“建设中”。
10. **提交**：`git init`，完成第一次提交。
11. **上线**：
    - 如果我已经登录 `gh` CLI，先问我仓库名，再执行 `gh repo create <name> --public --source=. --push`。
    - 编写 `docs/DEPLOY.md`，内容包括：
      - 在 Vercel 导入仓库；
      - 生产环境变量的清单和每个变量的来源（`DATABASE_URL` 用 Neon main 分支，`MOCK_LLM=0`）；
      - 生产库迁移命令：`DATABASE_URL="<main 分支连接串>" pnpm db:migrate`；
      - ~~绑定自定义域名的方法，以及原因（`*.vercel.app` 在国内可能被拦截或限速）；~~
      - ~~用 itdog.cn 检查国内能否访问。~~
      - （以上两项已改为暂不做，见 SPEC §0.3；DEPLOY.md 中保留为附录。README 注明“部署在 Vercel，国内访问需要代理”。）
    - README 先写一句项目介绍，再写“线上地址：待补充”。

## 不要做

- 任何业务页面和业务 API。
- 不要替我在 Vercel 网页上操作；不要把任何密钥写进仓库。

## 完成标准

- [ ] `pnpm typecheck && pnpm lint && pnpm test` 通过，`pnpm build` 成功。
- [ ] 我填好 `.env.local` 后，`pnpm db:migrate` 能成功执行，本地 `/api/health` 返回 `db: "ok"`，浏览器中能看到 `atoms_aid` cookie。
- [ ] 我按 `docs/DEPLOY.md` 操作后，线上地址能打开，线上 `/api/health` 正常。
- [ ] 告诉我 `.env.local` 需要填哪些变量，以及每个变量从哪里获取。
