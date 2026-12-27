import { defineConfig } from "vite-plus"

const tests = "src/**/*.test.{ts,tsx}"
const d1Tests = "src/**/*.d1.test.ts"

export default defineConfig({
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer.
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: "app", include: [tests], exclude: [d1Tests] } },
      // Through Void, on a local D1 database. It's much slower, so these only have what needs real accounts.
      {
        extends: "./vite.config.ts",
        test: { name: "d1", include: [d1Tests], testTimeout: 60_000, hookTimeout: 60_000 }
      }
    ]
  }
})
