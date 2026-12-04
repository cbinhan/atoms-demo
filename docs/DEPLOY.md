# 部署指南（Vercel + Neon + 自定义域名）

本文是线上部署的操作清单。代码推到 GitHub 的 `main` 分支后，Vercel 会自动部署；数据库迁移需要在本地手动执行。

> 所有密钥只填在 Vercel 的环境变量里，或者只存在本地的 `.env.local` 中，**不要提交到仓库**。

---

## 1. 在 Vercel 导入仓库

1. 打开 <https://vercel.com/new>，在 **Import Git Repository** 中选择 GitHub 仓库 `atoms-demo`。第一次使用需要授权 Vercel 访问 GitHub。
2. 检查以下设置，一般会自动识别：
   - **Framework Preset**：Next.js
   - **Root Directory**：`./`
   - **Build / Install Command**：保持默认，会按 `pnpm-lock.yaml` 用 pnpm 执行 `pnpm install` 和 `pnpm build`。
3. 先展开 **Environment Variables**，按下一节填好变量，再点 **Deploy**。
4. 进入 **Settings → General → Node.js Version**，确认版本 ≥ 22（`package.json` 的 `engines` 要求）。

## 2. 生产环境变量

在 Vercel 中进入 **Settings → Environment Variables**，作用范围（Environment）勾选 **Production**。

| 变量 | 生产值 | 从哪里获取 |
|---|---|---|
| `DATABASE_URL` | Neon **默认分支**的连接串 | Neon 控制台 → 项目 → 顶部分支选择默认分支（SPEC 里叫 `main`，本项目实际名为 `production`）→ **Connect** → 打开 **Connection pooling**，复制 `postgresql://…` 连接串 |
| `MOCK_LLM` | `0` | 固定值。线上使用真实模型 |
| `OPENROUTER_API_KEY` | `sk-or-…` | <https://openrouter.ai/keys> 新建一个 key，并设置额度上限。`MOCK_LLM=0` 时必填，缺了会导致所有依赖环境变量的接口（包括 `/api/health`）报错 |
| `IP_HASH_SALT` | 32 位十六进制随机串 | 本地执行 `openssl rand -hex 16` 生成，**不要和本地 `.env.local` 共用** |
| `APP_URL` | `https://<你的域名>` | 绑定自定义域名之前，可以先填 Vercel 分配的 `https://<项目名>.vercel.app`，绑定后再改 |

下面这些变量可以不填，默认值见 `.env.example` 或 SPEC §2.3：

`LLM_BASE_URL`、`MODEL_ENGINEER`、`MODEL_PLANNER`、`RATE_LIMIT_RUNS_PER_DAY`、`RATE_LIMIT_RUNS_PER_IP_PER_DAY`、`GLOBAL_DAILY_TOKEN_BUDGET`

> 修改环境变量后，需要到 **Deployments → 最新一次部署 → ⋯ → Redeploy** 才会生效。
>
> 可选：如果希望 Preview 部署不碰生产库，在 Preview 作用范围单独设置 `DATABASE_URL`，填 Neon `dev` 分支的连接串。

## 3. 迁移生产数据库

在本地项目根目录执行，连接串换成上一节的生产连接串：

```bash
DATABASE_URL="<production 分支连接串>" pnpm db:migrate
```

- 命令行里传入的 `DATABASE_URL` 优先于 `.env.local`，所以这条命令一定会作用到生产库。
- 不带前缀直接执行 `pnpm db:migrate`，作用的是 `.env.local` 里的 dev 分支。
- 以后每次新增迁移文件（`drizzle/` 目录），都要在 push 前后对生产库再执行一次。
- 如果 pooled 连接串迁移报错，改用 Neon **Connect** 中关闭 Connection pooling 后得到的直连串。

## 4. 验证 Vercel 默认域名

部署完成后打开：

- `https://<项目名>.vercel.app/`：显示 “Atoms Demo · 建设中”。
- `https://<项目名>.vercel.app/api/health`：返回 `{"ok":true,"db":"ok","time":"…"}`。
- 浏览器 DevTools → Application → Cookies：能看到 `atoms_aid`，带有 `HttpOnly`、`Secure`、`SameSite=Lax`。

## 5. 绑定自定义域名

**为什么要绑**：`*.vercel.app` 在国内可能被 DNS 污染、拦截或限速，而评审很可能在国内访问。自定义域名可以绕开这些问题。

1. 在任意注册商（阿里云、腾讯云、Cloudflare、Namecheap 等）买一个便宜的 `.com` 域名。
2. Vercel → 项目 → **Settings → Domains → Add**，输入域名，例如 `atoms-demo.com` 或子域名 `app.example.com`。
3. Vercel 会显示需要添加的 DNS 记录。**以页面显示的值为准**：根域名一般是 **A 记录**，子域名一般是 **CNAME 记录**。
4. 到域名注册商的 DNS 管理里添加这些记录，等待 Vercel 显示 **Valid Configuration**。HTTPS 证书会自动签发。
5. 把 `APP_URL` 改成 `https://<你的域名>`，然后 Redeploy。
6. 回到 `docs/PROGRESS.md` 和 `README.md`，填上线上地址。

## 6. 用 itdog 检查国内访问

1. 打开 <https://www.itdog.cn/http/>，输入 `https://<你的域名>/api/health` 并开始测试。
2. 期望大部分国内节点返回 **200**，响应时间在可接受范围内（几百毫秒到 2 秒）。
3. 可以用同样的方法测一下 `https://<项目名>.vercel.app/api/health` 作对比。如果 vercel.app 地址大面积失败而自定义域名正常，说明绑定域名是必要的。
4. 如果自定义域名也大面积失败，先用 <https://www.itdog.cn/dns/> 检查 DNS 解析是否已经生效。

## 7. 日常发布流程

1. 本地完成修改，确认 `pnpm typecheck && pnpm lint && pnpm test` 通过。
2. 如果有新的迁移，执行 `DATABASE_URL="<production 分支连接串>" pnpm db:migrate`。
3. `git push`，Vercel 会自动构建并部署 `main` 分支。
4. 打开线上 `/api/health` 和本次改动的页面，确认正常。

## 排错

| 现象 | 处理 |
|---|---|
| `/api/health` 返回 503 `{"ok":false,"db":"error"}` | 到 Vercel → **Logs** 查看 `[health]` 日志：`Invalid environment variables: …` 表示列出的变量缺失或格式不对，检查第 2 节；`NeonDbError` 等错误表示连接串不对或 Neon 计算实例异常。改完后 Redeploy |
| 安装依赖失败，提示 pnpm 版本或 lockfile 不兼容 | 项目在 `package.json` 中声明了 `packageManager: pnpm@12.26.0`。在环境变量里加上 `ENABLE_EXPERIMENTAL_COREPACK=1`（作用范围选全部）后 Redeploy |
| 构建时报 Node 版本过低 | Settings → General → Node.js Version 改为 22 或更高 |
| 国内打不开 | 检查是否绑定了自定义域名、DNS 是否生效，再用 itdog 复测 |
