import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { memoryDatabase, memoryWrite } from "../test/memory-database"
import {
  createBetterApps,
  defineAction,
  defineEvent,
  defineFeature,
  eventModel,
  setupFeature,
  type Actor,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type DatabaseAdapterFactory,
  type ErrorContext,
  type Identity,
  type OnAny,
  type OrgEvent,
  type OrgEventType,
  type StandardSchemaV1
} from "./index"

const alex: Actor = { userId: "alex", orgId: "acme", roles: [] }

interface Note {
  noteId: string
  orgId: string
  text: string
  addedAt: Date
}

const noteEvents = {
  "note.added": defineEvent<Note>({
    getOrgId: ({ orgId }) => orgId,
    isRestricted: async ({ noteId }, { subjects }) => subjects.isRestricted({ subjectType: "note", subjectId: noteId }),
    omit: ["text"],
    example: { noteId: "n1", orgId: "acme", text: "Call back", addedAt: new Date(0) }
  }),
  "note.opened": defineEvent<{ noteId: string }>()
}
const noteList: StandardSchemaV1<Note[]> = {
  "~standard": { version: 1, vendor: "test", validate: (value) => ({ value: value as Note[] }) }
}
const noted = setupFeature({ events: noteEvents })
const noteOf = (noteId: string, orgId = "acme") => ({ noteId, orgId, text: "Call back", addedAt: new Date(0) })

const notes = noted.defineFeature({
  id: "notes",
  subjects: {
    note: { canView: () => true, isRestricted: ({ subjectId }) => subjectId.startsWith("private-") }
  },
  actions: {
    add: noted.defineAction({
      serverOnly: true,
      input: noteList,
      handler: async ({ input, emit, db }) => {
        for (const note of input) {
          emit("note.added", note)
        }
        await db.batch([{ type: "create", model: "notes.note", data: { id: "n1" } }])
      }
    }),
    open: noted.defineAction({ serverOnly: true, handler: ({ emit }) => emit("note.opened", { noteId: "n1" }) })
  }
})

const events = {
  "invoice.paid": defineEvent<{ invoiceId: string; orgId: string; card: string }>({
    getOrgId: ({ orgId }) => orgId,
    getSubjects: ({ invoiceId, card }) => [
      { subjectType: "invoice", subjectId: invoiceId },
      { subjectType: "card", subjectId: card }
    ],
    omit: ["card"]
  }),
  "invoice.viewed": defineEvent<{ invoiceId: string }>()
}
const paid = { invoiceId: "i1", orgId: "acme", card: "4242" }

/** A feature that hears every event, with the events it was asked about and the ones it handled. */
function listener(
  wants: (event: OrgEvent) => boolean = () => true,
  { id = "webhooks", ...rest }: Partial<BetterAppsFeature> = {}
) {
  const asked: OrgEvent[][] = []
  const handled: (OrgEvent & { isRestricted: boolean })[] = []
  const onAny: OnAny = {
    wants: async (about) => {
      asked.push([...about])
      return about.map((event) => wants(event))
    },
    handle: (event) => void handled.push(event)
  }
  return { feature: defineFeature({ id, onAny, ...rest }), asked, handled }
}

function setup<const Features extends readonly BetterAppsFeature[]>(
  features: Features,
  { database }: { database?: (memory: DatabaseAdapterFactory) => DatabaseAdapterFactory } = {}
) {
  const memory = memoryDatabase()
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
  const identity = {
    getActor: vi.fn<Identity["getActor"]>(async () => alex),
    getActorsFor: async () => []
  }
  const app = createBetterApps({
    database: database ? database(memory.database) : memory.database,
    identity,
    features: [notes, ...features] as const,
    events,
    onError
  })
  const waiting = () => (memory.tables.get(eventModel) ?? []).map((row) => row.type)
  return { app, memory, onError, identity, waiting }
}

const pay = memoryWrite((rows) => {
  const sent = rows("invoice").filter((invoice) => invoice.status === "sent")
  for (const invoice of sent) {
    invoice.status = "paid"
  }
  return sent.length
})

describe("a feature that hears every event", () => {
  it("handles those of other features and of the app that say which organization they're about", async () => {
    const { feature, handled } = listener()
    const { app } = setup([feature])
    await app.api.notes.add([noteOf("n1"), noteOf("private-1", "globex")], { actor: alex })
    await app.api.notes.open()
    await app.emit("invoice.paid", paid)
    await app.emit("invoice.viewed", { invoiceId: "i1" })
    expect(handled).toEqual([
      {
        id: expect.any(String),
        feature: "notes",
        type: "note.added",
        data: { noteId: "n1", orgId: "acme", addedAt: new Date(0) },
        orgId: "acme",
        subjects: [],
        isRestricted: false,
        actor: alex,
        author: { type: "user", userId: "alex" },
        silent: false,
        createdAt: expect.any(Date)
      },
      expect.objectContaining({ orgId: "globex", isRestricted: true }),
      expect.objectContaining({
        feature: "app",
        type: "invoice.paid",
        data: { invoiceId: "i1", orgId: "acme" },
        // They can come from what stays inside, which `data` no longer has.
        subjects: [
          { subjectType: "invoice", subjectId: "i1" },
          { subjectType: "card", subjectId: "4242" }
        ],
        isRestricted: false
      })
    ])
  })

  it("gets an event after everyone who names it, so what they remove is gone by then", async () => {
    const order: string[] = []
    const app = createBetterApps({
      database: memoryDatabase().database,
      identity: { getActor: async () => alex, getActorsFor: async () => [] },
      features: [
        defineFeature({
          id: "webhooks",
          onAny: { wants: async (about) => about.map(() => true), handle: () => void order.push("webhooks") }
        }),
        defineFeature({ id: "files", on: { app: { "invoice.paid": () => void order.push("files") } } })
      ],
      events,
      on: {
        app: {
          "invoice.paid": async () => {
            await new Promise((resolve) => setTimeout(resolve, 5))
            order.push("the app")
          }
        }
      }
    })
    await app.emit("invoice.paid", paid)
    expect(order).toEqual(["files", "the app", "webhooks"])
  })

  it("gets no organization for an event that names it as empty text", async () => {
    const { feature, asked, handled } = listener()
    const { app } = setup([feature])
    await app.emit("invoice.paid", { ...paid, orgId: "" })
    expect([asked[0]?.[0]?.orgId, handled[0]?.orgId]).toEqual([null, null])
  })

  it("is asked once for each write, before it, and only the events it wants are saved", async () => {
    const { feature, asked, handled } = listener((event) => event.orgId === "acme")
    const { app, memory } = setup([feature])
    await app.api.notes.add([noteOf("n1"), noteOf("n2", "globex"), noteOf("n3")])
    expect(asked).toEqual([
      [
        expect.objectContaining({ data: { noteId: "n1", orgId: "acme", addedAt: new Date(0) }, orgId: "acme" }),
        expect.objectContaining({ orgId: "globex" }),
        expect.objectContaining({ orgId: "acme" })
      ]
    ])
    expect(memory.batches[0]).toEqual([
      { type: "create", model: "notes.note", data: { id: "n1" } },
      {
        type: "createMany",
        model: eventModel,
        data: [
          expect.objectContaining({ data: noteOf("n1"), id: asked[0]?.[0]?.id }),
          expect.objectContaining({ data: noteOf("n3"), id: asked[0]?.[2]?.id })
        ]
      }
    ])
    expect(handled.map(({ data }) => data)).toEqual([
      expect.objectContaining({ noteId: "n1" }),
      expect.objectContaining({ noteId: "n3" })
    ])
  })

  it("isn't asked about an event a handler names, which gets all of its data, and handles it too", async () => {
    const received: BetterAppsEvent[] = []
    const { feature, asked, handled } = listener(() => false)
    const audit = defineFeature({
      id: "audit",
      on: { notes: { "note.added": (event) => void received.push(event) } }
    })
    const { app } = setup([feature, audit])
    await app.api.notes.add([noteOf("n1")])
    expect(asked).toEqual([])
    expect(received).toEqual([expect.objectContaining({ data: noteOf("n1") })])
    expect(handled).toEqual([expect.objectContaining({ data: { noteId: "n1", orgId: "acme", addedAt: new Date(0) } })])
  })

  it("handles an event that only another such feature wants", async () => {
    const eager = listener()
    const picky = listener(() => false, { id: "picky" })
    const { app } = setup([picky.feature, eager.feature])
    await app.emit("invoice.paid", paid)
    expect([picky.handled.length, eager.handled.length]).toEqual([1, 1])
  })

  it("reads inside the app's own transaction when the event is sent in one", async () => {
    const readFrom: string[] = []
    const { feature } = listener(undefined, {
      onAny: {
        wants: async (about, { db }) => {
          readFrom.push(db.id)
          return about.map(() => false)
        },
        handle: () => undefined
      }
    })
    const { app, waiting } = setup([feature], {
      database: (memory) => (options) => {
        const adapter = memory(options)
        return { ...adapter, withTransaction: () => ({ ...adapter, id: "transaction" }) }
      }
    })
    await app.emit("invoice.paid", paid, { tx: {} })
    await app.emit("invoice.paid", paid)
    expect(readFrom).toEqual(["transaction", "memory"])
    expect(waiting()).toEqual([])
  })

  it("doesn't keep the app's own writes from being saved, with the same answer, when it wants nothing", async () => {
    const { app, memory, waiting } = setup([listener(() => false).feature])
    memory.tables.set("invoice", [{ id: "i1", status: "sent" }])
    expect(await app.emit("invoice.paid", paid, { batch: [pay] })).toBe(true)
    expect(memory.tables.get("invoice")).toEqual([{ id: "i1", status: "paid" }])
    expect(await app.emit("invoice.paid", paid, { batch: [pay] })).toBe(false)
    expect(waiting()).toEqual([])
  })

  it("is asked about the events a handler leaves for later, before they're written with its event's removal", async () => {
    const chained = setupFeature({
      events: { "step.due": defineEvent<{ step: number }>({ getOrgId: () => "acme" }) }
    })
    const chain = chained.defineFeature({
      id: "chain",
      on: {
        notes: {
          "note.added": (_event, { emit }) => {
            emit("step.due", { step: 1 }, { later: true })
            emit("step.due", { step: 2 }, { later: true })
          }
        }
      }
    })
    const { feature, asked, handled } = listener(({ data }) => (data as { step: number }).step === 2)
    const { app, memory } = setup([chain, feature])
    await app.api.notes.add([noteOf("n1")])
    expect(asked.map((about) => about.map(({ data }) => data))).toEqual([[{ step: 1 }, { step: 2 }]])
    const [, removal] = memory.batches
    expect(removal).toEqual([
      expect.objectContaining({ type: "deleteMany", model: eventModel }),
      {
        type: "create",
        model: eventModel,
        data: expect.objectContaining({ id: asked[0]?.[1]?.id, data: { step: 2 } })
      }
    ])
    await app.deliverEvents()
    expect(handled.at(-1)).toMatchObject({ type: "step.due", data: { step: 2 } })
  })

  it("can leave events for later from both its handlers of one event", async () => {
    const own = setupFeature({ events: { "step.due": defineEvent<{ from: string }>() } })
    const steps: unknown[] = []
    const { app, onError, waiting } = setup([
      own.defineFeature({
        id: "chain",
        on: {
          notes: { "note.added": (_event, { emit }) => emit("step.due", { from: "on" }, { later: true }) },
          chain: { "step.due": ({ data }) => void steps.push(data) }
        },
        onAny: {
          wants: async (about) => about.map(() => true),
          handle: (_event, { emit }) => emit("step.due", { from: "onAny" }, { later: true })
        }
      })
    ])
    await app.api.notes.add([noteOf("n1")])
    expect(onError).not.toHaveBeenCalled()
    expect(waiting()).toEqual(["step.due", "step.due"])
    await app.deliverEvents()
    expect(steps).toEqual(expect.arrayContaining([{ from: "on" }, { from: "onAny" }]))
  })

  it("gets the events it can't say it wants, and the failure is reported as its own", async () => {
    const failure = new Error("No answer")
    const { feature, handled } = listener(() => {
      throw failure
    })
    const { app, onError } = setup([feature])
    await app.emit("invoice.paid", paid)
    expect(onError.mock.calls).toEqual([[failure, { feature: "webhooks" }]])
    expect(handled).toHaveLength(1)
  })

  it("leaves an event whose organization can't be read to be retried, and reports that as its feature's", async () => {
    let isBroken = true
    const broken = new Error("No organization")
    const orders = setupFeature({
      events: {
        "order.sent": defineEvent<{ orderId: string }>({
          getOrgId: () => {
            if (isBroken) {
              throw broken
            }
            return "acme"
          }
        })
      }
    })
    const { feature, asked, handled } = listener()
    const { app, memory, onError, waiting } = setup([
      feature,
      orders.defineFeature({
        id: "orders",
        actions: {
          send: orders.defineAction({ serverOnly: true, handler: ({ emit }) => emit("order.sent", { orderId: "o1" }) })
        }
      })
    ])
    await app.api.orders.send()
    expect(asked).toEqual([])
    expect(onError.mock.calls).toEqual([
      [broken, { feature: "orders" }],
      [broken, { feature: "orders", event: expect.objectContaining({ type: "order.sent" }) }]
    ])
    expect([handled.length, waiting()]).toEqual([0, ["order.sent"]])
    isBroken = false
    for (const row of memory.tables.get(eventModel) ?? []) {
      row.availableAt = new Date(0)
    }
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(handled).toMatchObject([{ orgId: "acme" }])
  })

  it("isn't handed an event until it's known whether only some people may see it", async () => {
    const { feature, handled } = listener()
    const failure = new Error("Can't tell")
    const { app, onError, waiting } = setup([
      feature,
      defineFeature({
        id: "tasks",
        events: {
          "task.done": defineEvent({
            getOrgId: () => "acme",
            isRestricted: () => {
              throw failure
            }
          })
        },
        actions: {
          finish: defineAction({ serverOnly: true, handler: ({ emit }) => emit("task.done" as never, {} as never) })
        }
      })
    ])
    await app.api.tasks.finish()
    expect(onError).toHaveBeenCalledWith(failure, expect.objectContaining({ feature: "tasks" }))
    expect([handled.length, waiting()]).toEqual([0, ["task.done"]])
  })

  it("sends its own events from its handler", async () => {
    const own = setupFeature({ events: { "webhook.sent": defineEvent<{ about: string }>() } })
    const received: unknown[] = []
    const { app } = setup([
      own.defineFeature({
        id: "webhooks",
        onAny: {
          wants: async (about) => about.map(() => true),
          handle: async (event, { emit }) => emit("webhook.sent", { about: event.type })
        }
      }),
      defineFeature({ id: "audit", on: { webhooks: { "webhook.sent": ({ data }) => void received.push(data) } } })
    ])
    await app.emit("invoice.paid", paid)
    expect(received).toEqual([{ about: "invoice.paid" }])
  })
})

describe("events that say which organization they're about", () => {
  it("aren't saved, and nobody is looked up, while no feature hears every event", async () => {
    const { app, memory, identity } = setup([])
    await app.emit("invoice.paid", paid, { request: new Request("https://app.example.com") })
    expect(identity.getActor).not.toHaveBeenCalled()
    expect(memory.batches).toEqual([])
  })

  it("can't share a name once a feature hears them all", () => {
    const tasks = (id: string) => defineFeature({ id, events: { "task.done": defineEvent({ getOrgId: () => null }) } })
    const billing = defineFeature({ id: "billing", events: { "invoice.paid": defineEvent({ getOrgId: () => null }) } })
    const { feature } = listener()
    expect(() => setup([tasks("todo"), tasks("chores"), feature])).toThrow(
      'Both the "todo" feature and the "chores" feature declare a "task.done" event'
    )
    expect(() => setup([billing, feature])).toThrow(
      'Both the "billing" feature and the app declare a "invoice.paid" event'
    )
    expect(() => setup([tasks("todo"), tasks("chores"), billing])).not.toThrow()
    // One that doesn't say whose it is reaches only the handlers that name its feature.
    const quiet = defineFeature({ id: "quiet", events: { "invoice.paid": defineEvent() } })
    expect(() => setup([quiet, feature])).not.toThrow()
  })

  it("are listed for actions, with their examples but not the fields that stay inside", async () => {
    let listed: readonly OrgEventType[] = []
    const reader = defineFeature({
      id: "reader",
      actions: { list: defineAction({ serverOnly: true, handler: ({ eventTypes }) => void (listed = eventTypes) }) }
    })
    const { app } = setup([reader])
    await app.api.reader.list()
    expect(listed).toEqual([
      { feature: "notes", type: "note.added", example: { noteId: "n1", orgId: "acme", addedAt: new Date(0) } },
      { feature: "app", type: "invoice.paid" }
    ])
  })

  it("type their options by the event's data", () => {
    defineEvent<Note>({
      getOrgId: (data) => {
        // Text once it was kept.
        expectTypeOf(data.addedAt).toEqualTypeOf<Date | string>()
        return data.orgId
      },
      isRestricted: (data, { subjects }) => {
        expectTypeOf(data.addedAt).toEqualTypeOf<string>()
        return subjects.isRestricted({ subjectType: "note", subjectId: data.noteId })
      }
    })
    // @ts-expect-error -- An event that sets options has to say whose it is.
    defineEvent<Note>({ omit: ["text"] })
    // @ts-expect-error -- It answers with text or null.
    defineEvent<{ orgId?: string }>({ getOrgId: ({ orgId }) => orgId })
    // @ts-expect-error -- The data has no such field.
    defineEvent<Note>({ getOrgId: () => null, omit: ["title"] })
    // @ts-expect-error -- The example lacks fields.
    defineEvent<Note>({ getOrgId: () => null, example: { noteId: "n1" } })
  })

  it("keep the types of what's emitted and received", () => {
    const { app } = setup([listener().feature])
    type Added = Extract<(typeof app)["$Infer"]["Events"], { type: "note.added" }>
    expectTypeOf<Added["data"]["addedAt"]>().toEqualTypeOf<string>()
    expectTypeOf(app.emit<"invoice.paid">)
      .parameter(1)
      .toEqualTypeOf<{ invoiceId: string; orgId: string; card: string }>()
    setupFeature({ events: noteEvents }).defineFeature({
      id: "typed",
      onAny: {
        wants: async (about) => about.map(({ orgId }) => orgId !== null),
        handle: (event, { emit }) => {
          expectTypeOf(event).toEqualTypeOf<OrgEvent & { isRestricted: boolean }>()
          // @ts-expect-error -- It's an event of another feature.
          emit("invoice.paid", paid)
        }
      }
    })
    // @ts-expect-error -- A feature that hears every event says which ones it wants.
    defineFeature({ id: "typed", onAny: { handle: () => undefined } })
  })
})
