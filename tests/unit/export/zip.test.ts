import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

import { planExport } from "@/lib/export/bundle";
import { buildZip, ZIP_OPTIONS } from "@/lib/export/zip";

const bundle = planExport({
  title: "Budget",
  slug: null,
  version: { number: 2, summary: "s" },
  requirements: { items: ["R"], fromCurrentPlan: false },
  files: {
    "index.html": '<script src="/vendor/tailwind.js"></script><script src="js/app.js"></script>',
    "js/app.js": "localStorage.setItem('budget:n', '1');\n",
  },
  now: new Date(2026, 11, 4),
  siteUrl: "https://example.test",
});

const LIBRARY = new Uint8Array([0x2f, 0x2a, 0x74, 0x77, 0x2a, 0x2f, 0x00, 0xff]);

/** Packs the bundle and reads it back as a real zip. */
async function roundTrip(loadVendor = vi.fn(async () => LIBRARY)) {
  const zip = await buildZip(bundle, loadVendor);
  const bytes = await zip.generateAsync({ type: "uint8array", ...ZIP_OPTIONS });
  return { read: await JSZip.loadAsync(bytes), loadVendor };
}

describe("buildZip", () => {
  it("holds exactly the planned files, in one folder named like the zip", async () => {
    const { read } = await roundTrip();
    const entries = Object.values(read.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name)
      .sort();
    expect(entries).toEqual([
      "budget-v2/README.md",
      "budget-v2/index.html",
      "budget-v2/js/app.js",
      "budget-v2/vendor/tailwind.js",
    ]);
  });

  it("stores the text files as planned and the library byte for byte", async () => {
    const { read } = await roundTrip();
    expect(await read.file("budget-v2/index.html")?.async("string")).toBe(bundle.files["index.html"]);
    expect(await read.file("budget-v2/js/app.js")?.async("string")).toBe(bundle.files["js/app.js"]);
    expect(await read.file("budget-v2/vendor/tailwind.js")?.async("uint8array")).toEqual(LIBRARY);
  });

  it("keeps Chinese text intact", async () => {
    const { read } = await roundTrip();
    expect(await read.file("budget-v2/README.md")?.async("string")).toContain("双击 `index.html`");
  });

  it("fetches only the libraries in use", async () => {
    const { loadVendor } = await roundTrip();
    expect(loadVendor.mock.calls).toEqual([["/vendor/tailwind.js"]]);
  });

  it("fails as a whole when a library cannot be loaded", async () => {
    await expect(buildZip(bundle, async () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  });
});
