import { defineConfig } from "vite-plus"
export default defineConfig(({ mode }) => ({
  test: {
    fsModuleCachePath: "node_modules/.vitest-cache",
    // No test here checks speed, so the limit only ends one that hangs. The default 5 seconds can run out on a busy
    // computer.
    testTimeout: 30_000,
    // The first D1 test's hook starts Cloudflare's runtime, which can take longer still.
    hookTimeout: 60_000,
    environment: "node",
    include: ["src/**/*.test.ts"],
    // `vitest --mode servers` runs the tests against the database servers in test/compose.yaml too.
    env: mode === "servers" ? { BETTER_APPS_TEST_SERVERS: "1" } : {},
    // The files share the servers' one database, and each test starts by emptying it.
    fileParallelism: mode !== "servers",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
    }
  }
}))
