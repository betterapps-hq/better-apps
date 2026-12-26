import { defineConfig } from "vite-plus"

/** The databases that `vp test --mode` can name, besides SQLite in memory. */
const providers: Record<string, string> = { d1: "sqlite", postgres: "pg", mysql: "mysql" }

export default defineConfig(({ mode }) => {
  const provider = providers[mode]
  if (provider) {
    process.env["BETTER_APPS_TEST_PROVIDER"] = provider
  }
  return {
    test: {
      fsModuleCachePath: "node_modules/.vitest-cache",
      // No test here checks speed, so the limits only end one that hangs. The defaults, 5 and 10 seconds, can run out
      // on a busy computer.
      testTimeout: provider ? 120_000 : 30_000,
      hookTimeout: provider ? 60_000 : 30_000,
      environment: "node",
      include: ["src/**/*.test.{ts,tsx}"],
      env: provider ? { BETTER_APPS_TEST_DATABASE: mode, BETTER_APPS_TEST_PROVIDER: provider } : {},
      setupFiles: ["test/patient.ts"],
      globalSetup: provider ? ["test/prepare.ts"] : [],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: ["src/**/*.test.{ts,tsx}"],
        thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
      }
    }
  }
})
