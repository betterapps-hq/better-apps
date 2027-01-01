// The store by itself, and what it shows while answers are on their way.
import { describe, expect, it, vi } from "vite-plus/test"
import { add, minutes, receiver, setup, stopTheClock } from "../test/app.js"
import { browser } from "../test/browser.js"
import { fromStripe, stripeEvent, stripeSecret } from "../test/senders.js"
import { createWebhooksClient, readKey } from "./client.js"
import { github, stripe } from "./sources.js"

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
  it("clears cached source logs and payloads without hiding the organization's destinations", async () => {
    let allowed = true
    const t = setup({
      sources: { stripe: stripe({ secret: stripeSecret, handle: () => undefined }) },
      canManageSources: () => allowed
    })
    await t.post("stripe", fromStripe({ body: stripeEvent("evt_1") }))
    await t.settle()
    const webhooks = createWebhooksClient(browser(t).client)
    const log = { source: "stripe" } as const
    await webhooks.load("list", {})
    await webhooks.load("listSources", {})
    await webhooks.load("getSource", log)
    expect(webhooks.find("getSource", log)?.state).toBe("ready")
    await webhooks.load("listSourceEvents", log)
    const [event] = webhooks.find("listSourceEvents", log)!.data!.receivedEvents
    const detail = { receivedEventId: event!.id }
    await webhooks.load("getReceivedEvent", detail)
    expect(webhooks.find("getReceivedEvent", detail)?.state).toBe("ready")
    allowed = false
    await webhooks.load("listSourceEvents", { ...log, limit: 2 })
    expect(webhooks.find("listSourceEvents", { ...log, limit: 2 })?.error).toMatchObject({ code: "FORBIDDEN" })
    expect(webhooks.find("listSourceEvents", log)).toBeUndefined()
    expect(webhooks.find("listSources", {})).toBeUndefined()
    expect(webhooks.find("getSource", log)).toBeUndefined()
    expect(webhooks.find("getReceivedEvent", detail)).toBeUndefined()
    expect(webhooks.find("list", {})?.state).toBe("ready")
  })

  it("clears both source and organization data when the session expires", async () => {
    const t = setup({ canManageSources: () => true })
    const { webhooks, session } = browser(t)
    await webhooks.load("listSources", {})
    await webhooks.load("list", {})
    expect(webhooks.find("listSources", {})?.state).toBe("ready")
    expect(webhooks.find("list", {})?.state).toBe("ready")
    session.userId = null
    await webhooks.load("listConnections", {})
    expect(webhooks.find("listConnections", {})?.error).toMatchObject({ code: "UNAUTHENTICATED" })
    expect(webhooks.find("listSources", {})).toBeUndefined()
    expect(webhooks.find("list", {})).toBeUndefined()
  })

  it("clears the shared catalog but keeps independently authorized source logs", async () => {
    let allowed = true
    const t = setup({
      sources: { stripe: stripe({ secret: stripeSecret, handle: () => undefined }) },
      canManage: () => allowed,
      canManageSources: () => true
    })
    const log = { source: "stripe" } as const
    const { destination } = await add(t)
    const one = { destinationId: destination.id }
    const webhooks = createWebhooksClient(browser(t).client)
    await webhooks.load("listSources", {})
    await webhooks.load("getSource", log)
    await webhooks.load("listSourceEvents", log)
    expect(webhooks.find("getSource", log)?.state).toBe("ready")
    await webhooks.load("get", one)
    await webhooks.load("list", {})
    expect(webhooks.find("get", one)?.data?.destination.id).toBe(destination.id)
    allowed = false
    await webhooks.load("listConnections", {})
    expect(webhooks.find("listConnections", {})?.error).toMatchObject({ code: "FORBIDDEN" })
    expect(webhooks.find("list", {})).toBeUndefined()
    expect(webhooks.find("get", one)).toBeUndefined()
    expect(webhooks.find("listSourceEvents", log)?.state).toBe("ready")
    expect(webhooks.find("listSources", {})).toBeUndefined()
    expect(webhooks.find("getSource", log)).toBeUndefined()
    await webhooks.load("listSources", {})
    expect(webhooks.find("listSources", {})?.state).toBe("ready")
  })

  it("clears management data when listing sources confirms both permissions are gone", async () => {
    let allowed = true
    const t = setup({ canManage: () => allowed, canManageSources: () => allowed })
    const { webhooks } = browser(t)
    await webhooks.load("list", {})
    expect(webhooks.find("list", {})?.state).toBe("ready")
    allowed = false
    await webhooks.load("listSources", {})
    expect(webhooks.find("listSources", {})?.error).toMatchObject({ code: "FORBIDDEN" })
    expect(webhooks.find("list", {})).toBeUndefined()
  })

  it("distinguishes a missing connection secret from a missing connection across filtered logs", async () => {
    const t = setup({ sources: { code: github({ connections: true, handle: () => undefined }) } })
    const { connection } = await t.api.createConnection({ source: "code" }, t.as("alex"))
    const one = { connectionId: connection.id }
    const filtered = { ...one, limit: 2 }
    const { webhooks } = browser(t)
    await webhooks.load("getConnection", one)
    await webhooks.load("listConnectionEvents", filtered)
    const missing = { ...one, secretId: crypto.randomUUID() }
    await webhooks.load("getConnectionSecret", missing)
    expect(webhooks.find("getConnectionSecret", missing)?.error).toMatchObject({ code: "NOT_FOUND" })
    expect(webhooks.find("getConnection", one)?.state).toBe("ready")
    expect(webhooks.find("listConnectionEvents", filtered)?.state).toBe("ready")

    await t.api.removeConnection(one, t.as("alex"))
    await webhooks.load("listConnectionEvents", one)
    expect(webhooks.find("listConnectionEvents", one)?.error).toMatchObject({ code: "NOT_FOUND" })
    expect(webhooks.find("getConnection", one)).toBeUndefined()
    expect(webhooks.find("listConnectionEvents", filtered)).toBeUndefined()
  })

  it("clears a missing destination's cached log without clearing another destination", async () => {
    const t = setup()
    const first = { destinationId: (await add(t)).destination.id }
    const other = { destinationId: (await add(t)).destination.id }
    const { webhooks } = browser(t)
    await webhooks.load("listDeliveries", first)
    await webhooks.load("get", other)
    expect(webhooks.find("listDeliveries", first)?.state).toBe("ready")
    await t.api.remove(first, t.as("alex"))
    await webhooks.load("get", first)
    expect(webhooks.find("get", first)?.error).toMatchObject({ code: "NOT_FOUND" })
    expect(webhooks.find("listDeliveries", first)).toBeUndefined()
    expect(webhooks.find("get", other)?.data?.destination.id).toBe(other.destinationId)
  })

  it("keeps a destination and its other secrets when one secret is missing", async () => {
    const t = setup()
    const one = { destinationId: (await add(t)).destination.id }
    const { webhooks } = browser(t)
    await webhooks.load("get", one)
    await webhooks.load("listSecrets", one)
    const missing = { ...one, secretId: crypto.randomUUID() }
    await webhooks.load("getSecret", missing)
    expect(webhooks.find("getSecret", missing)?.error).toMatchObject({ code: "NOT_FOUND" })
    expect(webhooks.find("get", one)?.data?.destination.id).toBe(one.destinationId)
    expect(webhooks.find("listSecrets", one)?.data?.secrets).toHaveLength(1)
  })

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
