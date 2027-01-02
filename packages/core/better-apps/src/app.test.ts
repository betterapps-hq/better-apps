import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { memoryDatabase, type MemoryDatabase } from "../test/memory-database"
import {
  BetterAppsError,
  createBetterApps,
  defineAction,
  defineEvent,
  defineFeature,
  eventModel,
  setupFeature,
  type Actor,
  type ApiCallOptions,
  type BetterAppsEvent,
  type BetterAppsFeature,
  type ErrorContext,
  type EventHandlers,
  type Identity,
  type Row,
  type StandardSchemaV1
} from "./index"

// A Standard Schema validator, as zod or Valibot would provide.
const noteInput: StandardSchemaV1<{ text: string }, { text: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value) => {
      const text = (value as { text?: unknown } | undefined)?.text
      return typeof text === "string" && text.trim() !== ""
        ? { value: { text: text.trim() } }
        : { issues: [{ message: "Text is required.", path: [{ key: "text" }] }] }
    }
  }
}

const failure: StandardSchemaV1<{ code: string; status?: number }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (value) => ({ value: value as { code: string; status?: number } })
  }
}

const ada: Actor = { userId: "ada", orgId: "acme", roles: ["admin"] }

// Reads the actor from an x-user header, the way a provider reads its session cookie.
const identity: Identity = {
  getActor: async (request) => (request.headers.get("x-user") === "ada" ? ada : null),
  getActorsFor: async () => []
}

const noted = setupFeature({ events: { "note.added": defineEvent<{ noteId: string; text: string }>() } })
const notes = noted.defineFeature({
  id: "notes",
  schema: { note: { fields: { text: { type: "string" }, authorId: { type: "string", required: false } } } },
  http: {
    add: { method: "POST", path: "/" },
    whoAmI: { method: "GET", path: "/caller" },
    fail: { method: "POST", path: "/failures" },
    crash: { method: "POST", path: "/crashes" },
    recover: { method: "POST", path: "/recoveries" }
  },
  actions: {
    add: noted.defineAction({
      input: noteInput,
      handler: async ({ input, db, author, emit }) => {
        const id = crypto.randomUUID()
        emit("note.added", { noteId: id, text: input.text })
        const authorId = author?.type === "user" ? author.userId : null
        const [note] = await db.batch([
          { type: "create", model: "notes.note", data: { id, text: input.text, authorId } }
        ])
        return note as Row
      }
    }),
    whoAmI: defineAction({
      handler: ({ actor, author, now, silent, source, request, trusted }) => ({
        actor,
        author,
        now: now.toISOString(),
        silent,
        source,
        hasRequest: request !== null,
        trusted
      })
    }),
    fail: defineAction({
      input: failure,
      handler: ({ input }) => {
        throw new BetterAppsError(input.code, `Failed with ${input.code}.`, { status: input.status })
      }
    }),
    crash: defineAction({
      handler: () => {
        throw new Error("secret detail")
      }
    }),
    recover: defineAction({
      handler: ({ reportError }) => {
        reportError(new Error("One item failed"))
        return "The rest went through"
      }
    }),
    purge: defineAction({ serverOnly: true, handler: () => "purged" })
  }
})

/** For features that answer an event with one of their own. */
const relays = setupFeature({ events: { relayed: defineEvent<{ from: string }>() } })

function setup<const Extra extends readonly BetterAppsFeature[] = readonly []>(extra: { features?: Extra } = {}) {
  const memory: MemoryDatabase = memoryDatabase()
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void | Promise<void>>()
  const features = [notes, ...(extra.features ?? [])] as unknown as readonly [typeof notes, ...Extra]
  const app = createBetterApps({ database: memory.database, identity, features, onError })
  return { app, memory, onError }
}

function post(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://app.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://app.test${path}`, { headers })

/** Waits until a check passes, however slow the computer is, short of the test's own timeout. */
const until = (check: () => void) => vi.waitFor(check, { interval: 5, timeout: 20_000 })

afterEach(() => {
  vi.useRealTimers()
})

describe("app.api", () => {
  it("checks the input with the action's schema and returns the handler's output", async () => {
    const { app, memory } = setup()
    const note = await app.api.notes.add({ text: "  Hello  " }, { actor: ada })
    expect(note).toMatchObject({ text: "Hello", authorId: "ada" })
    expect(memory.tables.get("notes.note")).toHaveLength(1)
  })

  it("rejects input the schema doesn't accept", async () => {
    const { app } = setup()
    const error = await app.api.notes.add({ text: " " }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BetterAppsError)
    expect(error).toMatchObject({
      code: "INVALID_INPUT",
      status: 400,
      issues: [{ message: "Text is required.", path: ["text"] }]
    })
  })

  it("reads the actor from a request and passes server-only options through", async () => {
    const { app } = setup()
    const createdAt = new Date("2026-01-02T03:04:05.000Z")
    const author = { type: "external", name: "Email reply" } as const
    expect(
      await app.api.notes.whoAmI(undefined, {
        request: post("/", undefined, { "x-user": "ada" }),
        author,
        createdAt,
        silent: true
      })
    ).toEqual({
      actor: ada,
      author,
      now: createdAt.toISOString(),
      silent: true,
      source: "api",
      hasRequest: true,
      trusted: false
    })
  })

  it("acts as the given actor, or as nobody without one", async () => {
    const { app } = setup()
    expect(await app.api.notes.whoAmI(undefined, { actor: ada })).toMatchObject({
      actor: ada,
      author: { type: "user", userId: "ada" }
    })
    expect(await app.api.notes.whoAmI()).toMatchObject({ actor: null, author: null, silent: false, hasRequest: false })
  })

  it.each<[string, ApiCallOptions | undefined]>([
    ["no options", undefined],
    ["only an author, such as an import's", { author: { type: "system", name: "Importer" }, silent: true }],
    ["an undefined actor and request", { actor: undefined, request: undefined }]
  ])("trusts a call with %s", async (_, options) => {
    const { app } = setup()
    expect(await app.api.notes.whoAmI(undefined, options)).toMatchObject({ actor: null, trusted: true })
  })

  it.each<[string, ApiCallOptions]>([
    ["a signed-out visitor", { actor: null }],
    ["a signed-out visitor, whoever its author is", { actor: null, author: { type: "system", name: "Importer" } }],
    ["a request nobody is signed in to", { request: post("/") }],
    ["a signed-out visitor's request", { actor: null, request: post("/") }]
  ])("doesn't trust a call for %s", async (_, options) => {
    const { app } = setup()
    expect(await app.api.notes.whoAmI(undefined, options)).toMatchObject({ actor: null, trusted: false })
  })

  it("doesn't trust a call for an actor", async () => {
    const { app } = setup()
    expect(await app.api.notes.whoAmI(undefined, { actor: ada })).toMatchObject({ actor: ada, trusted: false })
  })

  it("calls server-only actions", async () => {
    const { app } = setup()
    expect(await app.api.notes.purge()).toBe("purged")
  })

  it("types each action's input and output", () => {
    const { app } = setup()
    expectTypeOf(app.api.notes.add).parameter(0).toEqualTypeOf<{ text: string }>()
    expectTypeOf(app.api.notes.add).returns.resolves.toEqualTypeOf<Row>()
    expectTypeOf(app.api.notes.purge).returns.resolves.toEqualTypeOf<string>()
    expectTypeOf<(typeof app.$Infer)["Events"]>().toEqualTypeOf<
      BetterAppsEvent<{ noteId: string; text: string }> & { feature: "notes"; type: "note.added" }
    >()
  })
})

describe("app.handler", () => {
  it("runs an action for a POST with JSON input", async () => {
    const { app } = setup()
    const response = await app.handler(post("/api/apps/notes", { text: "Hi" }, { "x-user": "ada" }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ text: "Hi", authorId: "ada" })
  })

  it("attributes a call to the signed-in user", async () => {
    const { app } = setup()
    const response = await app.handler(get("/api/apps/notes/caller", { "x-user": "ada" }))
    expect(await response.json()).toMatchObject({
      actor: ada,
      author: { type: "user", userId: "ada" },
      source: "http",
      silent: false
    })
  })

  it("never trusts a request, signed in or not", async () => {
    const { app } = setup()
    const signedOut = await app.handler(get("/api/apps/notes/caller"))
    expect(await signedOut.json()).toMatchObject({ actor: null, trusted: false })
    const signedIn = await app.handler(get("/api/apps/notes/caller", { "x-user": "ada" }))
    expect(await signedIn.json()).toMatchObject({ actor: ada, trusted: false })
  })

  it("answers on a custom base path", async () => {
    const memory = memoryDatabase()
    const app = createBetterApps({ database: memory.database, identity, features: [notes], basePath: "/apps/" })
    expect((await app.handler(get("/api/apps/notes/caller"))).status).toBe(404)
    expect((await app.handler(get("/apps/notes/caller"))).status).toBe(200)
  })

  it.each([
    ["/api/apps/notes/missing"],
    ["/api/apps/missing"],
    ["/api/apps/notes/failures/extra"],
    ["/api/apps"],
    ["/other/notes"],
    ["/api/apps/notes/purge"],
    ["/api/apps/notes/add"]
  ])("returns 404 for %s", async (path) => {
    const { app } = setup()
    const response = await app.handler(post(path, { text: "Hi" }))
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: { code: "NOT_FOUND", message: "There is no such action." } })
  })

  it("only accepts an address's own method", async () => {
    const { app } = setup()
    const response = await app.handler(get("/api/apps/notes"))
    expect(response.status).toBe(405)
    expect(response.headers.get("allow")).toBe("POST")
  })

  it("only accepts JSON, so cross-site forms can't call actions", async () => {
    const { app } = setup()
    const form = new Request("https://app.test/api/apps/notes", {
      method: "POST",
      body: new URLSearchParams({ text: "Hi" })
    })
    const response = await app.handler(form)
    expect(response.status).toBe(415)
    expect(await response.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } })
  })

  it("rejects bodies over the size limit", async () => {
    const memory = memoryDatabase()
    const app = createBetterApps({ database: memory.database, identity, features: [notes], maxBodySize: 16 })
    expect((await app.handler(post("/api/apps/notes", { text: "x".repeat(32) }))).status).toBe(413)
    const streamed = new Request("https://app.test/api/apps/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ text: "x".repeat(32) })))
          controller.close()
        }
      }),
      duplex: "half"
    } as RequestInit)
    expect((await app.handler(streamed)).status).toBe(413)
  })

  it("rejects a body that isn't JSON", async () => {
    const { app } = setup()
    const request = new Request("https://app.test/api/apps/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{"
    })
    const response = await app.handler(request)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } })
  })

  it("returns schema issues", async () => {
    const { app } = setup()
    const response = await app.handler(post("/api/apps/notes", {}))
    expect(await response.json()).toEqual({
      error: {
        code: "INVALID_INPUT",
        message: "The input isn't valid.",
        issues: [{ message: "Text is required.", path: ["text"] }]
      }
    })
  })

  it.each([
    ["UNAUTHENTICATED", undefined, 401],
    ["FORBIDDEN", undefined, 403],
    ["NOT_FOUND", undefined, 404],
    ["CONFLICT", undefined, 409],
    ["LIMIT_EXCEEDED", undefined, 400],
    ["RATE_LIMITED", undefined, 429],
    ["REJECTED_BY_HOOK", undefined, 400],
    ["PAYMENT_REQUIRED", 402, 402]
  ])("returns %s with status %s as %i", async (code, status, expected) => {
    const { app } = setup()
    const response = await app.handler(post("/api/apps/notes/failures", { code, status }))
    expect(response.status).toBe(expected)
    expect(await response.json()).toEqual({ error: { code, message: `Failed with ${code}.` } })
  })

  it("hides unexpected errors and reports them", async () => {
    const { app, onError } = setup()
    const response = await app.handler(post("/api/apps/notes/crashes"))
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).not.toContain("secret detail")
    expect(JSON.parse(text)).toEqual({ error: { code: "INTERNAL_ERROR", message: "Something went wrong." } })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "secret detail" }), {
      feature: "notes",
      action: "crash"
    })
  })

  it("reports an error an action recovered from, over HTTP and from server code, with their waitUntil", async () => {
    const { app, onError } = setup()
    onError.mockImplementation(async () => undefined)
    const pending: Promise<unknown>[] = []
    const waitUntil = (promise: Promise<unknown>) => void pending.push(promise)
    const response = await app.handler(post("/api/apps/notes/recoveries"), { waitUntil })
    expect(await response.json()).toBe("The rest went through")
    expect(await app.api.notes.recover(undefined, { waitUntil })).toBe("The rest went through")
    const reported = [expect.objectContaining({ message: "One item failed" }), { feature: "notes", action: "recover" }]
    expect(onError.mock.calls).toEqual([reported, reported])
    expect(pending).toHaveLength(2)
  })

  it("hands an async report to waitUntil, so it isn't cut off after the response", async () => {
    const { app, onError } = setup()
    let finish = () => undefined as void
    onError.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const pending: Promise<unknown>[] = []
    const response = await app.handler(post("/api/apps/notes/crashes"), {
      waitUntil: (promise) => void pending.push(promise)
    })
    expect(response.status).toBe(500)
    expect(pending).toHaveLength(1)
    finish()
    await expect(pending[0]).resolves.toBeUndefined()
    const refused = await app.handler(post("/api/apps/notes/crashes"), {
      waitUntil: () => {
        throw new Error("Context ended")
      }
    })
    expect(refused.status).toBe(500)
  })

  it("logs unexpected errors with console.error by default", async () => {
    const memory = memoryDatabase()
    const app = createBetterApps({ database: memory.database, identity, features: [notes] })
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await app.handler(post("/api/apps/notes/crashes"))
    expect(log).toHaveBeenCalledWith("Better Apps (notes crash):", expect.any(Error))
    log.mockRestore()
  })

  it("reports a failed query of the app's own code without the values it had", async () => {
    const failed = Object.assign(new Error("Failed query: insert into note values (?)\nparams: A secret"), {
      query: "insert into note values (?)",
      params: ["A secret"]
    })
    const saves = defineFeature({ id: "saves", on: { notes: { "note.added": () => Promise.reject(failed) } } })
    const { app, onError } = setup({ features: [saves] })
    await app.api.notes.add({ text: "Hi" }, { actor: ada })
    expect(onError).toHaveBeenCalledWith(failed, expect.anything())
    expect(failed.message).toBe("Failed query: insert into note values (?)")
    expect(failed).not.toHaveProperty("params")
  })
})

describe("events", () => {
  function subscriber(handle: (event: BetterAppsEvent<{ noteId: string; text: string }>) => void | Promise<void>) {
    return defineFeature({ id: "audit", on: { notes: { "note.added": handle } } })
  }

  it("writes events in the same batch as the change and delivers them once it commits", async () => {
    const received: BetterAppsEvent[] = []
    const { app, memory } = setup({ features: [subscriber((event) => void received.push(event))] })
    const note = await app.api.notes.add({ text: "Hi" }, { actor: ada, silent: true })
    expect(memory.batches[0]?.map((operation) => operation.model)).toEqual(["notes.note", eventModel])
    expect(received).toEqual([
      {
        id: expect.any(String),
        feature: "notes",
        type: "note.added",
        data: { noteId: note.id, text: "Hi" },
        actor: ada,
        author: { type: "user", userId: "ada" },
        silent: true,
        createdAt: expect.any(Date)
      }
    ])
    expect(memory.tables.get(eventModel)).toEqual([])
  })

  it("types the data each handler receives by the event it's for", async () => {
    type NotesEventData = { "note.added": { noteId: string; text: string }; "note.removed": { noteId: string } }
    const received: string[] = []
    const audit = defineFeature({
      id: "audit",
      on: {
        notes: {
          "note.added": ({ data }) => {
            expectTypeOf(data).toEqualTypeOf<{ noteId: string; text: string }>()
            received.push(data.text)
          }
        } satisfies EventHandlers<NotesEventData>
      }
    })
    const { app } = setup({ features: [audit] })
    await app.api.notes.add({ text: "Hi" })
    expect(received).toEqual(["Hi"])
    // @ts-expect-error -- Notes have no such event.
    expectTypeOf<{ "note.renamed": () => void }>().toExtend<EventHandlers<NotesEventData>>()
  })

  it("doesn't write events nobody subscribes to", async () => {
    const { app, memory } = setup()
    await app.api.notes.add({ text: "Hi" })
    expect(memory.batches[0]?.map((operation) => operation.model)).toEqual(["notes.note"])
  })

  it("rejects events the feature doesn't declare", async () => {
    const loose = defineFeature({
      id: "loose",
      actions: {
        go: defineAction({
          serverOnly: true,
          // @ts-expect-error -- The feature has no events, which code without types only learns when it runs.
          handler: ({ emit }) => emit("undeclared", null)
        })
      }
    })
    const { app } = setup({ features: [loose] })
    await expect(app.api.loose.go()).rejects.toThrow('The "loose" feature doesn\'t declare a "undeclared" event.')
  })

  it("writes events emitted outside a batch after the handler returns", async () => {
    const received: string[] = []
    const own = setupFeature({ events: { pinged: defineEvent<null>() } })
    const direct = own.defineFeature({
      id: "direct",
      actions: { ping: own.defineAction({ serverOnly: true, handler: ({ emit }) => emit("pinged", null) }) }
    })
    const listener = defineFeature({
      id: "listener",
      on: { direct: { pinged: (event) => void received.push(event.type) } }
    })
    const { app } = setup({ features: [direct, listener] })
    await app.api.direct.ping()
    expect(received).toEqual(["pinged"])
  })

  it("drops events from an action that fails before writing them", async () => {
    const received: string[] = []
    const own = setupFeature({ events: { started: defineEvent<null>() } })
    const failing = own.defineFeature({
      id: "failing",
      actions: {
        go: own.defineAction({
          serverOnly: true,
          handler: ({ emit }) => {
            emit("started", null)
            throw new Error("No")
          }
        })
      }
    })
    const listener = defineFeature({
      id: "listener",
      on: { failing: { started: (event) => void received.push(event.type) } }
    })
    const { app, memory } = setup({ features: [failing, listener] })
    await expect(app.api.failing.go()).rejects.toThrow("No")
    expect(received).toEqual([])
    expect(memory.tables.get(eventModel) ?? []).toEqual([])
  })

  it("delivers events whose batch committed even when the action fails afterwards", async () => {
    const received: string[] = []
    const own = setupFeature({ events: { saved: defineEvent<null>() } })
    const partial = own.defineFeature({
      id: "partial",
      actions: {
        go: own.defineAction({
          serverOnly: true,
          handler: async ({ db, emit }) => {
            emit("saved", null)
            await db.batch([])
            throw new Error("Later step failed")
          }
        })
      }
    })
    const listener = defineFeature({
      id: "listener",
      on: { partial: { saved: (event) => void received.push(event.type) } }
    })
    const { app } = setup({ features: [partial, listener] })
    await expect(app.api.partial.go()).rejects.toThrow("Later step failed")
    expect(received).toEqual(["saved"])
  })

  it("saves events with a batch whose first write decides, or not at all", async () => {
    const received: string[] = []
    const own = setupFeature({ events: { closed: defineEvent<{ by: string }>() } })
    const closing = own.defineFeature({
      id: "closing",
      actions: {
        close: own.defineAction({
          serverOnly: true,
          handler: async ({ db, emit, now }) => {
            emit("closed", { by: "Alex" })
            const isClosed = await db.batchWith({
              queries: [],
              operations: [
                {
                  type: "updateMany",
                  model: "notes.note",
                  where: [{ field: "closedAt", value: null }],
                  update: { closedAt: now }
                },
                { type: "create", model: "history", data: { closedAt: now } }
              ]
            })
            return isClosed
          }
        })
      }
    })
    const listener = defineFeature({
      id: "listener",
      on: { closing: { closed: (event) => void received.push(event.type) } }
    })
    const { app, memory } = setup({ features: [closing, listener] })
    memory.tables.set("notes.note", [{ id: "n1", closedAt: null }])
    expect(await app.api.closing.close()).toBe(true)
    expect(await app.api.closing.close()).toBe(false)
    expect(memory.tables.get("history")).toHaveLength(1)
    expect(received).toEqual(["closed"])
  })

  it("rolls the events back with the batch they were written in", async () => {
    const { app, memory } = setup({ features: [subscriber(() => undefined)] })
    memory.failNextWrite()
    await expect(app.api.notes.add({ text: "Hi" })).rejects.toThrow("The write failed.")
    expect(memory.tables.get("notes.note") ?? []).toEqual([])
    expect(memory.tables.get(eventModel) ?? []).toEqual([])
  })

  it("hands delivery to waitUntil", async () => {
    const received: string[] = []
    const { app } = setup({ features: [subscriber((event) => void received.push(event.type))] })
    const pending: Promise<unknown>[] = []
    const context = { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) }
    const response = await app.handler(post("/api/apps/notes", { text: "Hi" }), context)
    expect(response.status).toBe(200)
    expect(pending).toHaveLength(1)
    await Promise.all(pending)
    expect(received).toEqual(["note.added"])
  })

  it("hands a failed subscriber's report to waitUntil, in requests and in delivery runs", async () => {
    const { app, onError } = setup({
      features: [
        subscriber(() => {
          throw new Error("Subscriber down")
        })
      ]
    })
    const finishes: (() => void)[] = []
    onError.mockImplementation(() => new Promise<void>((resolve) => void finishes.push(resolve)))
    const pending: Promise<unknown>[] = []
    const context = { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) }
    const response = await app.handler(post("/api/apps/notes", { text: "Hi" }), context)
    expect(response.status).toBe(200)
    await pending[0]
    // The delivery, then the subscriber's report.
    expect(pending).toHaveLength(2)

    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 60_000)
    const scheduled: Promise<unknown>[] = []
    expect(await app.deliverEvents({ waitUntil: (promise) => void scheduled.push(promise) })).toEqual({
      delivered: 0,
      failed: 1
    })
    expect(scheduled).toHaveLength(1)
    for (const finish of finishes) {
      finish()
    }
    await Promise.all([...pending, ...scheduled])
  })

  it("waits for delivery when waitUntil throws", async () => {
    const received: string[] = []
    const { app, onError } = setup({ features: [subscriber((event) => void received.push(event.type))] })
    const refused = new Error("The context has ended.")
    const context = {
      waitUntil: () => {
        throw refused
      }
    }
    const response = await app.handler(post("/api/apps/notes", { text: "Hi" }), context)
    expect(response.status).toBe(200)
    expect(received).toEqual(["note.added"])
    expect(onError).toHaveBeenCalledWith(refused, { feature: "notes" })
  })

  it.each([
    [
      "throws",
      () => {
        throw new Error("Reporter down")
      }
    ],
    ["rejects", () => Promise.reject(new Error("Reporter down"))]
  ])("keeps delivering and returns the result when onError %s", async (_, reporter) => {
    const received: string[] = []
    const { app, memory, onError } = setup({
      features: [
        subscriber((event) => {
          if (event.data.text === "Fail") {
            throw new Error("Subscriber down")
          }
          received.push(event.data.text)
        })
      ]
    })
    onError.mockImplementation(reporter)
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const context = {
      waitUntil: () => {
        throw new Error("The context has ended.")
      }
    }
    const response = await app.handler(post("/api/apps/notes", { text: "Fail" }), context)
    expect(response.status).toBe(200)
    expect(memory.tables.get(eventModel)).toEqual([
      expect.objectContaining({ attempts: 1, lastError: "Subscriber down" })
    ])
    await app.api.notes.add({ text: "Hi" })
    expect(received).toEqual(["Hi"])
    await until(() =>
      expect(logged).toHaveBeenCalledWith(
        "Better Apps: onError failed while reporting an error.",
        expect.objectContaining({ message: "Reporter down" })
      )
    )
    logged.mockRestore()
  })

  it("keeps a failed event, retries it after a backoff, and reports the failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    let fail = true
    const { app, memory, onError } = setup({
      features: [
        subscriber(() => {
          if (fail) {
            throw new Error("Subscriber down")
          }
        })
      ]
    })
    await app.api.notes.add({ text: "Hi" })
    const [stored] = memory.tables.get(eventModel) ?? []
    expect(stored).toMatchObject({
      attempts: 1,
      lastError: "Subscriber down",
      availableAt: new Date("2026-01-01T00:00:30.000Z")
    })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "Subscriber down" }), {
      feature: "notes",
      event: expect.objectContaining({ type: "note.added" })
    })

    fail = false
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 0 })
    vi.setSystemTime(new Date("2026-01-01T00:00:31.000Z"))
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(memory.tables.get(eventModel)).toEqual([])
  })

  it("counts one failure per event and drops each handler from the retry once it succeeds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
    const down = new Set(["search", "email"])
    const handledBy: string[] = []
    const on = (id: string) => ({
      id,
      on: {
        notes: {
          "note.added": () => {
            handledBy.push(id)
            if (down.has(id)) {
              throw new Error(`${id} is down`)
            }
          }
        }
      }
    })
    const { app, memory, onError } = setup({
      features: [
        defineFeature(on("search")),
        relays.defineFeature({
          id: "relay",
          on: { notes: { "note.added": (_event, { emit }) => emit("relayed", { from: "n1" }, { later: true }) } }
        }),
        defineFeature(on("email")),
        defineFeature({ ...on("audit"), on: { ...on("audit").on, relay: { relayed: () => undefined } } })
      ]
    })
    await app.api.notes.add({ text: "Hi" })
    expect(handledBy).toEqual(["search", "email", "audit"])
    const where = { feature: "notes", event: expect.objectContaining({ type: "note.added" }) }
    expect(onError.mock.calls).toEqual([
      [expect.objectContaining({ message: "search is down" }), where],
      [expect.objectContaining({ message: "email is down" }), where]
    ])
    expect(memory.tables.get(eventModel)).toEqual([
      expect.objectContaining({
        type: "note.added",
        attempts: 1,
        retryFor: ["search:on", "email:on"],
        lastError: "search is down\nemail is down",
        availableAt: new Date("2026-01-01T00:00:30.000Z")
      }),
      expect.objectContaining({ type: "relayed", attempts: 0 })
    ])
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })

    down.delete("search")
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"))
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 1 })
    expect(memory.tables.get(eventModel)).toMatchObject([{ retryFor: ["email:on"], lastError: "email is down" }])
    down.clear()
    vi.setSystemTime(new Date("2026-01-01T00:01:30.000Z"))
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(handledBy.slice(3)).toEqual(["search", "email", "email"])
    expect(memory.tables.get(eventModel)).toEqual([])
  })

  it("backs off longer after each failure, up to an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let now = new Date("2026-01-01T00:00:00.000Z").getTime()
    vi.setSystemTime(now)
    const { app, memory } = setup({
      features: [
        subscriber(() => {
          throw new Error("Down")
        })
      ]
    })
    await app.api.notes.add({ text: "Hi" })
    const delays: number[] = []
    for (let attempt = 0; attempt < 9; attempt += 1) {
      const [stored] = memory.tables.get(eventModel) ?? []
      const availableAt = ((stored as Row).availableAt as Date).getTime()
      delays.push((availableAt - now) / 1000)
      now = availableAt
      vi.setSystemTime(now)
      await app.deliverEvents()
    }
    expect(delays).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600, 3600])
  })

  it("delivers the events subscribers emit in the same run", async () => {
    const received: string[] = []
    const relay = relays.defineFeature({
      id: "relay",
      on: { notes: { "note.added": (event, { emit }) => emit("relayed", { from: event.id }) } }
    })
    const sink = defineFeature({ id: "sink", on: { relay: { relayed: (event) => void received.push(event.type) } } })
    const { app } = setup({ features: [relay, sink] })
    await app.api.notes.add({ text: "Hi" })
    expect(received).toEqual(["relayed"])
  })

  it("lets other work in during a long run, also when nothing it does ever waits", async () => {
    const last = 100
    let step = 0
    const own = setupFeature({ events: { step: defineEvent<null>() } })
    const chain = own.defineFeature({
      id: "chain",
      actions: { start: own.defineAction({ serverOnly: true, handler: ({ emit }) => emit("step", null) }) },
      on: {
        chain: {
          step: (_, { emit }) => {
            const started = performance.now()
            while (performance.now() - started < 1) {
              // Busy, the way a database in the same process is.
            }
            step += 1
            return step < last ? emit("step", null) : undefined
          }
        }
      }
    })
    const { app } = setup({ features: [chain] })
    const run = app.api.chain.start()
    const stepOfOtherWork = await new Promise<number>((resolve) => setTimeout(() => resolve(step), 0))
    await run
    expect(step).toBe(last)
    expect(stepOfOtherWork).toBeLessThan(last)
  })

  it.each([
    ["the call's actor and author", undefined, ada, { type: "user", userId: "ada" }],
    [
      "the call's actor and the author it names",
      { author: { type: "external", name: "Sam" } as const },
      ada,
      { type: "external", name: "Sam" }
    ],
    ["nobody, not even the call's actor, with a null author", { author: null }, null, null]
  ])("gives an event %s", async (_, options, actor, author) => {
    const received: BetterAppsEvent[] = []
    const own = setupFeature({ events: { voted: defineEvent<null>() } })
    const polls = own.defineFeature({
      id: "polls",
      actions: { vote: own.defineAction({ serverOnly: true, handler: ({ emit }) => emit("voted", null, options) }) }
    })
    const sink = defineFeature({ id: "sink", on: { polls: { voted: (event) => void received.push(event) } } })
    const { app } = setup({ features: [polls, sink] })
    await app.api.polls.vote(undefined, { actor: ada })
    expect(received).toMatchObject([{ actor, author }])
  })

  it("leaves events emitted for later to the next delivery run", async () => {
    const received: string[] = []
    const relay = relays.defineFeature({
      id: "relay",
      on: { notes: { "note.added": (event, { emit }) => emit("relayed", { from: event.id }, { later: true }) } }
    })
    const sink = defineFeature({ id: "sink", on: { relay: { relayed: (event) => void received.push(event.type) } } })
    const { app } = setup({ features: [relay, sink] })
    await app.api.notes.add({ text: "Hi" })
    expect(received).toEqual([])
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(received).toEqual(["relayed"])
  })

  it("keeps a successful handler's scheduled event and its original due time through a sibling's retry", async () => {
    const received: string[] = []
    let failures = 1
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
    const relay = relays.defineFeature({
      id: "relay",
      on: {
        notes: { "note.added": (event, { emit }) => emit("relayed", { from: event.id }, { availableAt: tomorrow }) }
      }
    })
    const flaky = defineFeature({
      id: "flaky",
      on: {
        notes: {
          "note.added": () => {
            if (failures-- > 0) {
              throw new Error("Not yet")
            }
          }
        }
      }
    })
    const sink = defineFeature({ id: "sink", on: { relay: { relayed: (event) => void received.push(event.type) } } })
    const { app, memory } = setup({ features: [relay, flaky, sink] })
    const relayed = () => (memory.tables.get(eventModel) ?? []).filter((row) => row.type === "relayed")
    await app.api.notes.add({ text: "Hi" })
    expect(relayed().map((row) => row.availableAt)).toEqual([tomorrow])
    const scheduledId = relayed()[0]?.id
    for (const row of memory.tables.get(eventModel) ?? []) {
      if (row.type === "note.added") {
        row.availableAt = new Date(0)
      }
    }
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(relayed()).toMatchObject([{ id: scheduledId, availableAt: tomorrow }])
    // Runs before it's due leave it alone.
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 0 })
    expect(received).toEqual([])
    vi.useFakeTimers({ now: tomorrow, toFake: ["Date"] })
    try {
      expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    } finally {
      vi.useRealTimers()
    }
    expect(received).toEqual(["relayed"])
  })

  it("never delivers an event with a due time in the run that emits it, even one already due", async () => {
    const received: string[] = []
    const own = setupFeature({ events: { noted: defineEvent<null>() } })
    const early = own.defineFeature({
      id: "early",
      actions: {
        note: own.defineAction({
          serverOnly: true,
          handler: ({ emit }) => emit("noted", null, { availableAt: new Date(0) })
        }),
        broken: own.defineAction({
          serverOnly: true,
          handler: ({ emit }) => emit("noted", null, { availableAt: new Date(Number.NaN) })
        })
      }
    })
    const sink = defineFeature({ id: "sink", on: { early: { noted: (event) => void received.push(event.type) } } })
    const { app } = setup({ features: [early, sink] })
    await app.api.early.note()
    expect(received).toEqual([])
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(received).toEqual(["noted"])
    await expect(app.api.early.broken()).rejects.toThrow("must be a valid Date")
  })

  it("discards a failed handler's deferred work until that handler succeeds", async () => {
    let failures = 1
    const relay = relays.defineFeature({
      id: "relay",
      on: {
        notes: {
          "note.added": (event, { emit }) => {
            emit("relayed", { from: event.id }, { later: true })
            if (failures-- > 0) {
              throw new Error("Not yet")
            }
          }
        }
      }
    })
    const sink = defineFeature({ id: "sink", on: { relay: { relayed: () => undefined } } })
    const { app, memory } = setup({ features: [relay, sink] })
    const relayed = () => (memory.tables.get(eventModel) ?? []).filter((row) => row.type === "relayed")
    await app.api.notes.add({ text: "Hi" })
    // The delivery failed, so the relayed event isn't written yet.
    expect(relayed()).toHaveLength(0)
    for (const row of memory.tables.get(eventModel) ?? []) {
      row.availableAt = new Date(0)
    }
    await app.deliverEvents()
    expect(relayed()).toHaveLength(1)
  })

  describe("a delivery that outlives its lease while another run delivers the same event", () => {
    /**
     * A relay whose first delivery fails, so the note's event stays in the outbox, and whose second waits for `release`.
     * Each delivery that finishes leaves a `relayed` event for later.
     */
    const racing = () => {
      let calls = 0
      const gate: { open?: () => void } = {}
      const released = new Promise<void>((resolve) => {
        gate.open = resolve
      })
      const release = () => gate.open?.()
      const received: string[] = []
      const relay = relays.defineFeature({
        id: "relay",
        on: {
          notes: {
            "note.added": async (event, { emit }) => {
              calls += 1
              if (calls === 1) {
                throw new Error("Not yet")
              }
              if (calls === 2) {
                await released
              }
              emit("relayed", { from: event.id }, { later: true })
            }
          }
        }
      })
      const sink = defineFeature({ id: "sink", on: { relay: { relayed: (event) => void received.push(event.type) } } })
      const { app, memory, onError } = setup({ features: [relay, sink] })
      const events = (type: string) => (memory.tables.get(eventModel) ?? []).filter((row) => row.type === type)
      /** Lets the next run claim the note's event, as when a backoff or a lease has run out. */
      const expire = () => {
        for (const row of events("note.added")) {
          row.availableAt = new Date(0)
        }
      }
      return { app, onError, events, expire, release, received }
    }

    it("writes its continuation once, when the other run's is still waiting", async () => {
      const { app, onError, events, expire, release, received } = racing()
      await app.api.notes.add({ text: "Hi" })
      onError.mockClear()
      expire()
      const slow = app.deliverEvents()
      await until(() => expect(events("note.added")[0]?.attempts).toBe(2))
      expire()
      expect(await app.deliverEvents({ limit: 1 })).toEqual({ delivered: 1, failed: 0 })
      release()
      expect(await slow).toEqual({ delivered: 0, failed: 0 })
      expect(events("relayed")).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()
      await app.deliverEvents()
      expect(received).toEqual(["relayed"])
    })

    it("doesn't recreate a follow-up the other run already delivered", async () => {
      const { app, onError, events, expire, release, received } = racing()
      await app.api.notes.add({ text: "Hi" })
      onError.mockClear()
      expire()
      const slow = app.deliverEvents()
      await until(() => expect(events("note.added")[0]?.attempts).toBe(2))
      expire()
      await app.deliverEvents({ limit: 1 })
      // The continuation is delivered and gone before the slow run finishes.
      await app.deliverEvents()
      expect(received).toEqual(["relayed"])
      release()
      expect(await slow).toEqual({ delivered: 0, failed: 0 })
      expect(events("relayed")).toHaveLength(0)
      expect(onError).not.toHaveBeenCalled()
      expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 0 })
      expect(received).toEqual(["relayed"])
    })
  })

  it("delivers nothing when no feature subscribes", async () => {
    const { app } = setup()
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 0 })
  })

  it("reports an outbox it can't reach and keeps going", async () => {
    const { app, memory, onError } = setup({ features: [subscriber(() => undefined)] })
    await app.api.notes.add({ text: "Hi" })
    memory.tables
      .get(eventModel)
      ?.push({ id: "stuck", feature: "notes", type: "note.added", availableAt: new Date(0), attempts: 0 })
    memory.failNextWrite(new Error("Outbox offline"))
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 1 })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "Outbox offline" }), {})
  })
})

describe("createBetterApps", () => {
  it.each([
    [defineFeature({ id: "has space" })],
    [defineFeature({ id: "notes2", actions: { "do/it": defineAction({ handler: () => null }) } })]
  ])("rejects names that don't fit in a URL", (feature) => {
    const memory = memoryDatabase()
    expect(() => createBetterApps({ database: memory.database, identity, features: [feature] })).toThrow(
      "must start with a letter and use only letters, digits, _ and -"
    )
  })

  it("exposes its database adapter and options", () => {
    const { app } = setup()
    expect(app.db.id).toBe("memory")
    expect(app.options.features[0]).toBe(notes)
  })
})
