// How the app sets itself up where Cloudflare serves its domains. The other tests run it the way it is on a computer.
import { cloudflareHostnames } from "@better-apps/hostnames-cloudflare"
import { expect, it, vi } from "vite-plus/test"
import { env } from "void/env"

const settings = {
  VITE_FORMS_URL: "https://forms.example.com",
  CLOUDFLARE_API_TOKEN: "a-token",
  CLOUDFLARE_ZONE_ID: "a-zone",
  FORMS_ZONE: "btap.app",
  TURNSTILE_SECRET_KEY: "a-secret",
  BETTER_AUTH_SECRET: "a-long-enough-secret-for-sessions-in-tests",
  ATTACHMENTS_SECRET: "a-long-enough-secret-for-downloads-in-tests",
  WEBHOOKS_KEY: "a-long-enough-key-for-webhooks-in-tests"
}

vi.mock("@better-apps/hostnames-cloudflare", async (original) => {
  const real = await original<typeof import("@better-apps/hostnames-cloudflare")>()
  return { ...real, cloudflareHostnames: vi.fn<typeof real.cloudflareHostnames>(real.cloudflareHostnames) }
})

it("serves organizations’ domains through Cloudflare, and checks who signs up", async () => {
  Object.assign(env, settings)
  const { hasLocalDomains, restoreLocalDomains, linkHosts } = await import("./app.server")
  const { auth } = await import("./auth.server")
  expect(hasLocalDomains).toBe(false)
  expect(vi.mocked(cloudflareHostnames).mock.calls).toMatchObject([
    [{ apiToken: "a-token", zoneId: "a-zone", zone: "btap.app", target: "customers.btap.app" }]
  ])
  await restoreLocalDomains(["anyone"])
  expect(await linkHosts.hosts.resolve({ hostname: "btap.app" })).toBe("app")
  expect(auth.options.plugins?.map(({ id }) => id)).toContain("captcha")
})
