import { databaseTests, libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) =>
  libraryTests({ tsx: true, ...databaseTests(mode), setupFiles: ["test/patient.ts"] })
)
