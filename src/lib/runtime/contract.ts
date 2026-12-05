/**
 * Runtime contract for generated apps (SPEC §8.1).
 *
 * This module is the single source of the contract text and its limits. It is
 * imported by both server code (prompts, orchestrator) and client code
 * (assemble), so it must stay free of server-only imports.
 */

export const ENTRY_FILE = "index.html";

export const ALLOWED_EXTENSIONS = [".html", ".css", ".js", ".json", ".svg", ".md"] as const;

export const MAX_FILES = 12;
export const MAX_FILE_BYTES = 60 * 1024;
export const MAX_TOTAL_BYTES = 300 * 1024;

/**
 * Cap for a generated app's localStorage data, measured as the sum of key and
 * value string lengths. Enforced by the storage shim and again by the parent.
 */
export const MAX_STORAGE_BYTES = 1024 * 1024;

export const VENDOR_SCRIPTS = {
  tailwind: "/vendor/tailwind.js",
  lucide: "/vendor/lucide.js",
  chart: "/vendor/chart.js",
} as const;

/** The only third-party resources a generated app may load. */
export const VENDOR_WHITELIST: readonly string[] = Object.values(VENDOR_SCRIPTS);

/**
 * `sandbox` of every iframe that runs a generated app (SPEC §8.4): the
 * workspace preview and the published page. Never `allow-same-origin` (the
 * code would get this site's origin, its storage and its cookies) and never
 * `allow-top-navigation` (it could navigate the host page away).
 */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups";

const kb = (bytes: number) => `${bytes / 1024}KB`;

export const RUNTIME_CONTRACT_PROMPT = `## 生成应用运行时约束
1. 纯前端静态应用，入口必须是 ${ENTRY_FILE}。不使用构建工具、npm 包或 ES Module（禁止 type="module"、import/export）。
2. 样式写在 .css 文件里，用 <link rel="stylesheet" href="styles.css"> 引入。脚本写在 .js 文件里，在 body 末尾按依赖顺序用 <script src="js/app.js"></script> 引入；多个文件共享全局作用域，建议都挂在 window.App 下。
3. 允许的文件类型：${ALLOWED_EXTENSIONS.join(" ")}。最多 ${MAX_FILES} 个文件，单个文件 ≤ ${kb(MAX_FILE_BYTES)}，总计 ≤ ${kb(MAX_TOTAL_BYTES)}。
4. 只能使用以下第三方库，用根路径引用，不要使用任何外部 CDN：
   - Tailwind CSS v4 浏览器版：<script src="${VENDOR_SCRIPTS.tailwind}"></script>
   - Lucide 图标：<script src="${VENDOR_SCRIPTS.lucide}"></script>。写 <i data-lucide="plus"></i>，每次渲染后调用 lucide.createIcons()
   - Chart.js：<script src="${VENDOR_SCRIPTS.chart}"></script>，全局变量 Chart
5. 多页面用 hash 路由（#/、#/stats），只有一个 ${ENTRY_FILE}，不要使用 <base> 标签。
6. 数据持久化直接用 localStorage，平台会按项目自动保存。key 加上应用前缀，总量不超过 ${MAX_STORAGE_BYTES / (1024 * 1024)}MB。不要使用 IndexedDB、Cookie、sessionStorage。
7. 不要发起网络请求（fetch、XMLHttpRequest、WebSocket），不要引用外部图片和字体。`;
