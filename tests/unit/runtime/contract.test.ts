import { describe, expect, it } from "vitest";

import {
  ALLOWED_EXTENSIONS,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_STORAGE_BYTES,
  MAX_TOTAL_BYTES,
  RUNTIME_CONTRACT_PROMPT,
  VENDOR_WHITELIST,
} from "@/lib/runtime/contract";

describe("runtime contract", () => {
  it("exports the SPEC §8.1 limits", () => {
    expect(MAX_FILES).toBe(12);
    expect(MAX_FILE_BYTES).toBe(60 * 1024);
    expect(MAX_TOTAL_BYTES).toBe(300 * 1024);
    expect(MAX_STORAGE_BYTES).toBe(1024 * 1024);
    expect(ALLOWED_EXTENSIONS).toEqual([".html", ".css", ".js", ".json", ".svg", ".md"]);
    expect(VENDOR_WHITELIST).toEqual([
      "/vendor/tailwind.js",
      "/vendor/lucide.js",
      "/vendor/chart.js",
    ]);
  });

  it("states the limits and vendor paths in the prompt text", () => {
    expect(RUNTIME_CONTRACT_PROMPT).toContain("## 生成应用运行时约束");
    expect(RUNTIME_CONTRACT_PROMPT).toContain(
      "允许的文件类型：.html .css .js .json .svg .md。最多 12 个文件，单个文件 ≤ 60KB，总计 ≤ 300KB。",
    );
    expect(RUNTIME_CONTRACT_PROMPT).toContain("总量不超过 1MB");
    for (const path of VENDOR_WHITELIST) {
      expect(RUNTIME_CONTRACT_PROMPT).toContain(`<script src="${path}"></script>`);
    }
    expect(RUNTIME_CONTRACT_PROMPT.split("\n").filter((line) => /^\d\. /.test(line))).toHaveLength(7);
  });
});
