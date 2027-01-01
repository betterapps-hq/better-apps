import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { memoryAdapter } from "./index.js"

await betterAuthTests("memory", (schema) => ({
  open: (generateId) => memoryAdapter({ generateId })({ schema })
}))
