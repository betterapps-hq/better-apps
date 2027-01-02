import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth"
import { enabled, providers } from "../../../tooling/adapter-test/test/sql"
import { generatedD1 } from "../test/d1"
import { generatedKysely } from "../test/generated"

await betterAuthTests("kysely-d1", generatedD1)

for (const provider of [...providers, "node:sqlite"] as const) {
  if (provider === "node:sqlite" || enabled(provider)) {
    await betterAuthTests("kysely-" + provider, (schema) => generatedKysely(provider, schema))
  }
}
