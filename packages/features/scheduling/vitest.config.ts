import { databaseTests } from "@better-apps/testing/config"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) => ({
  test: {
    ...databaseTests(mode),
    fsModuleCachePath: "node_modules/.vitest-cache",
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["test/patient.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}"],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 }
    }
  }
}))
