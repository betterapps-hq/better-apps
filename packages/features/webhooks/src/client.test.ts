// The store by itself, and what it shows while answers are on their way.
import { describe, expect, it, vi } from "vite-plus/test"
import { add, minutes, receiver, setup, stopTheClock } from "../test/app.js"
import { browser } from "../test/browser.js"
import { createWebhooksClient, readKey } from "./client.js"

stopTheClock()

const list = "GET /destinations"

describe("a change", () => {
  it("shows right away, before what's on screen has loaded again", async () => {
    const t = setup()
    const { destination } = await add(t)
    vi.advanceTimersByTime(minutes(1))
    const other = await add(t)
    const { webhooks, hold } = browser(t)
    const one = { destinationId: destination.id }
    webhooks.show("list", {})
    webhooks.show("get", one)
    await Promise.all([webhooks.load("list", {}), webhooks.load("get", one)])
    const release = [hold(list), hold("GET /destinations/:id")]
    const statuses = () => webhooks.find("list", {})?.data?.destinations.map(({ status }) => status)

    await webhooks.write("update", { ...one, status: "paused" })
    expect(webhooks.find("list", {})).toMatchObject({ state: "ready", isLoading: true })
    expect(statuses()).toEqual(["paused", "enabled"])
    expect(webhooks.find("get", one)?.data?.destination.status).toBe("paused")

    await webhooks.write("remove", { destinationId: other.destination.id })
    expect(statuses()).toEqual(["paused"])
    release.forEach((letGo) => letGo())
  })

  it("leaves out an answer that's from before it", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { webhooks, hold } = browser(t)
    webhooks.show("list", {})
    await webhooks.load("list", {})
    const releaseOld = hold(list)
    const old = webhooks.load("list", {})
    await expect.poll(() => webhooks.find("list", {})?.isLoading).toBe(true)
    // The old answer is ready and hasn't arrived. The next one is faster.
    await new Promise((resolve) => setImmediate(resolve))
    const releaseNew = hold(list)
    await webhooks.write("update", { destinationId: destination.id, status: "paused" })
    releaseNew()
    await expect.poll(() => webhooks.find("list", {})?.isLoading).toBe(false)
    releaseOld()
    await old
    expect(webhooks.find("list", {})?.data?.destinations).toMatchObject([{ status: "paused" }])
  })

  it("keeps what a delivery sent on screen, which its own answer leaves out", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    const { webhooks, hold } = browser(t)
    const { deliveries } = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    const one = { deliveryId: deliveries[0]!.id }
    webhooks.show("getDelivery", one)
    await webhooks.load("getDelivery", one)
    t.receivers.set(receiver, 200)
    const release = hold("GET /deliveries/:id")
    await webhooks.write("resend", one)
    expect(webhooks.find("getDelivery", one)?.data?.delivery).toMatchObject({
      status: "delivered",
      payload: { type: "invoice.paid" }
    })
    release()
  })

  it("asks for nothing about a destination that it removed, although its page is still there", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay({ customerId: "north" })
    const { webhooks, asked } = browser(t)
    const one = { destinationId: destination.id }
    const record = { subjectType: "customer", subjectId: "north" }
    const { deliveries } = await t.api.listDeliveries(one, t.as("alex"))
    const sent = { deliveryId: deliveries[0]!.id }
    webhooks.show("get", one)
    webhooks.show("listDeliveries", one)
    webhooks.show("getDelivery", sent)
    webhooks.show("listSubjectDeliveries", record)
    await Promise.all([
      webhooks.load("get", one),
      webhooks.load("listDeliveries", one),
      webhooks.load("getDelivery", sent),
      webhooks.load("listSubjectDeliveries", record)
    ])
    expect(webhooks.find("listSubjectDeliveries", record)?.data?.deliveries).toHaveLength(1)
    asked()
    await webhooks.write("remove", one)
    expect(webhooks.find("listSubjectDeliveries", record)?.data?.deliveries).toEqual([])
    await expect.poll(() => webhooks.find("listSubjectDeliveries", record)?.isLoading).toBe(false)
    // Only the log of the record can still have something else.
    expect(asked()).toEqual(["DELETE /destinations/:id", "GET /deliveries"])
    webhooks.refresh()
    await expect.poll(asked).toEqual(["GET /deliveries"])
    expect(webhooks.find("get", one)).toMatchObject({ error: { code: "NOT_FOUND" } })

    // Whoever signs in next starts over.
    webhooks.reset()
    await expect.poll(() => webhooks.find("get", one)?.state).toBe("error")
    expect(asked().sort()).toEqual([
      "GET /deliveries",
      "GET /deliveries/:id",
      "GET /destinations/:id",
      "GET /destinations/:id/deliveries"
    ])
  })

  it("has what's on screen load again when it was refused, since that's often why", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { webhooks } = browser(t)
    webhooks.show("list", {})
    await webhooks.load("list", {})
    // Somebody else removes it, and this page doesn't know.
    await t.api.remove({ destinationId: destination.id }, t.as("alex"))
    await expect(webhooks.write("update", { destinationId: destination.id, status: "paused" })).rejects.toMatchObject({
      code: "NOT_FOUND"
    })
    await expect.poll(() => webhooks.find("list", {})?.data?.destinations).toEqual([])
    expect(webhooks.store.getSnapshot().pending).toEqual([])
  })
})

describe("a read", () => {
  it("loads the next page once from the refreshed cursor when a poll is still running", async () => {
    const t = setup()
    await add(t)
    vi.advanceTimersByTime(minutes(1))
    const previous = await add(t)
    const { webhooks, hold, asked } = browser(t)
    const input = { limit: 1, direction: "desc" } as const
    const hide = webhooks.show("list", input)
    await webhooks.load("list", input)
    expect(webhooks.find("list", input)?.data?.destinations[0]?.id).toBe(previous.destination.id)
    expect(asked()).toEqual([list])

    vi.advanceTimersByTime(minutes(1))
    const newest = await add(t)
    const release = hold(list)
    webhooks.refresh()
    const more = webhooks.loadMore("list", input)
    const again = webhooks.loadMore("list", input)
    release()
    await Promise.all([more, again])

    expect(webhooks.find("list", input)?.data?.destinations.map(({ id }) => id)).toEqual([
      newest.destination.id,
      previous.destination.id
    ])
    expect(asked()).toEqual([list, list])
    hide()
  })

  it("is asked for once while it's on screen, and again when it's back later", async () => {
    const t = setup()
    const { webhooks, asked } = browser(t)
    const hide = webhooks.show("list", {})
    const hideOther = webhooks.show("list", {})
    await expect.poll(() => webhooks.find("list", {})?.state).toBe("ready")
    hide()
    await Promise.resolve()
    expect(webhooks.find("list", {})?.isStale).toBe(false)
    hideOther()
    await Promise.resolve()
    expect(webhooks.find("list", {})?.isStale).toBe(true)
    expect(asked()).toEqual([list])
    webhooks.show("list", {})
    // What was there shows until the answer comes.
    expect(webhooks.find("list", {})).toMatchObject({ state: "ready", isLoading: true })
    await expect.poll(() => webhooks.find("list", {})?.isLoading).toBe(false)
    expect(asked()).toEqual([list])
  })

  it("still loads when a change comes in between", async () => {
    const t = setup()
    const { webhooks, hold } = browser(t)
    const release = hold(list)
    const loaded = webhooks.load("list", {})
    await webhooks.write("create", { url: receiver, events: ["*"] })
    release()
    await loaded
    expect(webhooks.find("list", {})?.data?.destinations).toHaveLength(1)
  })

  it("loads again for a page that asks every few seconds, without starting over when the server is slow", async () => {
    const t = setup()
    const { webhooks, hold, asked } = browser(t)
    webhooks.show("list", {})
    await webhooks.load("list", {})
    await add(t)
    asked()
    const release = hold(list)
    webhooks.refresh()
    webhooks.refresh()
    release()
    await expect.poll(() => webhooks.find("list", {})?.data?.destinations).toHaveLength(1)
    expect(asked()).toEqual([list])
  })

  it("is the same one whatever the order of its filters", () => {
    expect(readKey("list", { status: ["paused"], direction: "asc" })).toBe(
      readKey("list", { direction: "asc", metadata: undefined, status: ["paused"] })
    )
    expect(readKey("list", { status: ["paused"] })).not.toBe(readKey("list", { status: ["enabled"] }))
  })
})

it("has one store for each client", () => {
  const t = setup()
  const { client, webhooks } = browser(t)
  expect(createWebhooksClient(client)).toBe(webhooks)
  expect(browser(t).webhooks).not.toBe(webhooks)
})
