// The app as it runs anywhere but in development.
import { page, user } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db } from "void/db"
import { Browser } from "../../test/browser"
import { openSite } from "../../test/site"
import { env } from "../../test/workers"

it("adds no sample space where the demo is off, and offers no accounts to sign in with", async () => {
  vi.stubEnv("DEV", false)
  Object.assign(env, { BETTER_AUTH_SECRET: "b".repeat(32), ATTACHMENTS_SECRET: "a".repeat(32) })
  await openSite()
  const { demoReady } = await import("./demo.server")
  const { getDemoAccounts } = await import("../session/demoAccounts.functions")

  await demoReady()

  expect(await new Browser().ask(() => getDemoAccounts())).toBeNull()
  expect([await db.$count(user), await db.$count(page)]).toEqual([0, 0])
})
