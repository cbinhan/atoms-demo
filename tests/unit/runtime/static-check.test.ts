import { describe, expect, it } from "vitest";

import { staticCheck } from "@/lib/runtime/static-check";

const lines = (...rows: string[]) => rows.join("\n");

const INDEX = lines(
  "<!DOCTYPE html>",
  '<html lang="zh-CN">',
  "<head>",
  '  <script src="/vendor/tailwind.js"></script>',
  '  <script src="/vendor/lucide.js"></script>',
  '  <link rel="stylesheet" href="styles.css">',
  "</head>",
  "<body>",
  '  <img src="assets/logo.svg" alt="">',
  '  <a href="https://example.com">外部链接不算资源</a>',
  '  <script src="js/app.js"></script>',
  "</body>",
  "</html>",
);

const FILES = {
  "index.html": INDEX,
  "styles.css": "body { margin: 0; background: url(data:image/png;base64,AAAA); }",
  "assets/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  "js/app.js": lines(
    "class Store { #items = []; static key = 'app:items'; }",
    "const load = async () => (await Promise.resolve(null))?.items ?? [];",
    "let count = 0; count ||= 1;",
    "load();",
  ),
  "README.md": "# notes",
};

const withIndex = (...rows: string[]) => ({ ...FILES, "index.html": lines(...rows) });

describe("staticCheck", () => {
  it("passes a well-formed project, including modern syntax", () => {
    expect(staticCheck(FILES)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("requires index.html, and still checks the other files", () => {
    const result = staticCheck({ "js/app.js": "var a = ;" });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      { kind: "contract", message: "缺少入口文件 index.html" },
      expect.objectContaining({ kind: "syntax", file: "js/app.js", line: 1 }),
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("reports local files referenced by the HTML but missing", () => {
    const result = staticCheck(
      withIndex(
        "<head>",
        '<link rel="stylesheet" href="styles.css">',
        '<link rel="stylesheet" href="theme.css">',
        "</head><body>",
        '<img src="assets/photo.svg">',
        '<script src="./js/app.js?v=2"></script>',
        '<script src="js/missing.js"></script>',
        "</body>",
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      { kind: "reference", message: "引用的文件不存在：theme.css", file: "index.html", line: 3 },
      { kind: "reference", message: "引用的文件不存在：assets/photo.svg", file: "index.html", line: 5 },
      { kind: "reference", message: "引用的文件不存在：js/missing.js", file: "index.html", line: 7 },
    ]);
  });

  it("reports syntax errors with file and line", () => {
    const result = staticCheck({
      ...FILES,
      "js/app.js": lines("function render() {", "  var total = 1 +;", "}"),
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ kind: "syntax", file: "js/app.js", line: 2, col: 18 });
    expect(result.errors[0].message).toMatch(/^语法错误：/);
    expect(result.errors[0].message).not.toMatch(/\(\d+:\d+\)/);
  });

  it("reports syntax errors in inline scripts at their line in index.html", () => {
    const result = staticCheck(
      withIndex(
        "<html><body>",
        '<link rel="stylesheet" href="styles.css">',
        '<script src="js/app.js"></script>',
        "<script>",
        "  var ok = 1;",
        "  var broken = (;",
        "</script>",
        "<script>var sameLine = ];</script>",
        "</body></html>",
      ),
    );
    expect(result.errors).toEqual([
      expect.objectContaining({ kind: "syntax", file: "index.html", line: 6 }),
      expect.objectContaining({ kind: "syntax", file: "index.html", line: 8 }),
    ]);
  });

  it("does not parse script blocks that are not JavaScript", () => {
    const result = staticCheck(
      withIndex(
        '<link rel="stylesheet" href="styles.css">',
        '<script type="application/json" id="seed">{"a": 1}</script>',
        '<script type="text/template"><div>{{ name }}</div></script>',
        '<script type="text/javascript">var fine = 1;</script>',
        '<script src="js/app.js"></script>',
      ),
    );
    expect(result).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("rejects ES modules", () => {
    const result = staticCheck({
      ...withIndex(
        '<link rel="stylesheet" href="styles.css">',
        '<script type="module" src="js/app.js"></script>',
        '<script src="js/util.js"></script>',
        '<script src="js/lazy.js"></script>',
      ),
      "js/app.js": lines("// entry", 'import { helper } from "./util.js";', "helper();"),
      "js/util.js": lines("function helper() {}", "", "export { helper };"),
      "js/lazy.js": lines("function later() {", '  return import("./util.js");', "}"),
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({ kind: "contract", file: "index.html", line: 2 }),
      expect.objectContaining({ kind: "contract", file: "js/app.js", line: 2 }),
      expect.objectContaining({ kind: "contract", file: "js/util.js", line: 3 }),
      expect.objectContaining({ kind: "contract", file: "js/lazy.js", line: 2 }),
    ]);
    expect(result.errors[0].message).toContain('type="module"');
    expect(result.errors[1].message).toContain("ES Module");
    expect(result.errors[3].message).toContain("import()");
  });

  it("rejects external resources in HTML", () => {
    const result = staticCheck(
      withIndex(
        "<head>",
        '<script src="https://cdn.jsdelivr.net/npm/vue"></script>',
        '<link href="//fonts.googleapis.com/css?family=Inter" rel="stylesheet">',
        '<script src="/vendor/other.js"></script>',
        '<link rel="stylesheet" href="/vendor/tailwind.js">',
        '<link rel="stylesheet" href="styles.css">',
        "</head><body>",
        '<img src="https://picsum.photos/200">',
        '<iframe src="https://example.com"></iframe>',
        '<video><source src="http://example.com/a.mp4"></video>',
        '<script src="js/app.js"></script>',
        "</body>",
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => [error.kind, error.line])).toEqual([
      ["contract", 2],
      ["contract", 3],
      ["contract", 4],
      ["contract", 5],
      ["contract", 8],
      ["contract", 9],
      ["contract", 10],
    ]);
    expect(result.errors[0].message).toBe("不能引用外部资源：https://cdn.jsdelivr.net/npm/vue");
  });

  it("rejects external resources and @import in CSS", () => {
    const result = staticCheck({
      ...withIndex(
        '<link rel="stylesheet" href="styles.css">',
        "<style>",
        "  .hero { background: url('https://example.com/bg.png'); }",
        "</style>",
        '<script src="js/app.js"></script>',
      ),
      "styles.css": lines(
        '@import url("https://fonts.googleapis.com/css2?family=Inter");',
        "body { margin: 0; }",
        "@font-face { font-family: X; src: url(//cdn.example.com/x.woff2); }",
        ".icon { background: url(assets/logo.svg); }",
      ),
    });
    expect(result.errors.map((error) => [error.file, error.line])).toEqual([
      ["index.html", 3],
      ["styles.css", 1],
      ["styles.css", 1],
      ["styles.css", 3],
    ]);
    expect(result.errors.every((error) => error.kind === "contract")).toBe(true);
  });

  it("rejects <base>", () => {
    const result = staticCheck(
      withIndex(
        '<head><base href="/"></head>',
        '<link rel="stylesheet" href="styles.css">',
        '<script src="js/app.js"></script>',
      ),
    );
    expect(result.errors).toEqual([
      { kind: "contract", message: "不要使用 <base> 标签", file: "index.html", line: 1 },
    ]);
  });

  it("ignores tags inside HTML comments", () => {
    const result = staticCheck(
      withIndex(
        '<!-- <script src="https://cdn.example.com/x.js"></script> <base href="/"> -->',
        '<link rel="stylesheet" href="styles.css">',
        '<script src="js/app.js"></script>',
      ),
    );
    expect(result.ok).toBe(true);
  });

  it("warns about scripts and styles that index.html never loads", () => {
    const result = staticCheck({
      ...FILES,
      "js/unused.js": "var unused = true;",
      "print.css": "p { color: black; }",
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      { kind: "reference", message: "js/unused.js 没有被 index.html 引用，不会生效", file: "js/unused.js" },
      { kind: "reference", message: "print.css 没有被 index.html 引用，不会生效", file: "print.css" },
    ]);
  });
});
