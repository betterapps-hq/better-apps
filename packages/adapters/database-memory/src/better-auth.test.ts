import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth"
import { memoryAdapter } from "./index"

await betterAuthTests("memory", (schema) => ({
  open: (generateId) => memoryAdapter({ generateId })({ schema })
}))
