import { describe, expect, it } from "vitest";

import { rewriteHtmlRefs } from "@/lib/export/vendor-paths";

const FILES = {
  "index.html": "",
  "styles.css": "",
  "js/app.js": "",
  "pages/about.html": "",
};

const rewrite = (html: string, filePath = "index.html", files: Record<string, string> = FILES) =>
  rewriteHtmlRefs(html, filePath, files);

describe("rewriteHtmlRefs: libraries", () => {
  it("makes /vendor/ paths relative at the root", () => {
    const result = rewrite(
      '<head><script src="/vendor/tailwind.js"></script></head><body><script src="/vendor/lucide.js"></script></body>',
    );
    expect(result.html).toBe(
      '<head><script src="vendor/tailwind.js"></script></head><body><script src="vendor/lucide.js"></script></body>',
    );
    expect(result.vendor).toEqual(["/vendor/tailwind.js", "/vendor/lucide.js"]);
  });

  it("accepts the relative spellings and drops ?v= and # suffixes", () => {
    const html = [
      '<script src="vendor/chart.js"></script>',
      '<script src="./vendor/lucide.js?v=1"></script>',
      '<script src="/vendor/tailwind.js#x"></script>',
      '<script src=" /vendor/chart.js "></script>',
    ].join("\n");
    expect(rewrite(html).html).toBe(
      [
        '<script src="vendor/chart.js"></script>',
        '<script src="vendor/lucide.js"></script>',
        '<script src="vendor/tailwind.js"></script>',
        '<script src="vendor/chart.js"></script>',
      ].join("\n"),
    );
  });

  it("handles single quotes, no quotes, upper-case tags and attributes", () => {
    const html = "<SCRIPT SRC='/vendor/tailwind.js' defer></SCRIPT><script src=/vendor/lucide.js></script>";
    expect(rewrite(html).html).toBe(
      "<SCRIPT SRC='vendor/tailwind.js' defer></SCRIPT><script src=vendor/lucide.js></script>",
    );
  });

  it("points a page in a folder one level up", () => {
    const result = rewrite('<script src="/vendor/tailwind.js"></script><script src="../vendor/lucide.js?v=2"></script>', "pages/about.html");
    expect(result.html).toBe('<script src="../vendor/tailwind.js"></script><script src="../vendor/lucide.js"></script>');
    expect(result.vendor).toEqual(["/vendor/tailwind.js", "/vendor/lucide.js"]);
  });

  it("leaves a relative vendor/ path of a page in a folder alone: it means pages/vendor/", () => {
    const html = '<script src="vendor/tailwind.js"></script>';
    expect(rewrite(html, "pages/about.html")).toEqual({ html, vendor: [] });
  });

  it("leaves other files under /vendor/, external URLs and lookalikes alone", () => {
    const html = [
      '<script src="/vendor/other.js"></script>',
      '<script src="https://cdn.example.com/vendor/tailwind.js"></script>',
      '<script src="//cdn.example.com/vendor/tailwind.js"></script>',
      '<script src="/vendor/tailwind.min.js"></script>',
      '<script src="/vendor/tailwind.js/"></script>',
      '<script src="/vendor//tailwind.js"></script>',
      '<a href="#/vendor/tailwind.js">x</a>',
      '<img src="data:image/svg+xml,/vendor/tailwind.js">',
    ].join("\n");
    expect(rewrite(html)).toEqual({ html, vendor: [] });
  });

  it("does not touch /vendor/ in comments, scripts, styles or text", () => {
    const html = [
      "<!-- <script src=\"/vendor/tailwind.js\"></script> -->",
      '<script>const s = document.createElement("script"); s.src = "/vendor/chart.js";</script>',
      "<style>/* /vendor/lucide.js */</style>",
      "<p>Libraries live in /vendor/tailwind.js</p>",
      '<p data-src="/vendor/tailwind.js">x</p>',
    ].join("\n");
    expect(rewrite(html)).toEqual({ html, vendor: [] });
  });

  it("lists each library once, in whitelist order", () => {
    const html =
      '<script src="/vendor/chart.js"></script><script src="/vendor/tailwind.js"></script><script src="vendor/chart.js"></script>';
    expect(rewrite(html).vendor).toEqual(["/vendor/tailwind.js", "/vendor/chart.js"]);
  });

  it("returns a page without libraries unchanged", () => {
    const html = '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body></body></html>';
    expect(rewrite(html)).toEqual({ html, vendor: [] });
  });
});

describe("rewriteHtmlRefs: root paths to the app's own files", () => {
  it("makes /js/app.js relative, which file:// would look for at the root of the disk", () => {
    const html = '<link rel="stylesheet" href="/styles.css"><script src="/js/app.js"></script>';
    expect(rewrite(html).html).toBe('<link rel="stylesheet" href="styles.css"><script src="js/app.js"></script>');
  });

  it("keeps their query and fragment, encoded again", () => {
    expect(rewrite('<a href="/index.html#/stats">x</a>').html).toBe('<a href="index.html#/stats">x</a>');
    expect(rewrite('<script src="/js/app.js?a=1&amp;b=2"></script>').html).toBe(
      '<script src="js/app.js?a=1&amp;b=2"></script>',
    );
  });

  it("works from a page in a folder", () => {
    expect(rewrite('<script src="/js/app.js"></script>', "pages/about.html").html).toBe(
      '<script src="../js/app.js"></script>',
    );
    expect(rewrite('<a href="/pages/about.html">x</a>', "pages/about.html").html).toBe(
      '<a href="about.html">x</a>',
    );
  });

  it("leaves relative paths, missing files and the bare root alone", () => {
    const html = '<script src="js/app.js"></script><script src="/js/missing.js"></script><a href="/">home</a>';
    expect(rewrite(html)).toEqual({ html, vendor: [] });
  });
});
