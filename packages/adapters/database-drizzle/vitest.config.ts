import { defineConfig } from "vite-plus"
import { libraryTests } from "../../tooling/testing/src/libraryTests.js"

export default defineConfig(({ mode }) =>
  libraryTests({
    // The first D1 test starts Cloudflare's runtime.
    exclude: process.env.BETTER_APPS_PERF === "1" ? [] : ["src/performance.test.ts"],
    hookTimeout: 60_000,
    env: mode === "servers" ? { BETTER_APPS_TEST_SERVERS: "1" } : {},
    // Each test empties the database shared by the servers' test files.
    fileParallelism: mode !== "servers"
  })
)
