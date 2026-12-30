import { databaseTests } from "@better-apps/testing/config"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) => ({
  test: {
    ...databaseTests(mode),
    fsModuleCachePath: "node_modules/.vitest-cache",
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // These only run when `vp test run --mode <database>` names a database.
      exclude: ["src/**/*.test.ts", "src/{connections,server,startServer,tables}.ts"],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
    }
  }
}))
