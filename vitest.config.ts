import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The desktop release tree has no workspace install step, so resolve the
// shared package straight from source for the unit tests.
export default defineConfig({
  resolve: {
    alias: {
      "@resonance/shared": fileURLToPath(new URL("./packages/shared/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["apps/**/*.test.ts"],
  },
});