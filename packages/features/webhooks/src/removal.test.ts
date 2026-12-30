import { setupFeature } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import { add, hours, minutes, receiver, setup, stopTheClock, type TestApp } from "../test/app.js"
import { createLatch } from "../test/receivers.js"
import { fromStripe, stripeEvent, stripeSecret } from "../test/senders.js"
import { stripe } from "./sources.js"

stopTheClock()

/** Fills a destination's log, as months of events do. */
async function fillLog(t: TestApp, destinationId: string, count: number, orgId = "acme") {
  const now = new Date()
  const ids = Array.from({ length: count }, () => crypto.randomUUID())
  for (let index = 0; index < count; index += 50) {
    const part = ids.slice(index, index + 50)
    await t.db.createMany({
      model: "webhooks.event",
      data: part.map((id) => ({
        id,
        type: "invoice.paid",
        orgId,
        author: null,
        data: null,
        timestamp: now,
        createdAt: now
      }))
    })
    await t.db.createMany({
      model: "webhooks.delivery",
      data: part.map((eventId) => ({
        id: crypto.randomUUID(),
        eventId,
        destinationId,
        status: "delivered",
        attemptCount: 1,
        nextAttemptTime: null,
        createdAt: now
      }))
    })
  }
}

describe("removing a destination with a long log", () => {
  it("hides it at once, and deletes the log a part at a time", async () => {
    const t = setup()
    const { destination } = await add(t)
    await fillLog(t, destination.id, 1200)
    await t.api.remove({ destinationId: destination.id }, t.as("alex"))
    expect((await t.api.list(undefined, t.as("alex"))).destinations).toEqual([])
    expect(await t.db.count({ model: "webhooks.delivery" })).toBe(700)
    expect(await t.secretRows()).toEqual([])
    await t.run()
    expect(await t.db.count({ model: "webhooks.delivery" })).toBe(0)
    expect(await t.destinationRows()).toEqual([])
    expect(t.events("destination.removed")).toHaveLength(1)
    expect(t.errors).toEqual([])
  })

  it("is no problem for a request that's under way", async () => {
    const t = setup()
    const { destination } = await add(t)
    const answer = createLatch()
    t.receivers.set(receiver, async () => answer.opened.then(() => 500))
    const paying = t.pay()
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(1), { timeout: 20_000 })
    await t.api.remove({ destinationId: destination.id }, t.as("alex"))
    answer.open()
    await paying
    await t.runFor(minutes(5))
    expect(t.errors).toEqual([])
    expect(t.receivers.requests).toHaveLength(1)
    expect(await t.db.count({ model: "webhooks.attempt" })).toBe(0)
  })
})

describe("removeOrganization", () => {
  it("removes what an organization has, a part at a time, and nothing of others", async () => {
    const t = setup()
    const { destination } = await add(t)
    await add(t)
    const other = await add(t, { userId: "gus" })
    const all = await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    await t.pay()
    await t.pay({ orgId: "globex" })
    await fillLog(t, destination.id, 600)
    await t.run()

    let parts = 0
    let isDone = false
    while (!isDone) {
      const { done } = await t.api.removeOrganization({ orgId: "acme" })
      isDone = done
      parts += 1
      // From the first part on, nothing is sent any more.
      const { destinations } = await t.api.list({ orgId: "acme" })
      expect(destinations).toEqual([])
      expect(parts).toBeLessThan(10)
    }
    expect(parts).toBeGreaterThan(2)
    expect((await t.destinationRows()).map(({ id }) => id).sort()).toEqual(
      [other.destination.id, all.destination.id].sort()
    )
    // Its events are also gone from the log of a destination that hears from every organization.
    const kept = (await t.eventRows()).filter(({ type }) => type !== "")
    expect(kept.map(({ orgId }) => orgId)).toEqual(["globex"])
    expect(await t.deliveryRows()).toHaveLength(2)
    expect(t.events("destination.removed")).toHaveLength(2)
    expect(await t.api.removeOrganization({ orgId: "acme" })).toEqual({ done: true })
    expect(t.errors).toEqual([])
  })

  it("never sends its events again, and keeps the one that says it's gone", async () => {
    let isBroken = true
    const ledger = setupFeature({ events: {} }).defineFeature({
      id: "ledger",
      on: {
        app: {
          "invoice.paid": () => {
            if (isBroken) {
              throw new Error("The ledger is away.")
            }
          }
        }
      }
    })
    const t = setup({}, { features: [ledger] })
    await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    await t.pay({ id: "erased" })
    await t.pay({ id: "kept" })
    const kept = (await t.eventRows()).find(({ data }) => JSON.stringify(data).includes('"kept"'))!
    expect(await t.api.removeOrganization({ orgId: "acme", exceptEventId: kept.id })).toEqual({ done: true })
    expect(await t.deliveryRows()).toMatchObject([{ eventId: kept.id }])
    isBroken = false
    await t.runFor(hours(1))
    expect(t.receivers.requests).toHaveLength(2)
    expect((await t.eventRows()).filter(({ type }) => type !== "")).toMatchObject([{ id: kept.id }])
    expect(await t.api.removeOrganization({ orgId: "acme" })).toEqual({ done: true })
    expect(await t.deliveryRows()).toEqual([])
  })

  it("removes what came in about it too", async () => {
    const orgOf = ({ event }: { event: { payload: unknown } }) => (event.payload as { data: string }).data
    const t = setup({
      sources: { stripe: stripe({ secret: stripeSecret, getOrgId: orgOf, handle: () => undefined }) }
    })
    for (const [id, orgId] of [
      ["evt_1", "acme"],
      ["evt_2", "globex"],
      ["evt_3", "acme"]
    ] as const) {
      await t.post("stripe", fromStripe({ body: stripeEvent(id, "invoice.paid", orgId) }))
    }
    await t.settle()
    expect(await t.api.removeOrganization({ orgId: "acme" })).toEqual({ done: true })
    expect((await t.receivedRows()).map(({ externalId }) => externalId)).toEqual(["evt_2"])
  })

  it("is only for the app's own server", async () => {
    const t = setup()
    for (const path of ["/removeOrganization", "/remove-organization", "/organizations/acme"]) {
      expect((await t.fetch("POST", path, { body: { orgId: "acme" }, userId: "alex" })).status).toBe(404)
    }
  })
})

describe("removeUser", () => {
  it("forgets who added a destination, and keeps it", async () => {
    const t = setup()
    const { destination } = await add(t)
    const other = await add(t, { userId: "gus" })
    expect(await t.api.removeUser({ userId: "alex" })).toEqual({ done: true })
    const rows = new Map((await t.destinationRows()).map((row) => [row.id, row.createdBy]))
    expect(rows).toEqual(
      new Map([
        [destination.id, null],
        [other.destination.id, "gus"]
      ])
    )
  })
})
