import { defineConfig } from "vite-plus"
import { libraryTests } from "../../tooling/testing/src/libraryTests"

export default defineConfig(
  libraryTests({ exclude: process.env.BETTER_APPS_TEST_EXTENDED === "1" ? [] : ["src/mongo.test.ts"] })
)
