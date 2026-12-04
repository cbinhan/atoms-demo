import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside React Server Components; stub it in tests.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // Lets tests force a garbage collection: some bugs only show once an
    // object that nothing holds on to has really been collected.
    execArgv: ["--expose-gc"],
    include: ["tests/unit/**/*.test.ts", "src/**/*.test.ts"],
  },
});
