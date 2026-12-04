import { describe, expect, it } from "vitest";

import { FileStreamParser, type ParserEvent } from "@/lib/protocol/file-stream-parser";

function parse(chunks: string[]): ParserEvent[] {
  const parser = new FileStreamParser();
  const events: ParserEvent[] = [];
  for (const chunk of chunks) events.push(...parser.push(chunk));
  events.push(...parser.end());
  return events;
}

/** Merges adjacent `file_chunk` events of the same file. */
function normalize(events: ParserEvent[]): ParserEvent[] {
  const out: ParserEvent[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (event.type === "file_chunk" && last?.type === "file_chunk" && last.path === event.path) {
      out[out.length - 1] = { ...last, chunk: last.chunk + event.chunk };
    } else {
      out.push(event);
    }
  }
  return out;
}

/** Structural guarantees that must hold for every input and every chunking. */
function checkInvariants(events: ParserEvent[]): void {
  let open: { path: string; chunks: string } | null = null;
  for (const event of events) {
    switch (event.type) {
      case "file_start":
        expect(open).toBeNull();
        open = { path: event.path, chunks: "" };
        break;
      case "file_chunk":
        expect(open?.path).toBe(event.path);
        expect(event.chunk).not.toBe("");
        if (open) open.chunks += event.chunk;
        break;
      case "file_end":
        expect(open?.path).toBe(event.path);
        expect(open?.chunks).toBe(event.content);
        open = null;
        break;
      case "text":
      case "summary":
        expect(open).toBeNull();
        expect(event.text).toBe(event.text.trim());
        expect(event.text).not.toBe("");
        break;
      case "delete":
        expect(open).toBeNull();
        break;
    }
  }
  expect(open).toBeNull();
}

const text = (value: string): ParserEvent => ({ type: "text", text: value });
const summary = (value: string): ParserEvent => ({ type: "summary", text: value });
const del = (path: string): ParserEvent => ({ type: "delete", path });
function file(path: string, content: string, truncated = false): ParserEvent[] {
  return [
    { type: "file_start", path },
    ...(content ? [{ type: "file_chunk", path, chunk: content } as const] : []),
    truncated
      ? { type: "file_end", path, content, truncated: true }
      : { type: "file_end", path, content },
  ];
}

type Case = { name: string; input: string; expected: ParserEvent[] };

const cases: Case[] = [
  {
    name: "multiple files",
    input: [
      '<file path="index.html">',
      "<!DOCTYPE html>",
      '<html><body><script src="js/app.js"></script></body></html>',
      "</file>",
      '<file path="js/app.js">',
      "if (1 < 2 && a <= b) { render(); }",
      "</file>",
      '<file path="styles.css">',
      "body { margin: 0; }",
      "</file>",
    ].join("\n"),
    expected: [
      ...file(
        "index.html",
        '<!DOCTYPE html>\n<html><body><script src="js/app.js"></script></body></html>',
      ),
      ...file("js/app.js", "if (1 < 2 && a <= b) { render(); }"),
      ...file("styles.css", "body { margin: 0; }"),
    ],
  },
  {
    name: "delete and summary",
    input:
      '<file path="a.js">\nvar a = 1;\n</file>\n<delete path="js/old.js" />\n<delete path="b.js"></delete>\n<summary>\n删除了旧文件，新增 a.js。\n</summary>\n',
    expected: [
      ...file("a.js", "var a = 1;"),
      del("js/old.js"),
      del("b.js"),
      summary("删除了旧文件，新增 a.js。"),
    ],
  },
  {
    name: "single and double quotes, extra whitespace and attributes",
    input:
      "<file path='a.js'>1</file><FILE  path = \"b.js\" >2</FILE ><file lang=\"js\" path=\"c.js\">3</file><delete path='d.js'/>",
    expected: [...file("a.js", "1"), ...file("b.js", "2"), ...file("c.js", "3"), del("d.js")],
  },
  {
    name: "CRLF line endings",
    input:
      'note\r\n<file path="a.js">\r\nvar a = 1;\r\nvar b = 2;\r\n</file>\r\n<summary>done</summary>\r\n',
    expected: [text("note"), ...file("a.js", "var a = 1;\nvar b = 2;"), summary("done")],
  },
  {
    name: "lone CR line endings",
    input: '<file path="a.js">\rvar a = 1;\rvar b = 2;\r</file>\r',
    expected: file("a.js", "var a = 1;\nvar b = 2;"),
  },
  {
    name: "content wrapped in a fence",
    input: '<file path="a.js">\n```js\nvar a = 1;\nvar b = 2;\n```\n</file>',
    expected: file("a.js", "var a = 1;\nvar b = 2;"),
  },
  {
    name: "fence without newlines around the tags, indented closing fence",
    input: '<file path="a.js">```javascript\nvar a = 1;\n  ```  </file>',
    expected: file("a.js", "var a = 1;"),
  },
  {
    name: "opening fence only",
    input: '<file path="a.js">\n```\nvar a = 1;\n</file>',
    expected: file("a.js", "var a = 1;"),
  },
  {
    name: "closing fence only is kept",
    input: '<file path="a.js">\nvar a = `x`;\n```\n</file>',
    expected: file("a.js", "var a = `x`;\n```"),
  },
  {
    name: "fenced file that is otherwise empty",
    input: '<file path="a.js">\n```js\n```\n</file>',
    expected: file("a.js", ""),
  },
  {
    name: "markdown keeps its fences",
    input: '<file path="README.md">\n```bash\npnpm dev\n```\n</file>',
    expected: file("README.md", "```bash\npnpm dev\n```"),
  },
  {
    name: "backticks and blank lines at the end of content",
    input: '<file path="a.js">\nvar t = `a`;\n\n\n</file><file path="b.js">var s = "``";</file>',
    expected: [...file("a.js", "var t = `a`;\n\n"), ...file("b.js", 'var s = "``";')],
  },
  {
    name: "text outside tags",
    input:
      '我先搭好页面结构。\n\n<file path="a.js">\n1\n</file>\n\n接着处理样式，注意 a < b 的情况。\n<file path="b.css">\n2\n</file>\n完成。',
    expected: [
      text("我先搭好页面结构。"),
      ...file("a.js", "1"),
      text("接着处理样式，注意 a < b 的情况。"),
      ...file("b.css", "2"),
      text("完成。"),
    ],
  },
  {
    name: "whole output wrapped in a fence",
    input: '```xml\n<file path="a.js">\n1\n</file>\n<summary>ok</summary>\n```\n',
    expected: [...file("a.js", "1"), summary("ok")],
  },
  {
    name: "unknown and malformed tags are text",
    input: 'see <b>bold</b>, <files>, <file> and <file name="x">\n<file path="a.js">1</file>',
    expected: [
      text('see <b>bold</b>, <files>, <file> and <file name="x">'),
      ...file("a.js", "1"),
    ],
  },
  {
    name: "truncated file",
    input: '<file path="a.js">\nvar a = 1;\nvar b = ',
    expected: file("a.js", "var a = 1;\nvar b = ", true),
  },
  {
    name: "truncated inside the closing tag",
    input: '<file path="a.js">\nvar a = 1;\n</fi',
    expected: file("a.js", "var a = 1;", true),
  },
  {
    name: "truncated right after the opening tag",
    input: 'ok\n<file path="a.js">',
    expected: [text("ok"), ...file("a.js", "", true)],
  },
  {
    name: "truncated inside an opening tag",
    input: '<file path="a.js">1</file>\n<file path="b.j',
    expected: [...file("a.js", "1"), text('<file path="b.j')],
  },
  {
    name: "empty files",
    input: '<file path="a.js"></file><file path="b.js">\n</file><file path="c.js" />',
    expected: [...file("a.js", ""), ...file("b.js", ""), ...file("c.js", "")],
  },
  {
    name: "the first closing tag ends the file",
    input: '<file path="a.js">\nvar s = "</file>";\n</file>',
    expected: [...file("a.js", 'var s = "'), text('";')],
  },
  {
    name: "tag-like content inside a file",
    input:
      '<file path="index.html">\n<summary>x</summary>\n<file-list></file-list>\n<delete path="y" />\n</filex>\n</file>',
    expected: file(
      "index.html",
      '<summary>x</summary>\n<file-list></file-list>\n<delete path="y" />\n</filex>',
    ),
  },
  {
    name: "unclosed summary",
    input: '<file path="a.js">1</file>\n<summary>改了 a.js',
    expected: [...file("a.js", "1"), summary("改了 a.js")],
  },
  {
    name: "summary mentioned in prose does not swallow files",
    input: '我会在最后用 <summary> 标签说明。\n<file path="a.js">1</file>\n<summary>完成</summary>',
    expected: [
      text("我会在最后用"),
      text("<summary> 标签说明。"),
      ...file("a.js", "1"),
      summary("完成"),
    ],
  },
  {
    name: "summary with markup-like text",
    input: "<summary>把 <b> 换成 <strong>，a < b</summary>",
    expected: [summary("把 <b> 换成 <strong>，a < b")],
  },
  {
    name: "plain text only",
    input: "抱歉，这个需求我需要再确认一下。",
    expected: [text("抱歉，这个需求我需要再确认一下。")],
  },
  {
    name: "empty input",
    input: "",
    expected: [],
  },
];

/** Deterministic PRNG so fuzz failures are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function splitAt(input: string, cuts: number[]): string[] {
  const chunks: string[] = [];
  let previous = 0;
  for (const cut of cuts) {
    chunks.push(input.slice(previous, cut));
    previous = cut;
  }
  chunks.push(input.slice(previous));
  return chunks;
}

describe("FileStreamParser", () => {
  describe("whole input", () => {
    it.each(cases)("$name", ({ input, expected }) => {
      const events = parse([input]);
      checkInvariants(events);
      expect(normalize(events)).toEqual(expected);
    });
  });

  describe("chunking fuzz: every two-way split", () => {
    it.each(cases)("$name", ({ input, expected }) => {
      for (let cut = 0; cut <= input.length; cut++) {
        const events = parse(splitAt(input, [cut]));
        checkInvariants(events);
        expect(normalize(events), `split at ${cut}`).toEqual(expected);
      }
    });
  });

  describe("chunking fuzz: one character per chunk", () => {
    it.each(cases)("$name", ({ input, expected }) => {
      const events = parse(input.split(""));
      checkInvariants(events);
      expect(normalize(events)).toEqual(expected);
    });
  });

  describe("chunking fuzz: seeded random multi-way splits", () => {
    it.each(cases)("$name", ({ input, expected }) => {
      const random = mulberry32(20261204);
      for (let round = 0; round < 200; round++) {
        const count = 1 + Math.floor(random() * 8);
        const cuts = Array.from({ length: count }, () =>
          Math.floor(random() * (input.length + 1)),
        ).sort((a, b) => a - b);
        const events = parse(splitAt(input, cuts));
        checkInvariants(events);
        expect(normalize(events), `cuts ${cuts.join(",")}`).toEqual(expected);
      }
    });
  });

  it("streams file content before the closing tag arrives", () => {
    const parser = new FileStreamParser();
    expect(parser.push('<file path="a.js">\nline 1\nline 2\nline')).toEqual([
      { type: "file_start", path: "a.js" },
      { type: "file_chunk", path: "a.js", chunk: "line 1\nline 2\nline" },
    ]);
    expect(parser.push(" 3\n")).toEqual([{ type: "file_chunk", path: "a.js", chunk: " 3" }]);
    expect(parser.push("</file>")).toEqual([
      { type: "file_end", path: "a.js", content: "line 1\nline 2\nline 3" },
    ]);
    expect(parser.end()).toEqual([]);
  });

  it("gives up on an over-long tag instead of buffering forever", () => {
    const input = `<file ${"x".repeat(600)}`;
    const parser = new FileStreamParser();
    const events = [...parser.push(input), ...parser.push(" more"), ...parser.end()];
    expect(events).toEqual([text(`${input} more`)]);
  });
});
