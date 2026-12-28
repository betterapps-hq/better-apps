import { defineEvent, defineFeature } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import { add, minutes, receiver, setup, stopTheClock, travel } from "../test/app.js"
import { fromShopify, fromStripe, shopifySecret, stripeEvent, stripeSecret } from "../test/senders.js"
import type { SourceOptions } from "./defineSource.js"
import { NonRetryableError, shopify, stripe } from "./sources.js"

/** What a service of the app's own takes. */
type OwnOptions = Extract<SourceOptions, { secret: unknown }>

stopTheClock()

type Payload = { data: { orgId?: string } }

/** An app that hands on what Stripe says about one of its organizations. */
const forwarding = (options: Partial<OwnOptions> = {}, extra: Parameters<typeof setup>[1] = {}) =>
  setup(
    {
      sources: {
        billing: stripe({
          secret: stripeSecret,
          events: ["invoice.paid", "invoice.sent"],
          forward: true,
          getOrgId: ({ event }) => (event.payload as Payload).data.orgId ?? null,
          ...options
        })
      }
    },
    extra
  )

const about = (orgId: string | null, id = "evt_1", type = "invoice.paid") =>
  fromStripe({ body: stripeEvent(id, type, orgId === null ? {} : { orgId, amount: 120 }) })

const globexReceiver = "https://hooks.example.com/globex"

describe("what a source hands on", () => {
  it("goes to the destinations of its organization that chose it, once", async () => {
    const t = forwarding()
    await add(t, { events: ["billing.invoice.paid"] })
    await add(t, { url: globexReceiver, userId: "gus" })
    await t.post("billing", about("acme"))
    await t.settle()
    await t.post("billing", about("acme"))
    await t.post("billing", about("acme", "evt_2", "invoice.sent"))
    await t.settle()

    const [row] = await t.receivedRows()
    expect(t.receivers.requests.map(({ url, event }) => [url, event])).toEqual([
      [
        receiver,
        {
          id: row!.id,
          type: "billing.invoice.paid",
          timestamp: "2027-01-04T08:00:00.000Z",
          orgId: "acme",
          author: null,
          isTest: false,
          data: { id: "evt_1", type: "invoice.paid", data: { orgId: "acme", amount: 120 } }
        }
      ]
    ])
    expect((await t.receivedRows()).map(({ orgId, status }) => [orgId, status])).toEqual([
      ["acme", "handled"],
      ["acme", "handled"]
    ])
  })

  it("only goes to the app's own destinations when it's about no organization", async () => {
    const t = forwarding()
    await add(t)
    await t.api.create({ url: "https://log.example.com/all", events: ["*"], allOrgs: true })
    await t.post("billing", about(null))
    await t.post("billing", about("", "evt_2"))
    await t.settle()
    expect(t.receivers.requests.map(({ url }) => url)).toEqual([
      "https://log.example.com/all",
      "https://log.example.com/all"
    ])
  })

  it("isn't handed on twice when the app's own code fails after it", async () => {
    let isFixed = false
    const handle = vi.fn<NonNullable<SourceOptions["handle"]>>(() => {
      if (!isFixed) {
        throw new Error("The plans are locked")
      }
    })
    const t = forwarding({ handle })
    await add(t)
    await t.post("billing", about("acme"))
    await t.settle()
    isFixed = true
    travel(minutes(1))
    await t.run()
    expect(handle.mock.calls.map(([{ event }]) => event.orgId)).toEqual(["acme", "acme"])
    expect(t.receivers.requests).toHaveLength(1)
    expect(await t.eventRows()).toHaveLength(1)
  })

  it("waits when nobody knows yet whose it is", async () => {
    let isKnown = false
    const t = forwarding({
      getOrgId: ({ event }) => {
        if (!isKnown) {
          throw (event.payload as { id: string }).id === "evt_1"
            ? new Error("The customers can't be read")
            : new NonRetryableError("Nobody here has this customer")
        }
        return "acme"
      }
    })
    await add(t)
    await t.post("billing", about("acme"))
    await t.post("billing", about("acme", "evt_2"))
    await t.settle()
    expect((await t.receivedRows()).map(({ status, error }) => `${status}: ${error}`).sort()).toEqual([
      "failed: Nobody here has this customer",
      "pending: The customers can't be read"
    ])
    expect(t.receivers.requests).toEqual([])
    isKnown = true
    travel(minutes(1))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("can be chosen by name, with dots for what the sender has as a slash", async () => {
    const t = setup({
      sources: {
        shops: shopify({ secret: shopifySecret, events: ["orders/create"], forward: true, getOrgId: () => "acme" })
      }
    })
    const { eventTypes } = await t.api.listEventTypes(undefined, t.as("alex"))
    expect(eventTypes).toContainEqual({ feature: "webhooks", type: "shops.orders.create", hasExample: false })
    await add(t, { events: ["shops.orders.create"] })
    await expect(add(t, { events: ["shops.orders.paid"] })).rejects.toMatchObject({ code: "INVALID_INPUT" })
    await t.post("shops", fromShopify())
    await t.settle()
    expect(t.receivers.requests.map(({ event }) => event.type)).toEqual(["shops.orders.create"])
  })

  it("can't have the name of an event that the app has already", () => {
    const orders = defineFeature({
      id: "orders",
      events: { "billing.invoice.paid": defineEvent({ getOrgId: () => null }) }
    })
    expect(() => forwarding({}, { features: [orders] })).toThrow("billing.invoice.paid")
  })
})
