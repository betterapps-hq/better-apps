import { describe, expect, it, vi } from "vite-plus/test"
import { minutes, setup, stopTheClock, travel } from "../test/app.js"
import { createLatch } from "../test/receivers.js"
import { fromGithub, fromStripe, githubSecret, stripeEvent, stripeSecret } from "../test/senders.js"
import type { SourceOptions } from "./defineSource.js"
import { NonRetryableError, github, stripe } from "./sources.js"

stopTheClock()

type Handle = NonNullable<SourceOptions["handle"]>

const withSources = (handle: Handle = () => undefined, extra: Parameters<typeof setup>[1] = {}, path?: string) =>
  setup(
    {
      path,
      sources: {
        stripe: stripe({ secret: stripeSecret, events: ["invoice.paid"], handle }),
        github: github({ secret: githubSecret, handle })
      }
    },
    extra
  )

/** What a caller gets back, or the code of the error. */
const codeOf = async (call: Promise<unknown>) =>
  call.then(
    () => "fine",
    (error: { code: string }) => error.code
  )

describe("the app's sources", () => {
  it("are for its own people, who see where each one sends to", async () => {
    const t = withSources()
    const sam = t.as("sam")
    const stripeSource = {
      name: "stripe",
      type: "stripe",
      events: ["invoice.paid"],
      secretFrom: "sender",
      hasConnections: false,
      path: "/api/apps/webhooks/sources/stripe/received-events"
    }
    const githubSource = {
      name: "github",
      type: "github",
      events: ["*"],
      secretFrom: "app",
      hasConnections: false,
      path: "/api/apps/webhooks/sources/github/received-events"
    }
    expect(await t.api.listSources(undefined, sam)).toEqual({ sources: [stripeSource, githubSource] })
    expect(await t.api.getSource({ source: "github" })).toEqual({ source: githubSource })
    expect(await codeOf(t.api.getSource({ source: "constructor" as "github" }, sam))).toBe("NOT_FOUND")
    expect(await codeOf(t.api.getSource({ source: "constructor" as "github" }))).toBe("NOT_FOUND")
  })

  it("aren't there for a customer's admin, who has webhooks of their own", async () => {
    const t = withSources()
    await t.post("stripe", fromStripe())
    await t.settle()
    const [{ id: receivedEventId } = { id: "" }] = await t.receivedRows()
    const outcomes = async (caller: Parameters<typeof t.api.listSources>[1]) => [
      await t.api.listSources(undefined, caller).then(
        ({ sources }) => sources.length,
        ({ code }) => code as string
      ),
      await codeOf(t.api.getSource({ source: "stripe" }, caller)),
      await codeOf(t.api.listSourceEvents({ source: "stripe" }, caller)),
      await codeOf(t.api.getReceivedEvent({ receivedEventId }, caller)),
      await codeOf(t.api.updateReceivedEvent({ receivedEventId, status: "pending" }, caller))
    ]
    expect(await outcomes(t.as("sam"))).toEqual([2, "fine", "fine", "fine", "fine"])
    expect(await outcomes(t.as("alex"))).toEqual([0, "NOT_FOUND", "FORBIDDEN", "NOT_FOUND", "NOT_FOUND"])
    expect(await outcomes(t.as("bob"))).toEqual(["FORBIDDEN", "FORBIDDEN", "FORBIDDEN", "NOT_FOUND", "NOT_FOUND"])
    expect(await outcomes({ actor: null })).toEqual(Array.from({ length: 5 }, () => "UNAUTHENTICATED"))
  })

  it("are only for server code unless the app says who manages them", async () => {
    const t = setup({
      canManageSources: undefined,
      sources: { stripe: stripe({ secret: stripeSecret, handle: () => undefined }) }
    })
    expect(await codeOf(t.api.listSourceEvents({ source: "stripe" }, t.as("sam")))).toBe("FORBIDDEN")
    expect(await codeOf(t.api.listSourceEvents({ source: "stripe" }))).toBe("fine")
  })

  it("send to the path that the app has its API at", async () => {
    const t = withSources(undefined, {}, "hooks/in/")
    const { source } = await t.api.getSource({ source: "stripe" })
    expect(source.path).toBe("/hooks/in/sources/stripe/received-events")
    const request = new Request(`https://app.test${source.path}`, { method: "POST", ...fromStripe() })
    expect((await t.app.handler(request, { waitUntil: t.waitUntil })).status).toBe(200)
  })
})

describe("the log of a source", () => {
  it("has the newest first, a page at a time, without what was sent", async () => {
    const t = withSources()
    for (let index = 1; index <= 5; index += 1) {
      await t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
      travel(minutes(1))
    }
    await t.post("github", fromGithub())
    await t.settle()
    const first = await t.api.listSourceEvents({ source: "stripe", limit: 3 }, t.as("sam"))
    expect(first.receivedEvents.map(({ externalId }) => externalId)).toEqual(["evt_5", "evt_4", "evt_3"])
    expect(first.receivedEvents[0]).not.toHaveProperty("payload")
    const rest = await t.api.listSourceEvents({ source: "stripe", cursor: first.cursor ?? "" }, t.as("sam"))
    expect(rest.receivedEvents.map(({ externalId }) => externalId)).toEqual(["evt_2", "evt_1"])
    expect(rest.cursor).toBeNull()
    const some = await t.fetch(
      "GET",
      "/sources/stripe/received-events?from=2027-01-04T08:01:00Z&to=2027-01-04T08:03:00Z&direction=asc&status=handled",
      { userId: "sam" }
    )
    const { receivedEvents } = (await some.json()) as { receivedEvents: { externalId: string }[] }
    expect(receivedEvents.map(({ externalId }) => externalId)).toEqual(["evt_2", "evt_3"])
    expect(await t.api.listSourceEvents({ source: "stripe", status: ["failed"] })).toEqual({
      receivedEvents: [],
      cursor: null
    })
  })

  it("shows one with what was sent", async () => {
    const t = withSources()
    await t.post("github", fromGithub())
    await t.settle()
    const [{ id } = { id: "" }] = await t.receivedRows()
    const answer = await t.fetch("GET", `/received-events/${id}`, { userId: "sam" })
    expect(await answer.json()).toMatchObject({
      receivedEvent: { id, type: "issues.opened", payload: { action: "opened", issue: { number: 1 } } }
    })
    expect((await t.fetch("GET", "/received-events/nothing", { userId: "sam" })).status).toBe(404)
  })

  it("stays readable once its source is gone, for as long as it has anything", async () => {
    const before = withSources()
    await before.post("stripe", fromStripe())
    await before.settle()
    const after = setup({}, { beside: before })
    const { receivedEvents } = await after.api.listSourceEvents({ source: "stripe" as never }, after.as("sam"))
    expect(receivedEvents).toHaveLength(1)
    // It isn't an unknown source, only one without anything that failed.
    const none = after.api.listSourceEvents({ source: "stripe" as never, status: ["failed"] })
    expect(await none).toEqual({ receivedEvents: [], cursor: null })
    expect(await codeOf(after.api.listSourceEvents({ source: "github" as never }))).toBe("NOT_FOUND")
    // There's no code that could handle it.
    const [{ id } = { id: "" }] = receivedEvents
    expect(await codeOf(after.api.updateReceivedEvent({ receivedEventId: id, status: "pending" }))).toBe("NOT_FOUND")
  })
})

describe("handling something again", () => {
  it("answers how it went, and has all its tries again when it fails", async () => {
    let problem: Error | null = new NonRetryableError("Unknown product")
    const t = withSources(() => {
      if (problem) {
        throw problem
      }
    })
    await t.post("stripe", fromStripe())
    await t.settle()
    const [{ id } = { id: "" }] = await t.receivedRows()
    const again = async () => {
      const answer = await t.fetch("PATCH", `/received-events/${id}`, { body: { status: "pending" }, userId: "sam" })
      expect(answer.status).toBe(200)
      return ((await answer.json()) as { receivedEvent: object }).receivedEvent
    }
    expect(await again()).toMatchObject({ status: "failed", error: "Unknown product", attemptCount: 1 })
    problem = new Error("The plans are locked")
    expect(await again()).toMatchObject({
      status: "pending",
      error: "The plans are locked",
      attemptCount: 1,
      nextAttemptTime: "2027-01-04T08:00:30.000Z"
    })
    problem = null
    travel(1000)
    const fixed = await again()
    expect(fixed).toMatchObject({ status: "handled", error: null, handledAt: "2027-01-04T08:00:01.000Z" })
    expect(fixed).not.toHaveProperty("payload")
    // One that worked can be handled again too.
    travel(1000)
    expect(await again()).toMatchObject({ status: "handled", handledAt: "2027-01-04T08:00:02.000Z" })
    const wrong = await t.fetch("PATCH", `/received-events/${id}`, { body: { status: "handled" }, userId: "sam" })
    expect(wrong.status).toBe(400)
  })

  it("runs once when two people press at once, and never beside a try that's going on", async () => {
    let latch = createLatch()
    const handle = vi.fn<Handle>(async () => latch.opened)
    const t = withSources(handle)
    await t.post("stripe", fromStripe())
    const [{ id } = { id: "" }] = await t.receivedRows()
    const press = async () => t.api.updateReceivedEvent({ receivedEventId: id, status: "pending" }, t.as("sam"))
    // Its first try is still going on.
    expect((await press()).receivedEvent).toMatchObject({ status: "pending", attemptCount: 1 })
    latch.open()
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)

    latch = createLatch()
    travel(1000)
    let answers = 0
    const presses = Array.from({ length: 3 }, async () => {
      await press()
      answers += 1
    })
    // One of them runs it, and the others are told so while it's still going on.
    await vi.waitFor(() => expect(answers).toBe(2), { timeout: 10_000 })
    expect(handle).toHaveBeenCalledTimes(2)
    latch.open()
    await Promise.all(presses)
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["had handled it again", false, "handled", 1],
    ["had it fail once more", true, "pending", 2]
  ] as const)(
    "isn't done for somebody who didn't see yet that another %s",
    async (_, isFailing, status, attemptCount) => {
      const held = createLatch()
      let isHeld = false
      const handle = vi.fn<Handle>(() => {
        if (isFailing) {
          throw new Error("The plans are locked")
        }
      })
      const t = withSources(handle, {
        onQuery: async (method) => {
          if (isHeld && method === "updateMany") {
            isHeld = false
            await held.opened
          }
        }
      })
      await t.post("stripe", fromStripe())
      await t.settle()
      const [{ id } = { id: "" }] = await t.receivedRows()
      travel(minutes(1))

      // This one has read it, and is about to take it.
      isHeld = true
      const late = t.api.updateReceivedEvent({ receivedEventId: id, status: "pending" })
      await vi.waitFor(() => expect(isHeld).toBe(false))
      await (isFailing ? t.run() : t.api.updateReceivedEvent({ receivedEventId: id, status: "pending" }))
      expect(handle).toHaveBeenCalledTimes(2)
      held.open()
      expect((await late).receivedEvent).toMatchObject({ status, attemptCount })
      expect(handle).toHaveBeenCalledTimes(2)
    }
  )

  it("helps right away with one that a server left halfway", async () => {
    const first = withSources(async () => new Promise(() => undefined))
    void first.post("stripe", fromStripe())
    await vi.waitFor(async () => expect(await first.receivedRows()).toHaveLength(1))
    travel(minutes(6))
    const t = withSources(() => undefined, { beside: first })
    const [{ id } = { id: "" }] = await t.receivedRows()
    const { receivedEvent } = await t.api.updateReceivedEvent({ receivedEventId: id, status: "pending" })
    expect(receivedEvent).toMatchObject({ status: "handled", attemptCount: 1 })
  })

  it("says it's gone when it was deleted meanwhile", async () => {
    let isGone = false
    const t: ReturnType<typeof withSources> = withSources(async ({ db }) => {
      if (isGone) {
        await db.deleteMany({ model: "webhooks.receivedEvent", where: [] })
      }
    })
    await t.post("stripe", fromStripe())
    await t.settle()
    const [{ id } = { id: "" }] = await t.receivedRows()
    isGone = true
    expect(await codeOf(t.api.updateReceivedEvent({ receivedEventId: id, status: "pending" }))).toBe("NOT_FOUND")
  })
})

describe("what the app hands over itself", () => {
  const missed = { source: "stripe", id: "evt_9", type: "invoice.paid", payload: { amount: 5 } } as const

  it("is taken in like a signed request, and waits for how it goes", async () => {
    const handle = vi.fn<Handle>()
    const t = withSources(handle)
    expect(await t.api.receive({ ...missed, headers: { "x-shop": "acme" } })).toEqual({
      receivedEvent: expect.objectContaining({ externalId: "evt_9", status: "handled", headers: { "x-shop": "acme" } }),
      isRepeat: false
    })
    expect(await t.api.receive(missed)).toMatchObject({ receivedEvent: { status: "handled" }, isRepeat: true })
    // The sender still sends it after that.
    await t.post("stripe", fromStripe({ body: stripeEvent("evt_9") }))
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)
    expect(handle.mock.calls[0]?.[0].event.payload).toEqual({ amount: 5 })
  })

  it("is saved as JSON, so a date is text by the time it's handled", async () => {
    const handle = vi.fn<Handle>()
    const t = withSources(handle)
    await t.api.receive({ ...missed, payload: { paidAt: new Date() } })
    expect(handle.mock.calls[0]?.[0].event.payload).toEqual({ paidAt: "2027-01-04T08:00:00.000Z" })
  })

  it("is skipped when the source doesn't take its type", async () => {
    const t = withSources()
    expect(await t.api.receive({ ...missed, type: "customer.created" })).toEqual({
      receivedEvent: null,
      isRepeat: false
    })
    expect(await codeOf(t.api.receive({ ...missed, source: "shopify" as "stripe" }))).toBe("NOT_FOUND")
    expect(await codeOf(t.api.receive({ ...missed, id: "" }))).toBe("INVALID_INPUT")
  })

  it("can only come from server code", async () => {
    const t = withSources()
    for (const path of ["/receive", "/received-events"]) {
      expect((await t.fetch("POST", path, { body: missed, userId: "sam" })).status).toBe(404)
    }
    expect(await t.receivedRows()).toEqual([])
  })
})
