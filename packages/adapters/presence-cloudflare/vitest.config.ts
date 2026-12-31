import { libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(
  libraryTests({
    // The worker tests run these in Cloudflare's runtime, outside this process.
    coverageExclude: ["src/{cloudflare,durable-object,handler,namespace,room}.ts"]
  })
)
