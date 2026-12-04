// Copies the browser builds of the whitelisted third-party libraries from
// node_modules into public/vendor/ (SPEC §8.1). Run with `pnpm vendor`.
// The output is committed, so builds and deployments never depend on it.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "vendor");

// `fields` are package.json keys that point at a script-tag build; `fallbacks`
// are the known locations, used when a field is missing or renamed.
const LIBS = [
  {
    pkg: "@tailwindcss/browser",
    out: "tailwind.js",
    fields: ["browser", "main"],
    fallbacks: ["dist/index.global.js"],
  },
  {
    pkg: "lucide",
    out: "lucide.js",
    fields: ["unpkg", "jsdelivr"],
    fallbacks: ["dist/umd/lucide.min.js", "dist/umd/lucide.js"],
  },
  {
    pkg: "chart.js",
    out: "chart.js",
    fields: ["unpkg", "jsdelivr"],
    fallbacks: ["dist/chart.umd.min.js", "dist/chart.umd.js"],
  },
];

function fail(message) {
  console.error(`copy-vendor: ${message}`);
  process.exit(1);
}

async function copy(lib) {
  const pkgDir = path.join(root, "node_modules", lib.pkg);
  const manifestPath = path.join(pkgDir, "package.json");
  if (!existsSync(manifestPath)) fail(`${lib.pkg} is not installed; run pnpm install first`);

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const candidates = [
    ...lib.fields.map((field) => manifest[field]).filter((value) => typeof value === "string"),
    ...lib.fallbacks,
  ];
  const source = candidates
    .map((candidate) => path.join(pkgDir, candidate))
    .find((candidate) => existsSync(candidate));
  if (!source) fail(`no browser build found for ${lib.pkg} (tried ${candidates.join(", ")})`);

  let code = await readFile(source, "utf8");
  // Generated apps load these with a plain <script src>; an ES module would not run.
  if (/^(?:import|export)\s/m.test(code)) {
    fail(`${path.relative(root, source)} looks like an ES module, not a script-tag build`);
  }
  // Source maps are not copied; drop the reference so DevTools does not 404.
  code = code.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, "\n");

  await writeFile(path.join(outDir, lib.out), code);
  const size = `${(Buffer.byteLength(code) / 1024).toFixed(0)}KB`;
  console.log(
    `${lib.pkg}@${manifest.version}  ${path.relative(pkgDir, source)} -> public/vendor/${lib.out}  (${size})`,
  );
}

await mkdir(outDir, { recursive: true });
for (const lib of LIBS) await copy(lib);
