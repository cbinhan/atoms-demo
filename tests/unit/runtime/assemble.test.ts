import { describe, expect, it } from "vitest";

import { assemble, type AssembleResult } from "@/lib/runtime/assemble";
import { mapLine } from "@/lib/runtime/bridge-messages";

const options = { projectId: "p1", versionId: "v1", initialStore: {} };

const lines = (...rows: string[]) => rows.join("\n");

const INDEX = lines(
  "<!DOCTYPE html>",
  '<html lang="zh-CN">',
  "<head>",
  '  <meta charset="UTF-8">',
  '  <script src="/vendor/tailwind.js"></script>',
  '  <link rel="stylesheet" href="styles.css">',
  "</head>",
  "<body>",
  '  <div id="app"></div>',
  '  <script src="js/util.js"></script>',
  '  <script src="./js/app.js"></script>',
  "  <script>",
  "    inlineMarker();",
  "  </script>",
  "</body>",
  "</html>",
  "",
);

const FILES = {
  "index.html": INDEX,
  "styles.css": lines("body { margin: 0; }", ".title { color: #111; }", ""),
  "js/util.js": lines("var App = window.App || {};", "App.format = function (n) { return String(n); };", ""),
  "js/app.js": lines("// app", "function render() {", "  undefinedFn();", "}", "render();", ""),
};

/** Tags in index.html that `assemble` rewrites; their lines differ from the source. */
const REWRITTEN = /<(?:link|base|img)\b|<script\b[^>]*\bsrc\b/i;

/**
 * Checks the line map against the output: every output line that maps to a
 * source line must hold that line's text, and every line of every inlined
 * file must be reachable.
 */
function checkLineMap(files: Record<string, string>, result: AssembleResult): void {
  const sources = Object.fromEntries(
    Object.entries(files).map(([path, content]) => [path, content.replace(/\r\n?/g, "\n").split("\n")]),
  );
  const htmlLines = result.html.split("\n");
  const reached = new Set<string>();

  htmlLines.forEach((htmlLine, index) => {
    const location = mapLine(result.lineMap, index + 1);
    if (!location) return;
    const sourceLine = sources[location.file][location.line - 1];
    expect(sourceLine, `${location.file}:${location.line} exists`).toBeDefined();
    reached.add(`${location.file}:${location.line}`);
    if (location.file !== "index.html") {
      expect(htmlLine, `html line ${index + 1} -> ${location.file}:${location.line}`).toBe(sourceLine);
    } else if (!REWRITTEN.test(sourceLine)) {
      // Injected or replaced content may share the line with the original text.
      expect(
        htmlLine.includes(sourceLine) || sourceLine.includes(htmlLine),
        `html line ${index + 1} -> index.html:${location.line}`,
      ).toBe(true);
    }
  });

  const inlined = [...result.html.matchAll(/data-file="([^"]+)"/g)].map((match) => match[1]);
  for (const path of inlined) {
    sources[path].forEach((line, index, all) => {
      // The empty "line" after a file's final newline holds no code.
      if (line === "" && index === all.length - 1) return;
      expect(reached.has(`${path}:${index + 1}`), `${path}:${index + 1} is mapped`).toBe(true);
    });
  }
}

/** Output line (1-based) that holds `needle`. */
function htmlLineOf(result: AssembleResult, needle: string): number {
  const index = result.html.split("\n").findIndex((line) => line.includes(needle));
  expect(index, `"${needle}" is in the output`).toBeGreaterThanOrEqual(0);
  return index + 1;
}

describe("assemble", () => {
  it("inlines local CSS and JS", () => {
    const result = assemble(FILES, options);
    expect(result.warnings).toEqual([]);
    expect(result.html).toContain(
      '<style data-file="styles.css">\nbody { margin: 0; }\n.title { color: #111; }\n\n</style>',
    );
    expect(result.html).toContain('<script data-file="js/util.js">\nvar App = window.App || {};');
    expect(result.html).toContain('<script data-file="js/app.js">\n// app\nfunction render() {');
    expect(result.html).not.toContain('href="styles.css"');
    expect(result.html).not.toMatch(/src="(?:\.\/)?js\//);
    // Inline scripts already in index.html are kept as they are.
    expect(result.html).toContain("  <script>\n    inlineMarker();\n  </script>");
  });

  it("keeps whitelisted /vendor references untouched", () => {
    const result = assemble(FILES, options);
    expect(result.html).toContain('  <script src="/vendor/tailwind.js"></script>');
  });

  it("normalises sloppy vendor references", () => {
    const result = assemble(
      {
        "index.html": lines(
          "<head>",
          '<script src="vendor/lucide.js"></script>',
          '<script src="./vendor/chart.js?v=4" defer></script>',
          "</head>",
        ),
      },
      options,
    );
    expect(result.html).toContain('<script src="/vendor/lucide.js"></script>');
    expect(result.html).toContain('<script src="/vendor/chart.js"></script>');
    expect(result.html).not.toContain("defer");
    expect(result.warnings).toEqual([]);
  });

  it("blocks external resources and records a warning for each", () => {
    const index = lines(
      "<!DOCTYPE html>",
      "<html><head>",
      '<script src="https://cdn.example.com/react.js"></script>',
      '<script src="//cdn.example.com/vue.js"></script>',
      '<link rel="preconnect" href="https://fonts.gstatic.com">',
      '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
      '<script src="/vendor/other.js"></script>',
      '<script src="/vendor/../api/health"></script>',
      '<script src="/_next/static/chunk.js"></script>',
      '<link rel="stylesheet" href="/vendor/tailwind.js">',
      "</head><body></body></html>",
    );
    const result = assemble({ "index.html": index }, options);

    expect(result.html).not.toMatch(/<(?:script|link)[^>]*(?:example\.com|fonts\.g|other\.js|api\/health|_next)/);
    expect(result.html).not.toContain('href="/vendor/tailwind.js"');
    expect(result.html).toContain("<!-- [atoms] 已拦截外部资源 https://cdn.example.com/react.js -->");
    expect(result.warnings).toHaveLength(8);
    expect(result.warnings.map((warning) => warning.line)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    for (const warning of result.warnings) {
      expect(warning).toMatchObject({ kind: "contract", file: "index.html" });
      expect(warning.message).toContain("已拦截外部资源");
    }
  });

  it("comments out references to files that do not exist", () => {
    const result = assemble(
      {
        "index.html": lines('<link rel="stylesheet" href="nope.css">', '<script src="js/nope.js"></script>'),
      },
      options,
    );
    expect(result.html).not.toMatch(/<(?:script|link)[^>]*nope/);
    expect(result.warnings.map((warning) => warning.message)).toEqual([
      "引用的文件不存在：nope.css",
      "引用的文件不存在：js/nope.js",
    ]);
  });

  it("ignores tags inside comments", () => {
    const result = assemble(
      { "index.html": '<!-- <script src="https://cdn.example.com/x.js"></script> -->\n<p>hi</p>' },
      options,
    );
    expect(result.warnings).toEqual([]);
    expect(result.html).toContain('<!-- <script src="https://cdn.example.com/x.js"></script> -->');
  });

  it("escapes </script and <!-- in inlined JS without changing its meaning", () => {
    const code = lines(
      'var a = "</script><script>alert(1)</script>";',
      "var b = `<!-- <script>x</SCRIPT> -->`;",
      'var c = [/<\\/script>|<!--/.test("<!--"), /<!--/.test("a<!--b"), /<!--/.test("x")];',
      "// </script> <!-- in a comment",
    );
    const result = assemble(
      { "index.html": '<body><script src="app.js"></script><p id="after">after</p></body>', "app.js": code },
      options,
    );

    const open = '<script data-file="app.js">\n';
    const start = result.html.indexOf(open) + open.length;
    const end = result.html.indexOf("\n</script>", start);
    const inlined = result.html.slice(start, end);

    expect(inlined).not.toMatch(/<\/script/i);
    expect(inlined).not.toContain("<!--");
    expect(inlined).toContain('"<\\/script><script>alert(1)<\\/script>"');
    // The element closes where it should, so the rest of the page survives.
    expect(result.html.slice(end)).toContain('\n</script><p id="after">after</p>');

    const evaluate = (source: string) =>
      new Function(`${source}\nreturn [a, b, c];`)() as unknown[];
    expect(evaluate(inlined)).toEqual(evaluate(code));
  });

  it("escapes </style in inlined CSS", () => {
    const result = assemble(
      {
        "index.html": '<link rel="stylesheet" href="a.css" media="print">',
        "a.css": 'a::after { content: "</style><script>alert(1)</script>"; }',
      },
      options,
    );
    expect(result.html).toContain('<style data-file="a.css" media="print">');
    expect(result.html).toContain('content: "<\\/style><script>alert(1)</script>"');
  });

  it("returns a friendly page when index.html is missing", () => {
    const result = assemble({ "js/app.js": "render();" }, options);
    expect(result.html).toContain("无法预览");
    expect(result.html).toContain("index.html");
    expect(result.html).toContain("window.__ATOMS__=");
    expect(result.html).not.toContain("render();");
    expect(result.lineMap).toEqual([]);
    expect(result.warnings).toEqual([{ kind: "contract", message: "缺少入口文件 index.html" }]);
  });

  describe("lineMap", () => {
    it("maps error lines back to the right file and line", () => {
      const result = assemble(FILES, options);
      checkLineMap(FILES, result);

      expect(mapLine(result.lineMap, htmlLineOf(result, "  undefinedFn();"))).toEqual({
        file: "js/app.js",
        line: 3,
      });
      expect(mapLine(result.lineMap, htmlLineOf(result, "App.format ="))).toEqual({
        file: "js/util.js",
        line: 2,
      });
      expect(mapLine(result.lineMap, htmlLineOf(result, ".title {"))).toEqual({
        file: "styles.css",
        line: 2,
      });
      expect(mapLine(result.lineMap, htmlLineOf(result, "inlineMarker();"))).toEqual({
        file: "index.html",
        line: 13,
      });
      expect(mapLine(result.lineMap, htmlLineOf(result, '<div id="app">'))).toEqual({
        file: "index.html",
        line: 9,
      });
      // The bridge script is platform code, not part of any source file.
      expect(mapLine(result.lineMap, htmlLineOf(result, "function StorageShim"))).toBeNull();
    });

    it("stays correct when the stored data adds lines to the boot script", () => {
      const store = { notes: "line 1\nline 2\nline 3", big: "x".repeat(5000) };
      const result = assemble(FILES, { ...options, initialStore: store });
      checkLineMap(FILES, result);
      expect(mapLine(result.lineMap, htmlLineOf(result, "  undefinedFn();"))).toEqual({
        file: "js/app.js",
        line: 3,
      });
    });

    it("handles tags that span lines or share a line", () => {
      const files = {
        "index.html": lines(
          "<html><head>",
          "  <link",
          '    rel="stylesheet"',
          '    href="a.css"',
          "  >",
          "</head><body>",
          '  <script src="one.js"></script><script src="two.js"></script><script>sameLine();</script>',
          "  <script",
          '    src="one.js"',
          "  ></script>",
          "  <script>afterMultiline();</script>",
          "</body></html>",
        ),
        "a.css": "p { color: red; }",
        "one.js": lines("one();", "oneAgain();"),
        "two.js": "two();",
      };
      const result = assemble(files, options);
      checkLineMap(files, result);
      expect(mapLine(result.lineMap, htmlLineOf(result, "two();"))).toEqual({ file: "two.js", line: 1 });
      expect(mapLine(result.lineMap, htmlLineOf(result, "sameLine();"))).toEqual({
        file: "index.html",
        line: 7,
      });
      expect(mapLine(result.lineMap, htmlLineOf(result, "afterMultiline();"))).toEqual({
        file: "index.html",
        line: 11,
      });
    });

    it("normalises CRLF so that lines agree with the browser", () => {
      const files = {
        "index.html": '<body>\r\n<script src="app.js"></script>\r\n<script>last();</script>\r\n</body>',
        "app.js": "first();\r\nsecond();\r\nthird();",
      };
      const result = assemble(files, options);
      expect(result.html).not.toContain("\r");
      checkLineMap(files, result);
      expect(mapLine(result.lineMap, htmlLineOf(result, "third();"))).toEqual({ file: "app.js", line: 3 });
      expect(mapLine(result.lineMap, htmlLineOf(result, "last();"))).toEqual({
        file: "index.html",
        line: 3,
      });
    });
  });

  describe("boot scripts", () => {
    const bootIndex = (html: string) => html.indexOf("<script>window.__ATOMS__=");

    it("come first in <head>: config, then the bridge, then everything else", () => {
      const { html } = assemble(FILES, options);
      expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
      expect(bootIndex(html)).toBe(html.indexOf("<head>") + "<head>".length);
      expect(html.indexOf("function StorageShim")).toBeGreaterThan(bootIndex(html));
      expect(html.indexOf("/vendor/tailwind.js")).toBeGreaterThan(html.indexOf("function StorageShim"));
      expect(html.match(/window\.__ATOMS__=/g)).toHaveLength(1);
    });

    it.each([
      ["no head", '<!DOCTYPE html>\n<html lang="en">\n<body><script>user();</script></body></html>', '<html lang="en">'],
      ["no html element", "<!doctype html>\n<script>user();</script>", "<!doctype html>"],
      ["a bare fragment", "<script>user();</script>", ""],
      ["head with attributes", '<html><HEAD data-x="1"><script>user();</script></HEAD></html>', '<HEAD data-x="1">'],
    ])("fall back sensibly with %s", (_name, index, before) => {
      const { html } = assemble({ "index.html": index }, options);
      expect(bootIndex(html)).toBe(index.indexOf(before) + before.length);
      expect(bootIndex(html)).toBeLessThan(html.indexOf("user();"));
    });

    it("carry the config and stored data intact, whatever the data holds", () => {
      const initialStore = Object.fromEntries([
        ["todo", '[{"text":"</script><script>alert(1)</script>"}]'],
        ["__proto__", "plain data"],
        ["a&b", "<!-- <script>"],
        [`sep${String.fromCharCode(0x2028)}`, `x${String.fromCharCode(0x2029)}y`],
        ["quote", "\"'\\"],
      ]);
      const { html } = assemble(FILES, { projectId: 'p"1', versionId: "v<1>", initialStore });

      const match = /<script>window\.__ATOMS__=JSON\.parse\((".*")\)<\/script>\n/.exec(html);
      expect(match).not.toBeNull();
      const literal = match?.[1] ?? "";
      expect(literal).not.toMatch(/[<>&]/);
      expect(literal).not.toContain(String.fromCharCode(0x2028));
      expect(literal).not.toContain(String.fromCharCode(0x2029));

      // The literal is what the iframe evaluates: a JS string holding JSON.
      const config = JSON.parse(new Function(`return ${literal};`)() as string);
      expect(config.projectId).toBe('p"1');
      expect(config.versionId).toBe("v<1>");
      expect(Object.entries(config.initialStore)).toEqual(Object.entries(initialStore));
    });
  });

  describe("<base>", () => {
    it("is never injected", () => {
      expect(assemble(FILES, options).html).not.toMatch(/<base\b/i);
    });

    it("is removed from user HTML with a warning", () => {
      const result = assemble(
        { "index.html": '<head>\n<base href="https://example.com/">\n</head><body></body>' },
        options,
      );
      expect(result.html).not.toMatch(/<base\b/i);
      expect(result.warnings).toEqual([
        expect.objectContaining({ kind: "contract", file: "index.html", line: 2 }),
      ]);
    });
  });

  it("moves deferred local scripts to the end of <body>, in order", () => {
    const files = {
      "index.html": lines(
        "<html><head>",
        '  <script src="/vendor/chart.js" defer></script>',
        '  <script defer src="js/app.js"></script>',
        '  <script src="js/late.js" async></script>',
        '  <script src="js/early.js"></script>',
        "</head><body>",
        '  <canvas id="chart"></canvas>',
        "</body></html>",
      ),
      "js/app.js": "app();",
      "js/late.js": "late();",
      "js/early.js": "early();",
    };
    const result = assemble(files, options);
    const { html } = result;
    const at = (needle: string) => {
      expect(html, needle).toContain(needle);
      return html.indexOf(needle);
    };

    // Libraries run in document order, ahead of the app code that needs them.
    expect(html).toContain('<script src="/vendor/chart.js"></script>');
    expect(at('src="/vendor/chart.js"')).toBeLessThan(at("early();"));
    // Non-deferred scripts stay where they were.
    expect(at("early();")).toBeLessThan(at('<canvas id="chart">'));
    // Deferred ones run once the body has been parsed.
    expect(at('<canvas id="chart">')).toBeLessThan(at("app();"));
    expect(at("app();")).toBeLessThan(at("late();"));
    expect(at("late();")).toBeLessThan(at("</body>"));
    expect(result.warnings).toEqual([]);
    checkLineMap(files, result);
  });

  it("puts deferred scripts at the end when there is no </body>", () => {
    const { html } = assemble(
      { "index.html": '<script defer src="a.js"></script><p id="content">x</p>', "a.js": "a();" },
      options,
    );
    expect(html.indexOf('<p id="content">')).toBeLessThan(html.indexOf("a();"));
  });

  it("inlines local SVG images as data URIs", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><text x='1'>图 #1</text></svg>`;
    const result = assemble(
      {
        "index.html": lines(
          '<img src="assets/logo.svg" alt="logo" class="w-8">',
          "<img alt='x' src='./assets/logo.svg?v=2'>",
          '<img src="https://example.com/a.png">',
          '<img src="data:image/png;base64,AAAA">',
        ),
        "assets/logo.svg": svg,
      },
      options,
    );
    const sources = [...result.html.matchAll(/<img\b[^>]*\bsrc=(["'])(.*?)\1/g)].map((match) => match[2]);
    expect(sources).toHaveLength(4);
    for (const source of sources.slice(0, 2)) {
      expect(source.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
      expect(source).not.toMatch(/['"<> ]/);
      expect(decodeURIComponent(source.slice(source.indexOf(",") + 1))).toBe(svg);
    }
    expect(result.html).toContain('alt="logo" class="w-8">');
    // Other images are left alone; the static check reports external ones.
    expect(sources[2]).toBe("https://example.com/a.png");
    expect(sources[3]).toBe("data:image/png;base64,AAAA");
  });

  it("is a pure function", () => {
    const files = Object.freeze({ ...FILES });
    const first = assemble(files, options);
    const second = assemble(files, options);
    expect(second).toEqual(first);
    expect(files).toEqual(FILES);
  });
});
