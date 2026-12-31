import { testDatabase } from "@better-apps/testing/database"
import { testIdentity } from "@better-apps/testing/identity"
import { webhooks, type SendWebhook } from "@better-apps/webhooks"
import { BetterAppsError, createBetterApps, defineEvent } from "better-apps"
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it } from "vite-plus/test"
import { connectionString, createAzure, key, namespace, policyName, queueName } from "../test/azure.js"
import { azureServiceBus, type AzureServiceBusInput } from "./index.js"

const azure = createAzure()
beforeAll(() => azure.server.listen({ onUnhandledFrame: "error" }))
beforeEach(() => azure.reset())
afterAll(() => azure.server.close())

const adapter = azureServiceBus()
const input: AzureServiceBusInput = { type: "azureServiceBus", connectionString }
const settings = { namespace, queueName, policyName }

const send = async (messages: readonly { id: string; body: string }[], credentials: string | null = key) =>
  adapter.send(messages, {
    settings,
    credentials,
    orgId: "acme",
    destinationId: "destination",
    fetch,
    signal: AbortSignal.timeout(5000)
  })

const one = [{ id: "event_1", body: "{}" }]

describe("what a customer fills in", () => {
  it("is split into what's shown and the key", () => {
    expect(adapter.parse(input)).toEqual({ settings, credentials: key })
  })

  it.each([
    ["orders", "Copy the whole primary connection string from Azure. It starts with Endpoint=sb://."],
    [undefined, "Copy the whole primary connection string from Azure. It starts with Endpoint=sb://."],
    [
      connectionString.replace(/;EntityPath=.*/, ""),
      "This connection string opens every queue in your namespace. Use one from a policy on the queue itself."
    ]
  ])("can't be %j", (wrong, message) => {
    const parse = () => adapter.parse({ ...input, connectionString: wrong } as AzureServiceBusInput)
    expect(parse).toThrow(BetterAppsError)
    expect(parse).toThrow(
      expect.objectContaining({
        code: "INVALID_INPUT",
        message,
        issues: [{ message, path: ["queue", "connectionString"] }]
      })
    )
  })
})

describe("a call", () => {
  it("has each event as a message of its own, with its ID", async () => {
    const body = `{"id":"1","data":{"text":"Ærø \\"1\\""}}`
    const results = await send([
      { id: "event_1", body },
      { id: "x".repeat(129), body: "{}" }
    ])
    expect(results).toEqual(Array(2).fill({ statusCode: 201, body: "", retryAfter: null }))
    expect(azure.calls).toEqual([
      [
        { Body: body, BrokerProperties: { MessageId: "event_1" } },
        { Body: "{}", BrokerProperties: {} }
      ]
    ])
  })

  it("is refused with another key, for each of its events", async () => {
    const results = await send([...one, { id: "event_2", body: "{}" }], "another one")
    expect(results).toHaveLength(2)
    results.forEach((result) =>
      expect(result).toMatchObject({ statusCode: 401, body: expect.stringContaining("InvalidSignature") })
    )
    await expect(send(one, null)).rejects.toThrow("has no key")
  })

  it("says when a queue is full or gone", async () => {
    azure.answer(new Response("The quota has been exceeded.", { status: 403 }))
    expect(await send(one)).toEqual([{ statusCode: 403, body: "The quota has been exceeded.", retryAfter: null }])
    azure.answer(new Response(null, { status: 410 }))
    expect(await send(one)).toEqual([{ statusCode: 410, body: "", retryAfter: null }])
  })

  it.each([
    [
      503,
      {},
      "The request was terminated because the entity is being throttled. Error code: 50009. Please wait 2 seconds and try again.",
      2
    ],
    [429, {}, "Too many.", null],
    [429, { "retry-after": "7" }, "Please wait 2 seconds and try again.", 7]
  ])("says how long to wait when there were too many, with a %i", async (status, headers, body, retryAfter) => {
    azure.answer(new Response(body, { status, headers }))
    expect(await send(one)).toEqual([{ statusCode: 429, body, retryAfter }])
  })

  it("keeps how long to wait when Azure is down", async () => {
    azure.answer(new Response("", { status: 503, headers: { "retry-after": "30" } }))
    expect(await send(one)).toEqual([{ statusCode: 503, body: "", retryAfter: 30 }])
  })
})

describe("in an app", () => {
  /** The app's own way to make requests, which the mock can answer. */
  const sendWebhook: SendWebhook = async ({ url, headers, body }) => {
    const response = await fetch(url, { method: "POST", headers, body })
    return { statusCode: response.status, body: await response.text(), retryAfter: null }
  }

  const open = () => {
    const identity = testIdentity([{ id: "alex", name: "Alex", orgId: "acme", roles: ["owner"] }])
    const app = createBetterApps({
      database: testDatabase(),
      identity,
      events: { "order.paid": defineEvent<{ order: { id: string } }>({ getOrgId: () => "acme" }) },
      features: [
        webhooks({
          encryptionKey: "a key for tests only, which is long enough",
          queues: [azureServiceBus()],
          send: sendWebhook
        })
      ]
    })
    return { app, as: { actor: identity.actor("alex") } }
  }

  it("puts events in the customer's queue", async () => {
    const { app, as } = open()
    const { destination, secret } = await app.api.webhooks.create({ queue: input, events: ["*"] }, as)
    expectTypeOf(destination.queue).toEqualTypeOf<{
      type: "azureServiceBus"
      namespace: string
      queueName: string
      policyName: string
    } | null>()
    expect(destination.queue).toEqual({ type: "azureServiceBus", ...settings })
    expect(secret).toBeNull()

    await app.emit("order.paid", { order: { id: "one" } })
    await app.emit("order.paid", { order: { id: "two" } })
    await app.deliverEvents()
    const messages = azure.calls.flat().map(({ Body, BrokerProperties }) => ({ ...JSON.parse(Body), BrokerProperties }))
    expect(messages).toHaveLength(2)
    messages.forEach(({ id, type, isTest, BrokerProperties }) => {
      expect({ type, isTest }).toEqual({ type: "order.paid", isTest: false })
      expect(BrokerProperties).toEqual({ MessageId: id })
    })
    const { deliveries } = await app.api.webhooks.listDeliveries({ destinationId: destination.id }, as)
    expect(deliveries.map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("shows why a key doesn't work, and never the key", async () => {
    const { app, as } = open()
    const wrong = { ...input, connectionString: connectionString.replace(key, "b3RoZXI=") }
    const { destination } = await app.api.webhooks.create({ queue: wrong, events: ["*"] }, as)
    const { delivery, attempt } = await app.api.webhooks.sendTest({ destinationId: destination.id }, as)
    expect(attempt).toMatchObject({ status: "failed", statusCode: 401 })
    const { attempts } = await app.api.webhooks.listAttempts({ deliveryId: delivery.id }, as)
    expect(attempts[0]!.responseBody).toContain("InvalidSignature")
    expect(JSON.stringify([destination, delivery, attempts])).not.toContain("b3RoZXI=")
  })
})
