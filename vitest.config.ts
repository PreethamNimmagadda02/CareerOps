import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      // CI installs only the root packages, so `next/server` (under web/) can't load; use a stand-in.
      {
        find: /^next\/server$/,
        replacement: fileURLToPath(new URL("./tests/helpers/next-server.ts", import.meta.url)),
      },
    ],
  },
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reportsDirectory: "coverage",
      include: ["src/lib/**/*.ts"],
      exclude: ["src/cli/**", "src/types.ts"],
    },
  },
});
