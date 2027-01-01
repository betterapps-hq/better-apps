import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { enabled, providers } from "../../../tooling/adapter-test/test/sql.js"
import { prismaFixture } from "../test/generated.js"

for (const provider of providers) {
  if (enabled(provider)) {
    const { setup } = prismaFixture(provider, "better-auth-" + provider)
    await betterAuthTests("prisma-" + provider, setup)
  }
}
