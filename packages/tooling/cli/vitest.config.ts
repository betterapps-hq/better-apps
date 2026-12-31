import { defineConfig } from "vite-plus"
import { libraryTests } from "../../tooling/testing/src/libraryTests.js"

export default defineConfig(
  libraryTests({
    // Better Auth covers its vendored code. The bin entry point only calls run().
    coverageExclude: ["src/vendor/**", "src/bin.ts"]
  })
)
