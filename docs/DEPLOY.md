# 部署指南（Vercel + Neon）

本文是线上部署的操作清单。代码推到 GitHub 的 `main` 分支后，Vercel 会自动部署；数据库迁移需要在本地手动执行。

> 所有密钥只填在 Vercel 的环境变量里，或者只存在本地的 `.env.local` 中，**不要提交到仓库**。

> **线上只使用 Vercel 默认域名，国内访问可能需要代理。** 当前线上地址：https://atoms-demo-alpha.vercel.app
>
> 绑定自定义域名和 itdog 检测**暂不做**。原因：评审方会用代理访问，`*.vercel.app` 在代理下可以正常打开（详见 SPEC §0.3）。操作方法保留在文末附录，以后需要时再用。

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
| `APP_URL` | `https://<项目名>.vercel.app` | Vercel 项目首页显示的 Production 域名 |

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
- 已有的迁移：`0000`（四张表）、`0001`（Step 3：`runs` 表的部分唯一索引，保证一个项目同时只有一个 running 的 run）。`0001` 建议在 push Step 3 的代码之前执行；没执行时功能照常，只是并发保护不生效。
- 如果 pooled 连接串迁移报错，改用 Neon **Connect** 中关闭 Connection pooling 后得到的直连串。

## 4. 验证线上地址

在国内需要先开启代理，然后打开：

- `https://<项目名>.vercel.app/`：显示首页（输入框、示例需求、我的项目）。
- `https://<项目名>.vercel.app/api/health`：返回 `{"ok":true,"db":"ok","time":"…"}`。
- 浏览器 DevTools → Application → Cookies：能看到 `atoms_aid`，带有 `HttpOnly`、`Secure`、`SameSite=Lax`。

验证通过后，把线上地址填进 `README.md` 和 `docs/PROGRESS.md`。

## 5. 日常发布流程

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
| 构建报错，提到 `vercel.json` 的 `functions` 没有匹配到函数 | `vercel.json` 里给 runs 路由开启了请求取消（`supportsCancellation`），键是源文件路径的 glob。按报错调整这个键，或者先删掉这一项恢复部署（删掉后线上点“停止”不会中止服务端的生成） |
| 线上点“停止”后，过一会儿仍然出现了新版本 | 请求取消没有生效：检查 `vercel.json` 是否随代码一起部署、键是否匹配 `src/app/api/projects/[id]/runs/route.ts` |
| 国内打不开 | 已知限制：`*.vercel.app` 在国内可能被拦截或限速，开启代理后再访问。开了代理仍然打不开，再按上面几行排查 |

---

## 附录：绑定自定义域名与 itdog 检测（暂不做）

> 当前**不执行**本附录，后续 Step 的验收也不检查这两项。原因：评审方会用代理访问，线上使用 `*.vercel.app` 并在 README 注明“部署在 Vercel，国内访问可能需要代理”即可；itdog 检测是为了确认自定义域名在国内能访问，不绑域名就没有意义（详见 SPEC §0.3）。以后决定要做时，按下面的步骤操作，并同步修改 SPEC §0.3。

**绑定自定义域名**（`*.vercel.app` 在国内可能被 DNS 污染、拦截或限速，自定义域名可以绕开）：

1. 在任意注册商（阿里云、腾讯云、Cloudflare、Namecheap 等）买一个便宜的 `.com` 域名。
2. Vercel → 项目 → **Settings → Domains → Add**，输入域名，例如 `atoms-demo.com` 或子域名 `app.example.com`。
3. Vercel 会显示需要添加的 DNS 记录。**以页面显示的值为准**：根域名一般是 **A 记录**，子域名一般是 **CNAME 记录**。
4. 到域名注册商的 DNS 管理里添加这些记录，等待 Vercel 显示 **Valid Configuration**。HTTPS 证书会自动签发。
5. 把 `APP_URL` 改成 `https://<你的域名>`，然后 Redeploy。

**用 itdog 检查国内访问**：

1. 打开 <https://www.itdog.cn/http/>，输入 `https://<你的域名>/api/health` 并开始测试。
2. 期望大部分国内节点返回 **200**，响应时间在几百毫秒到 2 秒之间。
3. 如果大面积失败，先用 <https://www.itdog.cn/dns/> 检查 DNS 解析是否已经生效。
