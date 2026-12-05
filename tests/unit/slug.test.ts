import { describe, expect, it } from "vitest";

import {
  createSlug,
  isValidSlug,
  MAX_SLUG_LENGTH,
  publicPath,
  publishedScope,
  SLUG_ALPHABET,
  SLUG_BASE_MAX_CHARS,
  slugBase,
  slugSuffix,
  type RandomBytes,
} from "@/lib/slug";

/** Hands out `bytes` in order, over and over. */
function fixedBytes(bytes: number[]): RandomBytes & { requested: number[] } {
  let index = 0;
  const requested: number[] = [];
  const random = (size: number) => {
    requested.push(size);
    return Uint8Array.from({ length: size }, () => bytes[index++ % bytes.length]);
  };
  return Object.assign(random, { requested });
}

describe("slugBase", () => {
  it("turns an English title into lower-case words joined by dashes", () => {
    expect(slugBase("Pomodoro Timer")).toBe("pomodoro-timer");
    expect(slugBase("  My   Todo -- List!! ")).toBe("my-todo-list");
    expect(slugBase("Budget 2026")).toBe("budget-2026");
  });

  it("falls back to app when nothing ascii is left", () => {
    expect(slugBase("记账本")).toBe("app");
    expect(slugBase("🍅 番茄钟")).toBe("app");
    expect(slugBase("")).toBe("app");
    expect(slugBase("---")).toBe("app");
  });

  it("keeps the ascii words of a mixed title", () => {
    expect(slugBase("Todo 清单 2")).toBe("todo-2");
    expect(slugBase("我的 Habit Tracker")).toBe("habit-tracker");
  });

  it("drops accents and folds full-width characters", () => {
    expect(slugBase("Café Crème")).toBe("cafe-creme");
    expect(slugBase("Ｔｏｄｏ　ＡＰＰ")).toBe("todo-app");
    expect(slugBase("İstanbul")).toBe("istanbul");
  });

  it("cuts to 30 characters without a trailing dash", () => {
    const base = slugBase("abcdefghij abcdefghij abcdefgh-x long tail");
    expect(base.length).toBeLessThanOrEqual(SLUG_BASE_MAX_CHARS);
    expect(base).toBe("abcdefghij-abcdefghij-abcdefgh");
    expect(slugBase(`${"a".repeat(29)} b`)).toBe("a".repeat(29));
  });
});

describe("slugSuffix", () => {
  it("draws six characters from 0-9a-z", () => {
    for (let i = 0; i < 50; i++) {
      const suffix = slugSuffix();
      expect(suffix).toMatch(/^[0-9a-z]{6}$/);
    }
  });

  it("is determined by the random source", () => {
    expect(slugSuffix(fixedBytes([0, 1, 2, 3, 4, 5]))).toBe("012345");
    // 10 → a, 35 → z, 36 → 0, 71 → z, then the bytes repeat.
    expect(slugSuffix(fixedBytes([10, 35, 36, 71]))).toBe("az0zaz");
  });

  it("maps each byte below 252 onto the alphabet", () => {
    expect(slugSuffix(fixedBytes([251]))).toBe(SLUG_ALPHABET[251 % 36].repeat(6));
    expect(slugSuffix(fixedBytes([36 + 11]))).toBe("bbbbbb");
  });

  it("skips bytes from 252 up, which would favour the first characters", () => {
    expect(slugSuffix(fixedBytes([252, 253, 254, 255, 7]))).toBe("777777");
  });

  it("asks for more bytes when a batch is not enough", () => {
    const random = fixedBytes([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 1]);
    expect(slugSuffix(random)).toBe("111111");
    expect(random.requested.length).toBeGreaterThan(1);
  });

  it("gives up instead of looping forever on a broken source", () => {
    expect(() => slugSuffix(fixedBytes([255]))).toThrow();
  });
});

describe("createSlug", () => {
  it("joins the base and the suffix", () => {
    expect(createSlug("Pomodoro Timer", fixedBytes([0, 1, 2, 3, 4, 5]))).toBe("pomodoro-timer-012345");
    expect(createSlug("记账本", fixedBytes([10]))).toBe("app-aaaaaa");
  });

  it("always makes a valid, lower-case slug", () => {
    for (const title of ["记账本", "Café Crème", "a".repeat(200), "!!!", "Todo 清单 2", "ＡＢＣ"]) {
      const slug = createSlug(title);
      expect(isValidSlug(slug)).toBe(true);
      expect(slug).toBe(slug.toLowerCase());
    }
  });
});

describe("isValidSlug", () => {
  it("accepts what createSlug makes", () => {
    expect(isValidSlug("app-x7k2m9")).toBe(true);
    expect(isValidSlug("pomodoro-timer-012345")).toBe(true);
    expect(isValidSlug("a")).toBe(true);
  });

  it("rejects everything else", () => {
    for (const value of [
      "",
      "App-x7k2m9",
      "-app",
      "app-",
      "app--x",
      "app_x",
      "app.x",
      "../etc",
      "app x",
      "记账本-abc123",
      "a".repeat(MAX_SLUG_LENGTH + 1),
    ]) {
      expect(isValidSlug(value), value).toBe(false);
    }
  });
});

describe("paths and scopes", () => {
  it("serves a slug at /p/<slug> and keeps its data under pub:<slug>", () => {
    expect(publicPath("app-x7k2m9")).toBe("/p/app-x7k2m9");
    expect(publishedScope("app-x7k2m9")).toBe("pub:app-x7k2m9");
  });
});
