// What the log knows about one record: finding what was sent about it, and erasing that.
import { defineEvent, setupFeature } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { add, days, hours, minutes, receiver, setup, start, stopTheClock, travel, type TestApp } from "../test/app.js"
import { codeOf, refusal } from "../test/errors.js"
import { fromStripe, stripeEvent, stripeSecret } from "../test/senders.js"
import type { ListSubjectDeliveriesInput } from "./index.js"
import { stripe } from "./sources.js"

stopTheClock()

const other = "https://other.example.com/hooks"
const north = { subjectType: "customer", subjectId: "north" } as const

/** Every page of what was sent about a record, checked not to repeat anything. */
async function readAll(
  t: TestApp,
  input: Partial<ListSubjectDeliveriesInput> & { destinationId?: string },
  limit: number
) {
  const found: { id: string; createdAt: Date; event: { id: string } }[] = []
  let cursor: string | undefined
  do {
    const { destinationId, ...rest } = { ...north, ...input, limit, cursor }
    const page =
      destinationId === undefined
        ? await t.api.listSubjectDeliveries(rest, t.as("alex"))
        : await t.api.listDeliveries({ ...rest, destinationId }, t.as("alex"))
    expect(page.deliveries.length).toBeLessThanOrEqual(limit)
    found.push(...page.deliveries)
    cursor = page.cursor ?? undefined
  } while (cursor !== undefined)
  expect(new Set(found.map(({ id }) => id)).size).toBe(found.length)
  return found
}

/** Saves many events about a record that no destination got, so that its log is found from what they did get. */
async function makeBusy(t: TestApp) {
  const ids = Array.from({ length: 1100 }, () => crypto.randomUUID())
  const event = { type: "invoice.sent", orgId: "acme", author: null, data: null, timestamp: start, createdAt: start }
  for (let index = 0; index < ids.length; index += 100) {
    const part = ids.slice(index, index + 100)
    await t.db.createMany({ model: "webhooks.event", data: part.map((id) => ({ ...event, id })) })
    await t.db.createMany({
      model: "webhooks.eventSubject",
      data: part.map((eventId) => ({ ...north, id: crypto.randomUUID(), eventId, createdAt: start }))
    })
  }
}

const kinds = [
  ["a record", async () => undefined],
  ["a busy record", makeBusy]
] as const

describe("the log of one record", () => {
  it("has what every destination of the organization got about it, and what each is about", async () => {
    const t = setup()
    const { destination: first } = await add(t)
    const { destination: second } = await add(t, { url: other })
    await add(t, { url: "https://unused.example.com/", events: ["invoice.sent"] })
    await add(t, { userId: "gus" })
    await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    t.receivers.set(other, 500)
    await t.pay({ id: "invoice_7", customerId: "north" })
    await t.pay({ id: "invoice_8", customerId: "south" })
    await t.pay({ id: "invoice_9", customerId: "north", orgId: "globex" })

    const { deliveries, cursor } = await t.api.listSubjectDeliveries(north, t.as("alex"))
    expect(cursor).toBeNull()
    expect(deliveries.map(({ destinationId }) => destinationId).sort()).toEqual([first.id, second.id].sort())
    for (const delivery of deliveries) {
      expect(delivery).toMatchObject({
        event: {
          type: "invoice.paid",
          isTest: false,
          subjects: [{ subjectType: "invoice", subjectId: "invoice_7" }, north]
        },
        attemptCount: 1,
        status: delivery.destinationId === first.id ? "delivered" : "pending"
      })
    }
    // Another kind of record can have the same id.
    const wrongKind = { subjectType: "invoice", subjectId: "north" }
    expect(await t.api.listSubjectDeliveries(wrongKind, t.as("alex"))).toEqual({ deliveries: [], cursor: null })
    // Receivers don't get the list.
    expect(t.receivers.requests[0]!.event).not.toHaveProperty("subjects")
  })

  it.each(kinds)(
    "comes a page at a time for %s, also when several destinations got the same event",
    async (_, fill) => {
      const t = setup()
      await fill(t)
      const { destination } = await add(t)
      await add(t, { url: other })
      await add(t, { url: "https://third.example.com/" })
      for (let index = 0; index < 8; index += 1) {
        // Two at a time share a moment, so only their ids tell them apart.
        travel(index % 2 === 0 ? 1000 : 0)
        await t.pay({ customerId: "north" })
        await t.pay({ customerId: "south" })
      }
      for (const direction of ["desc", "asc"] as const) {
        const inOrder = (times: number[]) => times.sort((one, two) => (direction === "asc" ? one - two : two - one))
        for (const status of [undefined, ["delivered", "pending"]] as const) {
          const found = await readAll(t, { direction, status }, 4)
          expect(found).toHaveLength(24)
          const times = found.map(({ createdAt }) => createdAt.getTime())
          expect(times).toEqual(inOrder([...times]))
        }
        expect(await readAll(t, { direction, destinationId: destination.id }, 3)).toHaveLength(8)
      }
      const wrong = t.api.listSubjectDeliveries({ ...north, cursor: "nonsense" }, t.as("alex"))
      expect(await refusal(wrong)).toMatchObject({ code: "INVALID_INPUT", paths: [["cursor"]] })
    }
  )

  it.each(kinds)("finds what a destination misses of %s, and what it got at some time", async (_, fill) => {
    const t = setup({ retryDelays: [] })
    await fill(t)
    const { destination } = await add(t)
    const { destination: quiet } = await add(t, { url: other })
    const paid: string[] = []
    for (const status of [200, 500, 200, 500]) {
      t.receivers.set(receiver, status)
      paid.push((await t.pay({ customerId: "north" })).id)
      await t.pay({ customerId: "south" })
      travel(hours(1))
    }
    const find = async (input: object) => {
      const about = { ...north, ...input }
      const { deliveries } =
        "destinationId" in input
          ? await t.api.listDeliveries({ ...about, destinationId: destination.id }, t.as("alex"))
          : await t.api.listSubjectDeliveries(about, t.as("alex"))
      return deliveries.map(({ event }) => paid.indexOf(event.subjects[0]!.subjectId))
    }
    const { id: destinationId } = destination
    expect(await find({ destinationId })).toEqual([3, 2, 1, 0])
    expect(await find({ destinationId, status: ["failed"] })).toEqual([3, 1])
    expect(await find({ destinationId, status: ["failed", "pending"], direction: "asc" })).toEqual([1, 3])
    expect(await find({ destinationId, status: ["delivered"] })).toEqual([2, 0])
    expect(await find({ status: ["failed"] })).toEqual([3, 1])
    expect(await readAll(t, { status: ["failed"] }, 1)).toHaveLength(2)
    expect(await find({ status: [] })).toEqual([])
    // The first moment is in it, and the last isn't.
    const span = { from: new Date(start.getTime() + hours(1)), to: new Date(start.getTime() + hours(3)) }
    expect(await find({ destinationId, ...span })).toEqual([2, 1])
    expect(await find({ destinationId, ...span, status: ["failed"] })).toEqual([1])
    expect((await t.api.listSubjectDeliveries(north, t.as("alex"))).deliveries).toHaveLength(8)
    await t.api.remove({ destinationId: quiet.id }, t.as("alex"))
    expect((await t.api.listSubjectDeliveries(north, t.as("alex"))).deliveries).toHaveLength(4)
  })

  it("has only what's from after a destination was added", async () => {
    const t = setup()
    const { destination: old } = await add(t)
    await t.pay({ customerId: "north" })
    travel(days(2))
    const { destination } = await add(t, { url: other })
    await t.pay({ customerId: "north" })
    expect(await readAll(t, { destinationId: destination.id }, 5)).toHaveLength(1)
    expect(await readAll(t, { destinationId: old.id }, 5)).toHaveLength(2)
  })

  it("gives a page of 100, which is more than D1 takes as separate values", async () => {
    const t = setup()
    await add(t)
    await t.pay({ customerId: "north" })
    const [event] = await t.eventRows()
    const [delivery] = await t.deliveryRows()
    const ids = Array.from({ length: 100 }, () => crypto.randomUUID())
    await t.db.createMany({ model: "webhooks.event", data: ids.map((id) => ({ ...event, id })) })
    await t.db.createMany({
      model: "webhooks.eventSubject",
      data: ids.map((eventId) => ({ ...north, id: crypto.randomUUID(), eventId, createdAt: start }))
    })
    await t.db.createMany({
      model: "webhooks.delivery",
      data: ids.map((eventId) => ({ ...delivery, id: crypto.randomUUID(), eventId }))
    })
    expect(await readAll(t, {}, 100)).toHaveLength(101)
  })

  it("is there over HTTP, for who can manage the organization's destinations", async () => {
    const t = setup()
    await add(t)
    await t.pay({ customerId: "north" })
    const path = "/deliveries?subjectType=customer&subjectId=north&status=delivered&limit=5"
    const response = await t.fetch("GET", path, { userId: "alex" })
    expect(await response.json()).toMatchObject({
      deliveries: [{ status: "delivered", event: { isTest: false, subjects: [{ subjectId: "invoice_1" }, north] } }],
      cursor: null
    })
    expect(await (await t.fetch("GET", path, { userId: "gus" })).json()).toEqual({ deliveries: [], cursor: null })
    expect((await t.fetch("GET", path, { userId: "bob" })).status).toBe(403)
    expect((await t.fetch("GET", path)).status).toBe(401)
    expect((await t.fetch("GET", "/deliveries?subjectType=customer", { userId: "alex" })).status).toBe(400)
    expect((await t.fetch("GET", `${path}&orgId=globex`, { userId: "alex" })).status).toBe(400)
    const { destination } = await add(t)
    const half = await t.fetch("GET", `/destinations/${destination.id}/deliveries?subjectId=north`, { userId: "alex" })
    expect(half.status).toBe(400)
  })

  it("is there for the app's own server code, once it says whose", async () => {
    const t = setup()
    await add(t, { userId: "gus" })
    await t.api.create({ url: other, events: ["*"], allOrgs: true })
    await t.pay({ customerId: "north" })
    await t.pay({ customerId: "north", orgId: "globex" })
    const count = async (whose: object) => (await t.api.listSubjectDeliveries({ ...north, ...whose })).deliveries.length
    expect(await count({ orgId: "globex" })).toBe(1)
    expect(await count({ orgId: "acme" })).toBe(0)
    expect(await count({ allOrgs: true })).toBe(2)
    expect(await codeOf(t.api.listSubjectDeliveries(north))).toBe("INVALID_INPUT")
  })
})

describe("what an event is about", () => {
  it("is kept in the order that the app names it in, and once for a record that it names twice", async () => {
    const orders = setupFeature({
      events: {
        "order.sent": defineEvent<{ items: string[] }>({
          getOrgId: () => "acme",
          getSubjects: ({ items }) => items.map((subjectId) => ({ subjectType: "item", subjectId }))
        })
      }
    })
    const send = orders.defineAction({
      serverOnly: true,
      handler: ({ emit }) => emit("order.sent", { items: ["z", "a", "m", "a", "b", "z"] })
    })
    const t = setup({}, { features: [orders.defineFeature({ id: "orders", actions: { send } })] })
    const { destination } = await add(t)
    const { api } = t.app as unknown as {
      api: { orders: { send(input?: undefined, options?: object): Promise<void> } }
    }
    await api.orders.send(undefined, { waitUntil: t.waitUntil })
    await t.settle()
    const { deliveries } = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    expect(deliveries[0]!.event.subjects.map(({ subjectId }) => subjectId)).toEqual(["z", "a", "m", "b"])
    expect(await t.db.count({ model: "webhooks.eventSubject" })).toBe(4)
  })

  it("is nothing for a test, and for what a source hands on", async () => {
    const t = setup({
      sources: {
        billing: stripe({ secret: stripeSecret, events: ["invoice.paid"], forward: true, getOrgId: () => "acme" })
      }
    })
    const { destination } = await add(t)
    const { delivery } = await t.api.sendTest({ destinationId: destination.id, type: "invoice.paid" }, t.as("alex"))
    expect(delivery).toMatchObject({ attemptCount: 1, event: { isTest: true, subjects: [] } })
    await t.post("billing", fromStripe({ body: stripeEvent("evt_1", "invoice.paid", {}) }))
    await t.settle()
    const { deliveries } = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    expect(deliveries.map(({ event: { type, isTest, subjects } }) => [type, isTest, subjects]).sort()).toEqual([
      ["billing.invoice.paid", false, []],
      ["invoice.paid", true, []]
    ])
  })

  it("comes with the event that says it couldn't be delivered, and with one delivery by itself", async () => {
    const t = setup({ retryDelays: [30] })
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay({ id: "invoice_7", customerId: "north" })
    travel(minutes(1))
    await t.run()
    await t.run()
    const about = { isTest: false, subjects: [{ subjectType: "invoice", subjectId: "invoice_7" }, north] }
    const [failed] = t.events("delivery.failed")
    expect(failed!.data).toMatchObject({ delivery: { status: "failed", attemptCount: 2, event: about } })
    const { delivery } = (failed as unknown as { data: { delivery: { id: string } } }).data
    const shown = await t.api.getDelivery({ deliveryId: delivery.id }, t.as("alex"))
    expect(shown.delivery).toMatchObject({ attemptCount: 2, event: about, payload: { type: "invoice.paid" } })
    // Asking for it once more counts too.
    const again = await t.api.resend({ deliveryId: delivery.id }, t.as("alex"))
    expect(again.delivery).toMatchObject({ attemptCount: 3, event: about })
  })
})

/** What an event still says once it's erased, next to its id and times. */
const erased = { type: "", orgId: null, author: null, data: null }

/** A feature of the app that can't handle a paid invoice until it's repaired. */
function createBroken() {
  let isBroken = true
  const feature = setupFeature({ events: {} }).defineFeature({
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
  return { feature, repair: () => void (isBroken = false) }
}

/** An app that deletes customers, and gets the id of its own event for that, to do the rest. */
function createCustomers(handle: (eventId: string) => Promise<void>) {
  const customers = setupFeature({
    events: {
      "customer.deleted": defineEvent<{ customerId: string }>({
        getOrgId: () => "acme",
        getSubjects: ({ customerId }) => [{ subjectType: "customer", subjectId: customerId }]
      })
    }
  })
  const remove = customers.defineAction({
    serverOnly: true,
    handler: ({ emit }) => emit("customer.deleted", { customerId: "north" })
  })
  const feature = customers.defineFeature({
    id: "customers",
    actions: { remove },
    on: { customers: { "customer.deleted": async ({ id }) => handle(id) } }
  })
  const t: TestApp = setup({}, { features: [feature] })
  const { api } = t.app as unknown as { api: { customers: { remove(i?: undefined, o?: object): Promise<void> } } }
  const removeCustomer = async () => {
    await api.customers.remove(undefined, { waitUntil: t.waitUntil })
    await t.settle()
  }
  return Object.assign(t, { removeCustomer })
}

describe("removeSubject", () => {
  it("erases what was sent about a record everywhere, and never sends what waits", async () => {
    const t = setup()
    await add(t)
    await add(t, { url: other })
    await add(t, { userId: "gus" })
    t.receivers.set(other, 500)
    await t.pay({ customerId: "north" })
    await t.pay({ customerId: "north", orgId: "globex" })
    await t.pay({ customerId: "south" })
    const sent = t.receivers.requests.length
    expect(await t.api.removeSubject(north)).toEqual({ done: true })
    const rows = await t.eventRows()
    expect(rows.filter(({ type }) => type !== "").map(({ orgId }) => orgId)).toEqual(["acme"])
    expect(rows.filter(({ type }) => type === "")).toMatchObject([erased, erased])
    expect(await t.deliveryRows()).toHaveLength(2)
    expect(await t.attemptRows()).toHaveLength(2)
    expect(await t.db.count({ model: "webhooks.eventSubject" })).toBe(2)
    t.receivers.set(other, 200)
    await t.runFor(minutes(5))
    // Only the other customer's is tried again.
    expect(t.receivers.requests).toHaveLength(sent + 1)
    expect(await t.api.removeSubject(north)).toEqual({ done: true })
    expect(t.errors).toEqual([])
  })

  it("does it a part at a time when there's much", async () => {
    const t = setup()
    await add(t)
    await makeBusy(t)
    const steps = [await t.api.removeSubject(north), await t.api.removeSubject(north), await t.api.removeSubject(north)]
    expect(steps.map(({ done }) => done)).toEqual([false, false, true])
    expect(await t.db.count({ model: "webhooks.event", where: [{ field: "type", operator: "ne", value: "" }] })).toBe(0)
    expect(await t.db.count({ model: "webhooks.eventSubject" })).toBe(0)
  })

  it("never sends what it erased, when core hands that over once more", async () => {
    const { feature, repair } = createBroken()
    const t = setup({ retentionDays: 4 }, { features: [feature] })
    await add(t)
    await add(t, { url: other })
    t.receivers.set(other, 500)
    // Webhooks has it, and another handler of the same event fails.
    await t.pay({ customerId: "north" })
    expect(t.errors).toHaveLength(1)
    const sent = t.receivers.requests.length
    expect(await t.api.removeSubject(north)).toEqual({ done: true })
    repair()
    t.receivers.set(other, 200)
    await t.runFor(hours(1))
    expect(t.receivers.requests).toHaveLength(sent)
    expect(await t.eventRows()).toMatchObject([erased])
    expect(await t.deliveryRows()).toEqual([])
    // What's left of it goes when the log is cleaned up.
    travel(days(4))
    await t.run()
    expect(await t.eventRows()).toEqual([])
    expect(t.errors).toHaveLength(1)
  })

  it.each([
    ["is due", "findOne", async (t: TestApp) => t.runFor(minutes(5))],
    ["is sent again", "findOne", async (t: TestApp, deliveryId: string) => t.api.resend({ deliveryId }, t.as("alex"))],
    ["is shown", "findOne", async (t: TestApp, deliveryId: string) => t.api.getDelivery({ deliveryId }, t.as("alex"))],
    ["is listed", "findMany", async (t: TestApp) => t.api.listSubjectDeliveries(north, t.as("alex"))]
  ] as const)("neither sends nor shows an empty event when it %s at that very moment", async (_, method, use) => {
    let isNext = false
    const t: TestApp = setup(
      {},
      {
        onQuery: async (name, [query]) => {
          if (isNext && name === method && (query as { model: string }).model === "webhooks.event") {
            isNext = false
            await t.api.removeSubject(north)
          }
        }
      }
    )
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay({ customerId: "north" })
    const [delivery] = await t.deliveryRows()
    isNext = true
    const found = await use(t, delivery!.id).catch((error: unknown) => (error as { code: string }).code)
    expect(isNext).toBe(false)
    expect([undefined, "NOT_FOUND", { deliveries: [], cursor: null }]).toContainEqual(found)
    expect(t.receivers.requests).toHaveLength(1)
    expect(t.errors).toEqual([])
  })

  it("never sends what it erased just before the first try", async () => {
    let isNext = false
    const t: TestApp = setup(
      {},
      {
        onQuery: async (name, [query]) => {
          // The event is saved by then, and its secrets are read for the request.
          if (isNext && name === "findMany" && (query as { model: string }).model === "webhooks.secret") {
            isNext = false
            await t.api.removeSubject(north)
          }
        }
      }
    )
    await add(t)
    isNext = true
    await t.pay({ customerId: "north" })
    expect(isNext).toBe(false)
    await t.pay({ customerId: "south" })
    await t.runFor(minutes(5))
    expect(t.receivers.requests.map(({ event }) => event.data)).toMatchObject([{ invoice: { customerId: "south" } }])
    expect(t.errors).toEqual([])
  })

  it("still lets the others hear that the record is gone, when the app calls it as it hears that itself", async () => {
    const t = createCustomers(async (id) => {
      await t.api.removeSubject({ ...north, exceptEventId: id })
    })
    const { destination } = await add(t)
    await t.pay({ customerId: "north" })
    await t.removeCustomer()
    expect(t.receivers.requests.map(({ event }) => event.type)).toEqual(["invoice.paid", "customer.deleted"])
    const { deliveries } = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    expect(deliveries).toMatchObject([{ status: "delivered", event: { type: "customer.deleted", subjects: [north] } }])
    expect(t.errors).toEqual([])
  })

  it("keeps that last event while it waits, also when the app has to handle it once more", async () => {
    let failures = 1
    const t = createCustomers(async (id) => {
      expect(await t.api.removeSubject({ ...north, exceptEventId: id })).toEqual({ done: true })
      if (failures > 0) {
        failures -= 1
        throw new Error("The rest of the app's own work failed.")
      }
    })
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay({ customerId: "north" })
    await t.removeCustomer()
    expect(t.errors).toHaveLength(1)
    t.receivers.set(receiver, 200)
    t.receivers.requests.length = 0
    await t.runFor(hours(1))
    expect(t.receivers.requests.map(({ event }) => event.type)).toEqual(["customer.deleted"])
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
    expect(failures).toBe(0)
    expect(t.errors).toHaveLength(1)
  })

  it("is only for the app's own server", async () => {
    const t = setup()
    for (const path of ["/removeSubject", "/remove-subject", "/subjects/customer/north"]) {
      expect((await t.fetch("POST", path, { body: north, userId: "alex" })).status).toBe(404)
    }
  })
})
