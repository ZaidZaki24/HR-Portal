import { defineConfig } from "vitest/config";

// Unit tests only (src/**/*.test.ts). Browser tests are Playwright, in e2e/.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
