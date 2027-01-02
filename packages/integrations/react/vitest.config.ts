import { defineConfig } from "vite-plus"
import { libraryTests } from "../../tooling/testing/src/libraryTests"

export default defineConfig(libraryTests({ tsx: true, environment: "happy-dom" }))
