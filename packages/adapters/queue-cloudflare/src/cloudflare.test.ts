import { testDatabase } from "@better-apps/testing/database"
import { testIdentity } from "@better-apps/testing/identity"
import { webhooks, type SendWebhook } from "@better-apps/webhooks"
import { createApiMock } from "@buildkitgg/api-mocker"
import { BetterAppsError, createBetterApps, defineEvent } from "better-apps"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it } from "vite-plus/test"
import { cloudflareQueues, type CloudflareQueueInput } from "./index.js"

const server = setupServer()
const bodies: unknown[] = []
const cloudflare = createApiMock(server, (body) => void bodies.push(body))
beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
afterEach(() => {
  bodies.length = 0
  cloudflare.reset()
})
afterAll(() => server.close())

const accountId = "0123456789abcdef0123456789abcdef"
const queueId = "fedcba9876543210fedcba9876543210"
const apiToken = "a-token_that.nobody-may-see"
const input: CloudflareQueueInput = { type: "cloudflareQueues", accountId, queueId, apiToken }
const address = `https://api.cloudflare.com/client/v4/accounts/${accountId}/queues/${queueId}/messages/batch`
const accepted = { data: { success: true, errors: [], messages: [], result: { metadata: {} } } }

const adapter = cloudflareQueues()

const send = async (bodies: readonly string[]) =>
  adapter.send(
    bodies.map((body, index) => ({ id: `event_${index}`, body })),
    {
      settings: { accountId, queueId },
      credentials: apiToken,
      orgId: "acme",
      destinationId: "destination",
      fetch,
      signal: AbortSignal.timeout(5000)
    }
  )

describe("what a customer fills in", () => {
  it("is split into what's shown and the token", () => {
    expect(adapter.parse(input)).toEqual({ settings: { accountId, queueId }, credentials: apiToken })
    expect(adapter.parse({ ...input, accountId: ` ${accountId}\n`, apiToken: `${apiToken} ` })).toEqual(
      adapter.parse(input)
    )
  })

  it.each([
    ["accountId", "acme", "Copy the account ID from Cloudflare. It has 32 characters."],
    ["accountId", `${accountId}/../x`, "Copy the account ID from Cloudflare. It has 32 characters."],
    ["queueId", "bookings", "Copy the queue ID from Cloudflare, not the queue's name."],
    ["queueId", undefined, "Copy the queue ID from Cloudflare, not the queue's name."],
    ["apiToken", "", "Copy the whole API token from Cloudflare."],
    ["apiToken", `${apiToken}\r\nX-Other: 1`, "Copy the whole API token from Cloudflare."]
  ])("needs a %s other than %j", (field, value, message) => {
    const parse = () => adapter.parse({ ...input, [field]: value } as CloudflareQueueInput)
    expect(parse).toThrow(BetterAppsError)
    expect(parse).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT", message, issues: [{ message, path: ["queue", field] }] })
    )
  })
})

describe("a call", () => {
  it("has each message as JSON, with the token", async () => {
    const calls = cloudflare.post(address, accepted)
    const results = await send([`{"id":"1","data":{"text":"Ærø \\"1\\""}}`, `{"id":"2"}`])
    expect(calls.hits).toBe(1)
    expect(bodies).toEqual([
      {
        messages: [
          { body: { id: "1", data: { text: 'Ærø "1"' } }, content_type: "json" },
          { body: { id: "2" }, content_type: "json" }
        ]
      }
    ])
    expect(results).toHaveLength(2)
    expect(results[1]).toMatchObject({ statusCode: 200, retryAfter: null })
  })

  it("gives what Cloudflare answered for each message", async () => {
    const errors = [{ code: 10_000, message: "Authentication error" }]
    cloudflare.post(address, { status: 403, data: { success: false, errors } })
    const results = await send(["{}", "{}"])
    expect(results).toHaveLength(2)
    results.forEach(({ statusCode, body }) => {
      expect(statusCode).toBe(403)
      expect(body).toContain("Authentication error")
    })
  })

  it("says how long to wait when there were too many", async () => {
    cloudflare.post(address, { status: 429, headers: { "retry-after": "240" } })
    expect(await send(["{}"])).toEqual([{ statusCode: 429, body: "", retryAfter: 240 }])
  })
})

describe("in an app", () => {
  /** The app's own way to make requests, which the mock can answer. */
  const sendWebhook: SendWebhook = async ({ url, headers, body }) => {
    const response = await fetch(url, { method: "POST", headers, body })
    const retryAfter = response.headers.get("retry-after")
    return {
      statusCode: response.status,
      body: await response.text(),
      retryAfter: retryAfter === null ? null : Number(retryAfter)
    }
  }

  const open = () => {
    const identity = testIdentity([{ id: "alex", name: "Alex", orgId: "acme", roles: ["owner"] }])
    const app = createBetterApps({
      database: testDatabase(),
      identity,
      events: {
        "booking.confirmed": defineEvent<{ booking: { id: string } }>({ getOrgId: () => "acme" })
      },
      features: [
        webhooks({
          encryptionKey: "a key for tests only, which is long enough",
          queues: [cloudflareQueues()],
          send: sendWebhook
        })
      ]
    })
    return { app, as: { actor: identity.actor("alex") } }
  }

  it("puts events in the customer's queue", async () => {
    const { app, as } = open()
    cloudflare.post(address, accepted)
    const { destination, secret } = await app.api.webhooks.create({ queue: input, events: ["*"] }, as)
    expectTypeOf(destination.queue).toEqualTypeOf<{
      type: "cloudflareQueues"
      accountId: string
      queueId: string
    } | null>()
    expect(destination.queue).toEqual({ type: "cloudflareQueues", accountId, queueId })
    expect(secret).toBeNull()

    await app.emit("booking.confirmed", { booking: { id: "one" } })
    await app.emit("booking.confirmed", { booking: { id: "two" } })
    await app.deliverEvents()
    expect(bodies).toMatchObject([
      {
        messages: [
          { body: { type: "booking.confirmed", data: { booking: { id: expect.any(String) } } }, content_type: "json" },
          { body: { type: "booking.confirmed", isTest: false }, content_type: "json" }
        ]
      }
    ])
    const { deliveries } = await app.api.webhooks.listDeliveries({ destinationId: destination.id }, as)
    expect(deliveries.map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("shows why a token doesn't work, and never the token", async () => {
    const { app, as } = open()
    const errors = [{ code: 10_000, message: "Authentication error" }]
    cloudflare.post(address, { status: 403, data: { success: false, errors } })
    const { destination } = await app.api.webhooks.create({ queue: input, events: ["*"] }, as)
    const { delivery, attempt } = await app.api.webhooks.sendTest({ destinationId: destination.id }, as)
    expect(attempt).toMatchObject({ status: "failed", statusCode: 403 })
    const { attempts } = await app.api.webhooks.listAttempts({ deliveryId: delivery.id }, as)
    expect(attempts[0]!.responseBody).toContain("Authentication error")
    expect(JSON.stringify([destination, delivery, attempts])).not.toContain(apiToken)
  })
})
