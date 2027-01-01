import { attachments } from "@better-apps/attachments"
import { domains } from "@better-apps/domains"
import { presence } from "@better-apps/presence"
import { webhooks } from "@better-apps/webhooks"
import { createBetterApps, localIdentity } from "better-apps"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { azure, runAzure } from "./index.js"

afterEach(() => vi.unstubAllEnvs())

it("binds the configured Azure clients at startup without using cloud credentials during planning", async () => {
  const app = createBetterApps({
    name: "invoices",
    identity: localIdentity(),
    provider: azure({ region: "eastus" }),
    subjects: { invoice: { getOrgId: () => null, canView: () => false } },
    features: [
      attachments({ standalone: {} }),
      domains({ custom: true }),
      presence({ subjects: { invoice: {} } }),
      webhooks()
    ]
  })
  vi.stubEnv("BETTER_APPS_STORAGE_ACCOUNT", undefined)
  expect(app.deployment.plan("dev").region).toBe("eastus")
  expect(() => app.api).toThrow("BETTER_APPS_STORAGE_ACCOUNT")
  for (const [key, value] of Object.entries({
    STORAGE_ACCOUNT: "invoices",
    STORAGE_CONTAINER: "docs",
    WEBHOOK_KEY: "a".repeat(32),
    RESOURCE_GROUP: "group",
    FRONT_DOOR: "profile",
    ENDPOINT: "endpoint",
    TARGET: "edge.example.org",
    ORIGIN_GROUP: "origin",
    PUBSUB_HOST: "test.webpubsub.azure.com",
    PUBSUB_KEY: "test",
    REDIS_HOST: "test.example.org",
    REDIS_KEY: "test"
  })) {
    vi.stubEnv("BETTER_APPS_" + key, value)
  }
  vi.stubEnv("AZURE_CLIENT_ID", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
  vi.stubEnv("AZURE_SUBSCRIPTION_ID", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
  expect(app.api.presence).toBeDefined()
  const response = await app.handler(new Request("https://app.example.org/_better-apps/presence"))
  expect(response.status).toBe(403)
  expect((await app.handler(new Request("https://app.example.org/unknown"))).status).toBe(404)
  await expect(runAzure(app, "invalid")).rejects.toThrow("Choose")
  vi.stubEnv("BETTER_APPS_ORIGIN", "https://app.example.org")
  vi.stubEnv("BETTER_APPS_PG_HOST", undefined)
  await expect(runAzure(app, "serve")).rejects.toThrow("BETTER_APPS_PG_HOST")
})
