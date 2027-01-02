import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { memoryDatabase, memoryWrite } from "../test/memory-database"
import {
  createBetterApps,
  defineEvent,
  defineFeature,
  eventModel,
  setupFeature,
  type Actor,
  type BetterApp,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type ErrorContext,
  type EventHandlers,
  type Identity,
  type ReceivedEventData
} from "./index"

const alex: Actor = { userId: "alex", orgId: "acme", roles: ["admin"] }
const signedIn = new Request("https://app.example.com/invoices", { headers: { "x-user": "alex" } })

const noted = setupFeature({ events: { "note.added": defineEvent<{ noteId: string; addedAt: Date }>() } })
const notes = noted.defineFeature({
  id: "notes",
  actions: {
    add: noted.defineAction({
      serverOnly: true,
      handler: ({ emit }) => emit("note.added", { noteId: "n1", addedAt: new Date(0) })
    })
  }
})

const events = {
  "invoice.paid": defineEvent<{ invoiceId: string; paidAt: Date }>(),
  "invoice.archived": defineEvent<{ invoiceId: string }>()
}
const paid = { invoiceId: "i1", paidAt: new Date(0) }

const identity = () => ({
  getActor: vi.fn<Identity["getActor"]>(async (request) => (request.headers.get("x-user") === "alex" ? alex : null)),
  getActorsFor: async () => []
})

/** An app whose features hear `invoice.paid`, with the events they received. */
function setup() {
  const memory = memoryDatabase()
  const received: BetterAppsEvent[] = []
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
  const audit = defineFeature({ id: "audit", on: { app: { "invoice.paid": (event) => void received.push(event) } } })
  const user = identity()
  const app = createBetterApps({ database: memory.database, identity: user, features: [audit], events, onError })
  return { app, memory, received, onError, identity: user }
}

/** Pays an invoice, as `db.update(invoices).set({ status: "paid" }).where(isSent)` would. */
const pay = memoryWrite((rows) => {
  const sent = rows("invoice").filter((invoice) => invoice.status === "sent")
  for (const invoice of sent) {
    invoice.status = "paid"
  }
  return sent.length
})
const addToHistory = memoryWrite((rows) => rows("history").push({ id: crypto.randomUUID(), type: "paid" }))

afterEach(() => void vi.useRealTimers())

describe("app.emit", () => {
  it("saves an event of the app's own and hands it to whoever listens", async () => {
    const { app, memory, received } = setup()
    expect(await app.emit("invoice.paid", paid)).toBe(true)
    expect(received).toEqual([
      {
        id: expect.any(String),
        feature: "app",
        type: "invoice.paid",
        data: paid,
        actor: null,
        author: null,
        silent: false,
        createdAt: expect.any(Date)
      }
    ])
    expect(memory.tables.get(eventModel)).toEqual([])
  })

  it("rejects an event the app doesn't declare, before anything is saved", async () => {
    const { app, memory } = setup()
    memory.tables.set("invoice", [{ id: "i1", status: "sent" }])
    // @ts-expect-error -- The app has no such event.
    await expect(app.emit("invoice.sent", { invoiceId: "i1" }, { batch: [pay] })).rejects.toThrow(
      'The app doesn\'t declare a "invoice.sent" event. Add it to the `events` of `createBetterApps`.'
    )
    expect(memory.tables.get("invoice")).toEqual([{ id: "i1", status: "sent" }])
  })

  it("names whoever did it: from a request, as an actor, as an author, or nobody", async () => {
    const { app, received } = setup()
    const guest = { type: "guest", guestId: "g1", name: "Sam" } as never
    const createdAt = new Date("2026-01-02T03:04:05Z")
    await app.emit("invoice.paid", paid, { request: signedIn })
    await app.emit("invoice.paid", paid, { actor: alex, silent: true, createdAt })
    await app.emit("invoice.paid", paid, { actor: alex, author: guest })
    await app.emit("invoice.paid", paid, { actor: alex, author: null })
    const byAlex = { type: "user", userId: "alex" }
    expect(received).toMatchObject([
      { actor: alex, author: byAlex, silent: false },
      { actor: alex, author: byAlex, silent: true, createdAt },
      { actor: alex, author: guest },
      { actor: null, author: null }
    ])
  })

  it("leaves an event for later, or until it's due", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
    const { app, received } = setup()
    await app.emit("invoice.paid", paid, { later: true })
    await app.emit("invoice.paid", paid, { availableAt: new Date("2026-01-02T00:00:00Z") })
    expect(received).toHaveLength(0)
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    vi.setSystemTime(new Date("2026-01-02T00:00:00Z"))
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    await expect(app.emit("invoice.paid", paid, { availableAt: new Date("soon") })).rejects.toThrow("valid Date")
  })

  it("hands delivery to waitUntil, and waits when that throws", async () => {
    const { app, received, onError } = setup()
    const kept: Promise<unknown>[] = []
    await app.emit("invoice.paid", paid, { waitUntil: (promise) => void kept.push(promise) })
    expect(kept).toHaveLength(1)
    await Promise.all(kept)
    expect(received).toHaveLength(1)

    const ended = new Error("The context has ended")
    await app.emit("invoice.paid", paid, {
      waitUntil: () => {
        throw ended
      }
    })
    expect(received).toHaveLength(2)
    expect(onError).toHaveBeenCalledWith(ended, { feature: "app" })
  })

  describe("with the app's own writes", () => {
    it("saves them with the event, or saves nothing when the first changes nothing", async () => {
      const { app, memory, received } = setup()
      memory.tables.set("invoice", [{ id: "i1", status: "sent" }])
      expect(await app.emit("invoice.paid", paid, { batch: [pay, addToHistory] })).toBe(true)
      expect(memory.batches[0]).toMatchObject([{ type: "create", model: eventModel }])
      expect(await app.emit("invoice.paid", paid, { batch: [pay, addToHistory] })).toBe(false)
      expect(memory.tables.get("invoice")).toEqual([{ id: "i1", status: "paid" }])
      expect(memory.tables.get("history")).toHaveLength(1)
      expect(received).toHaveLength(1)
    })

    it("throws a write's error, and saves and sends nothing", async () => {
      const { app, memory, received } = setup()
      memory.tables.set("invoice", [{ id: "i1", status: "sent" }])
      memory.failNextWrite(new Error("Disk full"))
      await expect(app.emit("invoice.paid", paid, { batch: [pay] })).rejects.toThrow("Disk full")
      expect(memory.tables.get("invoice")).toEqual([{ id: "i1", status: "sent" }])
      expect(received).toHaveLength(0)
    })

    it("saves them and answers the same when nobody listens, without looking up who's signed in", async () => {
      const { app, memory, identity } = setup()
      memory.tables.set("invoice", [{ id: "i1", status: "sent" }])
      const archive = () => app.emit("invoice.archived", { invoiceId: "i1" }, { batch: [pay], request: signedIn })
      expect(await archive()).toBe(true)
      expect(await archive()).toBe(false)
      expect(memory.tables.get("invoice")).toEqual([{ id: "i1", status: "paid" }])
      expect(memory.tables.get(eventModel) ?? []).toEqual([])
      expect(identity.getActor).not.toHaveBeenCalled()
    })

    it("needs at least one", async () => {
      const { app } = setup()
      // @ts-expect-error -- An empty list has no first write.
      await expect(app.emit("invoice.paid", paid, { batch: [] })).rejects.toThrow("needs at least one write")
    })
  })

  describe("in a transaction of the app's own", () => {
    it("saves the event in it, and leaves it to the next delivery run", async () => {
      const { app, memory, received } = setup()
      const tx = { rollback: () => undefined }
      expect(await app.emit("invoice.paid", paid, { tx, actor: alex })).toBe(true)
      expect(memory.transactions).toEqual([tx])
      expect(received).toHaveLength(0)
      expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
      expect(received).toMatchObject([{ actor: alex }])
    })

    it("doesn't take a batch or a request with it", async () => {
      const { app } = setup()
      const tx = {}
      // @ts-expect-error -- The writes are either in the batch or in the transaction.
      await expect(app.emit("invoice.paid", paid, { tx, batch: [pay] })).rejects.toThrow("not both")
      // @ts-expect-error -- The actor is read before the transaction.
      await expect(app.emit("invoice.paid", paid, { tx, request: signedIn })).rejects.toThrow("pass `actor`")
      // @ts-expect-error -- Nothing is delivered yet.
      expect(await app.emit("invoice.paid", paid, { tx, waitUntil: () => undefined })).toBe(true)
    })
  })
})

describe("the app's on", () => {
  it("hears its features' events and its own, with their data typed as JSON carries it", async () => {
    const received: string[] = []
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [notes],
      events,
      on: {
        notes: {
          "note.added": ({ data, feature }) => {
            expectTypeOf(data).toEqualTypeOf<{ noteId: string; addedAt: string }>()
            received.push(`${feature} ${data.noteId}`)
          }
        },
        app: {
          "invoice.paid": ({ data, feature }) => {
            expectTypeOf(data).toEqualTypeOf<{ invoiceId: string; paidAt: string }>()
            received.push(`${feature} ${data.invoiceId}`)
          }
        }
      }
    })
    await app.api.notes.add()
    await app.emit("invoice.paid", paid)
    expect(received).toEqual(["notes n1", "app i1"])
  })

  it("leaves out a handler that's undefined, such as one a setting turns off", async () => {
    const { database, tables } = memoryDatabase()
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const app = createBetterApps({
      database,
      identity: identity(),
      features: [notes],
      events,
      onError,
      on: { notes: { "note.added": undefined }, app: undefined }
    })
    await app.api.notes.add()
    expect(await app.emit("invoice.paid", paid)).toBe(true)
    expect(onError).not.toHaveBeenCalled()
    expect(tables.get(eventModel) ?? []).toEqual([])
  })

  it("tries a handler that throws again, and reports it", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const send = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("The mail server is down"))
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [],
      events,
      on: { app: { "invoice.paid": () => send() } },
      onError
    })
    await app.emit("invoice.paid", paid)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "The mail server is down" }), {
      feature: "app",
      event: expect.objectContaining({ type: "invoice.paid" })
    })
    vi.advanceTimersByTime(30_000)
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
  })

  it("lets a handler send the app's own events, with who did it and silent kept", async () => {
    const received: BetterAppsEvent[] = []
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [],
      events,
      on: {
        app: {
          "invoice.paid": ({ data }, { emit }) => {
            emit("invoice.archived", { invoiceId: data.invoiceId })
            // @ts-expect-error -- The event says which invoice it was.
            expectTypeOf(emit).toBeCallableWith("invoice.archived", {})
          },
          "invoice.archived": (event) => void received.push(event)
        }
      }
    })
    await app.emit("invoice.paid", paid, { actor: alex, silent: true })
    expect(received).toMatchObject([{ type: "invoice.archived", actor: alex, silent: true }])
  })

  it("takes handlers from another file, typed by the feature's own event data", async () => {
    const received: string[] = []
    const noteEmails = {
      "note.added": ({ data }) => void received.push(data.noteId)
    } satisfies EventHandlers<{ "note.added": { noteId: string } }>
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [notes],
      on: { notes: noteEmails }
    })
    await app.api.notes.add()
    expect(received).toEqual(["n1"])
  })
})

describe("per-handler retries", () => {
  const start = Date.UTC(2027, 0, 4, 8)

  it("keeps missing handlers pending across deployments, even with no listeners, and excludes new handlers", async () => {
    vi.setSystemTime(start)
    const { database } = memoryDatabase()
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const options = { database, identity: identity(), events, onError }
    const email = vi.fn<() => void>().mockImplementationOnce(() => {
      throw new Error("Offline")
    })
    const send = defineFeature({ id: "email", on: { app: { "invoice.paid": email } } })
    const audit = vi.fn<() => void>()
    const log = defineFeature({ id: "audit", on: { app: { "invoice.paid": audit } } })
    const first = createBetterApps({ ...options, features: [send, log] })
    await first.emit("invoice.paid", paid)
    const [original] = await first.db.findMany({ model: eventModel })
    onError.mockClear()

    vi.setSystemTime(start + 30_000)
    const empty = createBetterApps({ ...options, features: [] })
    expect(await empty.deliverEvents()).toEqual({ delivered: 0, failed: 1 })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("email:on") }), {
      feature: "app",
      event: expect.objectContaining({ id: original?.id, type: "invoice.paid" })
    })
    expect(await empty.db.findMany({ model: eventModel })).toMatchObject([
      { id: original?.id, retryFor: ["email:on"], attempts: 2, availableAt: new Date(start + 90_000) }
    ])
    const notify = vi.fn<() => void>()
    const added = defineFeature({ id: "notify", on: { app: { "invoice.paid": notify } } })
    vi.setSystemTime(start + 90_000)
    const restored = createBetterApps({ ...options, features: [added, log, send] })
    expect(await restored.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(email).toHaveBeenCalledTimes(2)
    expect(audit).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    expect(await restored.db.findMany({ model: eventModel })).toEqual([])
  })

  it("distinguishes the app, a feature's named handler and that same feature's onAny handler", async () => {
    vi.setSystemTime(start)
    const named = vi.fn<() => void>()
    const failsOnce = () =>
      vi.fn<() => void>().mockImplementationOnce(() => {
        throw new Error("Offline")
      })
    const any = failsOnce()
    const own = failsOnce()
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      events: { "invoice.paid": defineEvent<typeof paid>({ getOrgId: () => "acme" }) },
      features: [
        defineFeature({
          id: "audit",
          on: { app: { "invoice.paid": named } },
          onAny: { wants: async (about) => about.map(() => true), handle: any }
        })
      ],
      on: { app: { "invoice.paid": own } }
    })
    await app.emit("invoice.paid", paid)
    expect(await app.db.findMany({ model: eventModel })).toMatchObject([{ retryFor: ["app:on", "audit:onAny"] }])
    vi.setSystemTime(start + 30_000)
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(named).toHaveBeenCalledTimes(1)
    expect(own).toHaveBeenCalledTimes(2)
    expect(any).toHaveBeenCalledTimes(2)
  })

  it.each(["rollback", "lost acknowledgement"] as const)("publishes the follow-up once after a %s", async (fault) => {
    vi.setSystemTime(start)
    const memory = memoryDatabase()
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const offline = vi.fn<() => void>().mockImplementationOnce(() => {
      throw new Error("Offline")
    })
    const archived = vi.fn<() => void>()
    const failure = new Error("Connection lost")
    let calls = 0
    const app = createBetterApps({
      database: (options) => {
        const db = memory.database(options)
        return {
          ...db,
          async batchWith(input) {
            const saved = await db.batchWith(input)
            if (fault === "lost acknowledgement" && calls === 1) {
              throw failure
            }
            return saved
          }
        }
      },
      identity: identity(),
      events,
      onError,
      features: [defineFeature({ id: "email", on: { app: { "invoice.paid": offline } } })],
      on: {
        app: {
          "invoice.paid": (_event, { emit }) => {
            emit("invoice.archived", { invoiceId: "i1" }, { later: true })
            calls += 1
            if (calls === 1 && fault === "rollback") {
              memory.failNextWrite(failure)
            }
          },
          "invoice.archived": archived
        }
      }
    })
    await app.emit("invoice.paid", paid)
    expect(onError).toHaveBeenCalledWith(failure, expect.objectContaining({ feature: "app" }))
    const saved = fault === "lost acknowledgement"
    expect(await app.deliverEvents()).toEqual({ delivered: saved ? 1 : 0, failed: 0 })
    expect(await app.db.findMany({ model: eventModel })).toMatchObject([{ type: "invoice.paid" }])
    vi.setSystemTime(start + 30_000)
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(calls).toBe(saved ? 1 : 2)
    expect(offline).toHaveBeenCalledTimes(2)
    expect(archived).toHaveBeenCalledTimes(saved ? 1 : 0)
    expect(await app.deliverEvents()).toEqual({ delivered: saved ? 0 : 1, failed: 0 })
    expect(archived).toHaveBeenCalledTimes(1)
    expect(await app.db.findMany({ model: eventModel })).toEqual([])
  })
})

describe("when another delivery takes over an expired lease", () => {
  const start = Date.UTC(2027, 0, 4, 8)

  type Outcome = "fails" | "finishes" | "leaves a follow-up"

  async function overlap(features: BetterAppsFeature[] = []) {
    vi.setSystemTime(start)
    const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
    const release: ((outcome: Outcome) => void)[] = []
    const archived: string[] = []
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features,
      events,
      onError,
      on: {
        app: {
          "invoice.paid": async (_event, { emit }) => {
            const attempt = release.length + 1
            if (attempt > 2) {
              return
            }
            const outcome = await new Promise<Outcome>((resolve) => release.push(resolve))
            if (outcome === "fails") {
              throw new Error(`Delivery ${attempt} failed`)
            }
            if (outcome === "leaves a follow-up") {
              emit("invoice.archived", { invoiceId: `from-${attempt}` }, { later: true })
            }
          },
          "invoice.archived": ({ data }) => void archived.push(data.invoiceId)
        }
      }
    })
    await app.emit("invoice.paid", paid, { later: true })
    const expired = app.deliverEvents()
    await vi.waitFor(() => expect(release).toHaveLength(1))
    vi.setSystemTime(start + 301_000)
    const current = app.deliverEvents()
    await vi.waitFor(() => expect(release).toHaveLength(2))
    const waiting = async () => app.db.findMany({ model: eventModel })
    return { app, expired, current, release, archived, onError, waiting }
  }

  it.each(["fails", "finishes", "leaves a follow-up"] as const)(
    "keeps the new worker's claim when the old worker %s",
    async (first) => {
      const { app, expired, current, release, archived, onError, waiting } = await overlap()
      const claimed = await waiting()
      release[0]!(first)
      const staleReport = await expired
      // The first retry would be due now, but the new worker still has 270 seconds left.
      vi.setSystemTime(start + 331_000)
      const third = await app.deliverEvents()
      const pending = await waiting()
      release[1]!("leaves a follow-up")
      const currentReport = await current

      expect(staleReport.delivered).toBe(0)
      expect(onError).toHaveBeenCalledTimes(first === "fails" ? 1 : 0)
      expect(third).toEqual({ delivered: 0, failed: 0 })
      expect(pending).toEqual(claimed)
      expect(currentReport).toEqual({ delivered: 1, failed: 0 })
      expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
      expect(archived).toEqual(["from-2"])
    }
  )

  it("rejects both the old worker's retry list and its follow-up after a partial success", async () => {
    const email = defineFeature({
      id: "email",
      on: {
        app: {
          "invoice.paid": () => {
            throw new Error("Offline")
          }
        }
      }
    })
    const { expired, current, release, waiting } = await overlap([email])
    release[1]!("fails")
    await current
    release[0]!("leaves a follow-up")
    await expired
    expect(await waiting()).toMatchObject([
      { type: "invoice.paid", attempts: 2, retryFor: expect.arrayContaining(["email:on", "app:on"]) }
    ])
  })

  it("keeps the new worker's retry time and error when the old worker fails last", async () => {
    const { app, expired, current, release, waiting } = await overlap()
    release[1]!("fails")
    await current
    release[0]!("fails")
    await expired
    expect(await waiting()).toMatchObject([
      { attempts: 2, availableAt: new Date(start + 361_000), lastError: "Delivery 2 failed" }
    ])
    vi.setSystemTime(start + 361_000)
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
  })
})

describe("whose event it is", () => {
  it("doesn't let a feature take the app's place", () => {
    const options = { database: memoryDatabase().database, identity: identity() }
    expect(() => createBetterApps({ ...options, features: [defineFeature({ id: "app" })] })).toThrow(
      'No feature can have the id "app"'
    )
  })

  it("keeps a feature's event apart from the app's with the same name", async () => {
    const received: string[] = []
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [notes],
      events: { "note.added": defineEvent<{ from: string }>() },
      on: {
        notes: { "note.added": ({ data }) => void received.push(data.noteId) },
        app: { "note.added": ({ data }) => void received.push(data.from) }
      }
    })
    await app.emit("note.added", { from: "the app" })
    await app.api.notes.add()
    expect(received).toEqual(["the app", "n1"])
  })

  it("types the events by feature and name", () => {
    const { app } = setup()
    type Events = typeof app.$Infer.Events
    expectTypeOf<Extract<Events, { type: "invoice.paid" }>["data"]>().toEqualTypeOf<{
      invoiceId: string
      paidAt: string
    }>()
    expectTypeOf<Events["feature"]>().toEqualTypeOf<"app">()
  })

  it("types a feature's dates as the text they arrive as", () => {
    const app = createBetterApps({ database: memoryDatabase().database, identity: identity(), features: [notes] })
    expectTypeOf<typeof app.$Infer.Events>().toHaveProperty("data").toEqualTypeOf<{ noteId: string; addedAt: string }>()
    expectTypeOf<ReceivedEventData<typeof events>["invoice.paid"]>().toEqualTypeOf<{
      invoiceId: string
      paidAt: string
    }>()
  })

  it("types what's sent by the event's name, and what comes back", () => {
    const { app } = setup()
    const send = () => app.emit("invoice.paid", { invoiceId: "i1", paidAt: new Date() })
    expectTypeOf(send).returns.toEqualTypeOf<Promise<boolean>>()
    expectTypeOf(app.emit<"invoice.paid">)
      .parameter(1)
      .toEqualTypeOf<{ invoiceId: string; paidAt: Date }>()

    // Each of these is a mistake that doesn't compile. None of them runs.
    const mistakes = [
      // @ts-expect-error -- No event has this name.
      () => app.emit("invoice.payed", { invoiceId: "i1", paidAt: new Date() }),
      // @ts-expect-error -- The event has data.
      () => app.emit("invoice.paid"),
      // @ts-expect-error -- The event says when it was paid.
      () => app.emit("invoice.paid", { invoiceId: "i1" }),
      // @ts-expect-error -- The date is a Date.
      () => app.emit("invoice.paid", { invoiceId: "i1", paidAt: "yesterday" }),
      // @ts-expect-error -- The data has no such field.
      () => app.emit("invoice.paid", { invoiceId: "i1", paidAt: new Date(), amuont: 5 }),
      // @ts-expect-error -- No option has this name.
      () => app.emit("invoice.paid", { invoiceId: "i1", paidAt: new Date() }, { waitUntill: () => undefined })
    ]
    expectTypeOf(mistakes).toBeArray()
  })

  it("types what a handler sends the same way", () => {
    createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [],
      events,
      on: {
        app: {
          "invoice.archived": (_event, { emit }) => {
            expectTypeOf(emit<"invoice.paid">)
              .parameter(1)
              .toEqualTypeOf<{ invoiceId: string; paidAt: Date }>()
            const mistakes = [
              // @ts-expect-error -- No event has this name.
              () => emit("invoice.payed", { invoiceId: "i1", paidAt: new Date() }),
              // @ts-expect-error -- The event says when it was paid.
              () => emit("invoice.paid", { invoiceId: "i1" })
            ]
            expectTypeOf(mistakes).toBeArray()
          }
        }
      }
    })
  })

  it("keeps the features readable for the client, the hooks and helpers that take any app", () => {
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: identity(),
      features: [notes],
      events: { "invoice.archived": defineEvent() }
    })
    type FeaturesOf<App> = App extends BetterApp<infer Features> ? Features[number]["id"] : "none"
    expectTypeOf<FeaturesOf<typeof app>>().toEqualTypeOf<"notes">()
    const serve = <const Features extends readonly BetterAppsFeature[]>(served: BetterApp<Features>) => served.api
    expectTypeOf(serve(app)).toHaveProperty("notes")
  })
})
