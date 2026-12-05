import { describe, expect, it } from "vitest";

import type { ProjectPlan } from "@/lib/agents/schemas";
import {
  exportName,
  FALLBACK_README_FILE,
  pickRequirements,
  planExport,
  README_FILE,
  type ExportInput,
} from "@/lib/export/bundle";

const APP_JS = 'window.App = {}; const lib = "/vendor/chart.js"; // not a reference\n';

const input = (overrides: Partial<ExportInput> = {}): ExportInput => ({
  title: "记账本",
  slug: "app-x7k2m9",
  version: { number: 3, summary: "把主色换成绿色" },
  requirements: { items: ["记录每一笔收入和支出", "显示合计"], fromCurrentPlan: false },
  files: {
    "index.html":
      '<!doctype html><html><head><script src="/vendor/tailwind.js"></script><link rel="stylesheet" href="styles.css"></head>' +
      '<body><script src="/vendor/lucide.js"></script><script src="js/app.js"></script></body></html>',
    "styles.css": "body { color: green; }\n",
    "js/app.js": APP_JS,
  },
  now: new Date(2026, 11, 4, 19, 5),
  siteUrl: "https://atoms-demo-alpha.vercel.app",
  ...overrides,
});

const planOf = (...texts: string[]): ProjectPlan => ({
  requirements: texts.map((text, index) => ({ id: `R${index + 1}`, text })),
  files: [],
});

describe("pickRequirements", () => {
  it("takes the version's own plan, even when the project's has moved on", () => {
    expect(pickRequirements(planOf("显示版本号"), planOf("显示版本号", "主色改为绿色"))).toEqual({
      items: ["显示版本号"],
      fromCurrentPlan: false,
    });
  });

  it("falls back to the current plan for a version without one", () => {
    expect(pickRequirements(null, planOf("显示合计"))).toEqual({ items: ["显示合计"], fromCurrentPlan: true });
    expect(pickRequirements(null, null)).toEqual({ items: [], fromCurrentPlan: true });
  });
});

describe("exportName", () => {
  it("uses the slug when there is one, else the ascii title", () => {
    expect(exportName("记账本", "app-x7k2m9", 3)).toBe("app-x7k2m9-v3");
    expect(exportName("Pomodoro Timer", null, 1)).toBe("pomodoro-timer-v1");
    expect(exportName("记账本", null, 12)).toBe("app-v12");
  });
});

describe("planExport", () => {
  it("names the zip and its folder alike", () => {
    const bundle = planExport(input());
    expect(bundle).toMatchObject({ name: "app-x7k2m9-v3", zipName: "app-x7k2m9-v3.zip" });
    expect(planExport(input({ slug: null, title: "Habit Tracker" })).zipName).toBe("habit-tracker-v3.zip");
    expect(planExport(input({ slug: null })).zipName).toBe("app-v3.zip");
  });

  it("lists the app's files, the README and the libraries in use", () => {
    const bundle = planExport(input());
    expect(Object.keys(bundle.files).sort()).toEqual(["README.md", "index.html", "js/app.js", "styles.css"]);
    expect(bundle.vendor).toEqual({
      "vendor/tailwind.js": "/vendor/tailwind.js",
      "vendor/lucide.js": "/vendor/lucide.js",
    });
    expect(bundle.readmePath).toBe(README_FILE);
  });

  it("rewrites the HTML and leaves everything else byte for byte", () => {
    const { files } = planExport(input());
    expect(files["index.html"]).toContain('<script src="vendor/tailwind.js"></script>');
    expect(files["index.html"]).toContain('<script src="vendor/lucide.js"></script>');
    expect(files["index.html"]).not.toContain('"/vendor/');
    expect(files["js/app.js"]).toBe(APP_JS);
    expect(files["styles.css"]).toBe("body { color: green; }\n");
  });

  it("adds no library the app does not use", () => {
    const bundle = planExport(
      input({ files: { "index.html": '<script src="app.js"></script>', "app.js": "1" } }),
    );
    expect(bundle.vendor).toEqual({});
  });

  it("carries none of the platform's runtime", () => {
    const text = Object.values(planExport(input()).files).join("\n");
    expect(text).not.toContain("__ATOMS__");
    expect(text).not.toContain("__atoms");
  });

  it("replaces an app file at a library's path with the library", () => {
    const files = { ...input().files, "vendor/tailwind.js": "/* not really tailwind */" };
    const bundle = planExport(input({ files }));
    expect(bundle.files["vendor/tailwind.js"]).toBeUndefined();
    expect(bundle.vendor["vendor/tailwind.js"]).toBe("/vendor/tailwind.js");
  });

  it("names its README README.atoms.md when the app has a README.md", () => {
    const files = { ...input().files, "README.md": "# My own readme\n" };
    const bundle = planExport(input({ files }));
    expect(bundle.readmePath).toBe(FALLBACK_README_FILE);
    expect(bundle.files["README.md"]).toBe("# My own readme\n");
    expect(bundle.files[FALLBACK_README_FILE]).toContain("# 记账本");
  });
});

describe("the README", () => {
  it("has the name, the version, the requirements and how to open it", () => {
    const readme = planExport(input()).files["README.md"];
    expect(readme).toContain("# 记账本");
    expect(readme).toContain("- 版本：v3");
    expect(readme).toContain("- 版本说明：把主色换成绿色");
    expect(readme).toContain("- 导出时间：2026-12-04 19:05");
    expect(readme).toContain("1. 记录每一笔收入和支出\n2. 显示合计");
    expect(readme).toContain("双击 `index.html`");
    expect(readme).toContain("Tailwind CSS（浏览器版）、Lucide 图标");
    expect(readme).toContain("localStorage");
    expect(readme).toContain("npx serve");
    expect(readme).toContain("https://atoms-demo-alpha.vercel.app");
  });

  it("lists every file of the zip, index.html first", () => {
    const readme = planExport(input()).files["README.md"];
    const listed = readme
      .split("## 文件清单")[1]
      .trim()
      .split("\n")
      .map((line) => line.replace(/^- `|`$/g, ""));
    expect(listed).toEqual(["index.html", "js/app.js", "styles.css", "vendor/lucide.js", "vendor/tailwind.js"]);
  });

  it("says when the requirements are the project's current ones, not the version's", () => {
    expect(planExport(input()).files["README.md"]).not.toContain("当前的需求清单");
    const older = planExport(
      input({ version: { number: 1, summary: "" }, requirements: { items: ["显示合计"], fromCurrentPlan: true } }),
    ).files["README.md"];
    expect(older).toContain("1. 显示合计\n\n> v1 没有保存当时的需求清单，上面列的是项目当前的需求清单");
    expect(older).not.toContain("版本说明");
  });

  it("copes with no requirements and no title", () => {
    const readme = planExport(input({ requirements: { items: [], fromCurrentPlan: true }, title: "" })).files[
      "README.md"
    ];
    expect(readme).toContain("# 未命名应用");
    expect(readme).toContain("（这个项目没有记录需求清单。）");
  });
});
