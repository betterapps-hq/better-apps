import { databaseTests, libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) =>
  libraryTests({
    ...databaseTests(mode),
    // These run only in the database-specific modes.
    coverageExclude: ["src/{connections,server,startServer,tables}.ts"]
  })
)
