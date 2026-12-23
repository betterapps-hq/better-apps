import { defineConfig } from "vite-plus"

export default defineConfig({
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer.
    testTimeout: 30_000,
    environment: "node",
    include: ["src/**/*.test.ts"]
  }
})
