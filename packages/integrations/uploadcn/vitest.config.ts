import { libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(libraryTests({ tsx: true, environment: "happy-dom" }))
