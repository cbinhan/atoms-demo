import { describe, expect, it, vi } from "vitest";

import { copyText, type CopyEnv, type CopySource } from "@/lib/copy-text";

const URL = "http://10.0.0.63:3000/p/app-38l7mr";

function source(value = URL) {
  const calls: string[] = [];
  const field: CopySource = {
    value,
    focus: vi.fn(() => calls.push("focus")),
    select: vi.fn(() => calls.push("select")),
    setSelectionRange: vi.fn(() => calls.push("range")),
  };
  return { field, calls };
}

function env(fields: Partial<CopyEnv> = {}): CopyEnv {
  return { clipboard: undefined, execCopy: vi.fn(() => true), ...fields };
}

describe("copyText", () => {
  it("uses the Clipboard API where the page has it, and leaves the field alone", async () => {
    const writeText = vi.fn(async () => {});
    const { field, calls } = source();
    const e = env({ clipboard: { writeText } });
    expect(await copyText(URL, field, e)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(URL);
    expect(e.execCopy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("without the API (plain http), selects the whole field and copies within the gesture", async () => {
    const { field, calls } = source();
    const e = env();
    const copied = copyText(URL, field, e);
    // Before anything is awaited: still inside the click.
    expect(e.execCopy).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["focus", "select", "range"]);
    expect(field.setSelectionRange).toHaveBeenCalledWith(0, URL.length);
    expect(await copied).toBe(true);
  });

  it("falls back to the selection when the API refuses", async () => {
    const writeText = vi.fn(async () => {
      throw new DOMException("Write permission denied.", "NotAllowedError");
    });
    const { field } = source();
    const e = env({ clipboard: { writeText } });
    expect(await copyText(URL, field, e)).toBe(true);
    expect(e.execCopy).toHaveBeenCalledTimes(1);
  });

  it("reports failure when the command does not copy or throws", async () => {
    expect(await copyText(URL, source().field, env({ execCopy: vi.fn(() => false) }))).toBe(false);
    expect(
      await copyText(
        URL,
        source().field,
        env({
          execCopy: vi.fn(() => {
            throw new Error("not supported");
          }),
        }),
      ),
    ).toBe(false);
  });

  it("does not copy from a missing field, or one holding other text", async () => {
    const e = env();
    expect(await copyText(URL, null, e)).toBe(false);
    expect(await copyText(URL, source("something else").field, e)).toBe(false);
    expect(e.execCopy).not.toHaveBeenCalled();
  });
});
