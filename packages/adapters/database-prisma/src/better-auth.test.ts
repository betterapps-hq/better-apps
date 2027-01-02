import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth"
import { enabled, providers } from "../../../tooling/adapter-test/test/sql"
import { prismaFixture } from "../test/generated"

for (const provider of providers) {
  if (enabled(provider)) {
    const { setup } = prismaFixture(provider, "better-auth-" + provider)
    await betterAuthTests("prisma-" + provider, setup)
  }
}
