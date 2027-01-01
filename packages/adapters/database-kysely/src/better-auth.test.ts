import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { enabled, providers } from "../../../tooling/adapter-test/test/sql.js"
import { generatedD1 } from "../test/d1.js"
import { generatedKysely } from "../test/generated.js"

await betterAuthTests("kysely-d1", generatedD1)

for (const provider of [...providers, "node:sqlite"] as const) {
  if (provider === "node:sqlite" || enabled(provider)) {
    await betterAuthTests("kysely-" + provider, (schema) => generatedKysely(provider, schema))
  }
}
