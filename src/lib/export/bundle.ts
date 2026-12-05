import type { ProjectPlan } from "@/lib/agents/schemas";
import { ENTRY_FILE, VENDOR_SCRIPTS } from "@/lib/runtime/contract";
import { slugBase } from "@/lib/slug";

import { rewriteHtmlRefs } from "./vendor-paths";

/**
 * What goes into an exported zip (SPEC §9), as a pure function: the version's
 * own files with their references made relative, the libraries they use,
 * and a README. `zip.ts` packs it.
 */

export type ExportInput = {
  title: string;
  /** The project's slug if it was ever published; else the name comes from the title. */
  slug: string | null;
  version: { number: number; summary: string };
  /** What the README lists as requirements; see `pickRequirements`. */
  requirements: ExportRequirements;
  files: Readonly<Record<string, string>>;
  now: Date;
  /** Where the app was made, e.g. "https://atoms-demo-alpha.vercel.app". */
  siteUrl: string;
};

export type ExportBundle = {
  /** The zip's name without ".zip"; also the folder that holds everything. */
  name: string;
  zipName: string;
  /** Text files by path inside the folder: the app's files and the README. */
  files: Record<string, string>;
  /** Libraries by path inside the folder → the URL to fetch them from. */
  vendor: Record<string, string>;
  readmePath: string;
};

export type ExportRequirements = {
  items: readonly string[];
  /** True when the version has no plan of its own and these are the project's current ones. */
  fromCurrentPlan: boolean;
};

/**
 * The version's own requirements, from its plan snapshot (SPEC §9). A version
 * stored before plans were kept per version has none: then the project's
 * current requirements, which the README marks as such.
 */
export function pickRequirements(
  versionPlan: ProjectPlan | null,
  currentPlan: ProjectPlan | null,
): ExportRequirements {
  const plan = versionPlan ?? currentPlan;
  return {
    items: plan?.requirements.map((requirement) => requirement.text) ?? [],
    fromCurrentPlan: versionPlan === null,
  };
}

export const README_FILE = "README.md";
/** The README's name when the app already has a README.md of its own. */
export const FALLBACK_README_FILE = "README.atoms.md";

const LIBRARY_NAMES: Record<string, string> = {
  [VENDOR_SCRIPTS.tailwind]: "Tailwind CSS（浏览器版）",
  [VENDOR_SCRIPTS.lucide]: "Lucide 图标",
  [VENDOR_SCRIPTS.chart]: "Chart.js",
};

/** "/vendor/x.js" → "vendor/x.js": where a library sits inside the folder. */
const vendorPath = (url: string) => url.replace(/^\//, "");

const pad = (value: number) => String(value).padStart(2, "0");
const formatTime = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** "app-x7k2m9-v3" from the slug, or "pomodoro-timer-v3" / "app-v3" from the title. */
export function exportName(title: string, slug: string | null, versionNumber: number): string {
  return `${slug ?? slugBase(title)}-v${versionNumber}`;
}

export function planExport(input: ExportInput): ExportBundle {
  const name = exportName(input.title, input.slug, input.version.number);
  const vendorUrls = new Set<string>();
  const files: Record<string, string> = {};

  for (const [path, content] of Object.entries(input.files)) {
    // The platform's library wins over a file of the app at the same path:
    // at most 60KB, such a file cannot be the library itself.
    if (Object.values(VENDOR_SCRIPTS).some((url) => vendorPath(url) === path)) continue;
    if (path.endsWith(".html")) {
      const rewritten = rewriteHtmlRefs(content, path, input.files);
      files[path] = rewritten.html;
      for (const url of rewritten.vendor) vendorUrls.add(url);
    } else {
      files[path] = content;
    }
  }

  const vendor: Record<string, string> = {};
  for (const url of Object.values(VENDOR_SCRIPTS)) {
    if (vendorUrls.has(url)) vendor[vendorPath(url)] = url;
  }

  const readmePath = Object.prototype.hasOwnProperty.call(files, README_FILE) ? FALLBACK_README_FILE : README_FILE;
  files[readmePath] = exportReadme(input, [...Object.keys(files), ...Object.keys(vendor)], Object.values(vendor));

  return { name, zipName: `${name}.zip`, files, vendor, readmePath };
}

/** The README of an export, in Chinese like the rest of the product. */
export function exportReadme(
  input: ExportInput,
  appPaths: readonly string[],
  libraries: readonly string[],
): string {
  const { title, version, requirements, now, siteUrl } = input;
  const lines: string[] = [
    `# ${title || "未命名应用"}`,
    "",
    `由 [Atoms Demo](${siteUrl}) 生成的应用。`,
    "",
    `- 版本：v${version.number}`,
  ];
  if (version.summary.trim()) lines.push(`- 版本说明：${version.summary.trim().replace(/\s+/g, " ")}`);
  lines.push(`- 导出时间：${formatTime(now)}`, "", "## 需求清单", "");

  if (requirements.items.length === 0) {
    lines.push("（这个项目没有记录需求清单。）");
  } else {
    requirements.items.forEach((text, index) => lines.push(`${index + 1}. ${text}`));
    if (requirements.fromCurrentPlan) {
      lines.push(
        "",
        `> v${version.number} 没有保存当时的需求清单，上面列的是项目当前的需求清单，可能和这个版本不完全一致。`,
      );
    }
  }

  lines.push(
    "",
    "## 打开方式",
    "",
    "1. 解压这个 zip。",
    `2. 双击 \`${ENTRY_FILE}\`，用浏览器打开即可使用。不需要联网，也不需要安装任何东西。`,
    "",
  );
  if (libraries.length > 0) {
    const names = libraries.map((url) => LIBRARY_NAMES[url] ?? vendorPath(url));
    lines.push(`- 用到的第三方库已经放在 \`vendor/\` 目录里：${names.join("、")}。`);
  }
  lines.push(
    "- 应用的数据保存在当前浏览器的 localStorage 里：换一个浏览器，或清除浏览器数据后，会从初始状态开始。",
    "- 在 Atoms Demo 的预览或公开链接里录入的数据不会带过来，它们互不相通。",
    "- 如果双击打开后，刷新页面数据就丢失（个别浏览器限制本地文件的存储），请改用 Chrome 打开；或者在解压出的目录里运行 `npx serve`，再访问它给出的地址。",
    "",
    "## 文件清单",
    "",
    ...[...appPaths].sort(comparePaths).map((path) => `- \`${path}\``),
    "",
  );
  return lines.join("\n");
}

/** index.html first, then the rest in order. */
function comparePaths(a: string, b: string): number {
  if (a === ENTRY_FILE) return -1;
  if (b === ENTRY_FILE) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
