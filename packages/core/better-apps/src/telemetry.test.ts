import { metrics, trace } from "@opentelemetry/api"
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { memoryDatabase, memoryWrite } from "../test/memory-database.js"
import { outline, startOpenTelemetry } from "../test/open-telemetry.js"
import {
  BetterAppsError,
  createBetterApps,
  defineEvent,
  defineRoute,
  openTelemetry,
  setupFeature,
  workersTracing,
  type Actor,
  type ErrorContext,
  type Identity,
  type StandardSchemaV1,
  type RecordedSpan,
  type Telemetry,
  type TelemetrySpan
} from "./index.js"

const sam: Actor = { userId: "user-sam", orgId: "org-harbor", roles: [] }

const identity: Identity = {
  getActor: async (request) => (request.headers.get("x-user") === "sam" ? sam : null),
  getActorsFor: async (userIds) => userIds.map((userId) => ({ ...sam, userId })),
  getUsers: async (userIds) => userIds.map((id) => ({ id, name: "Sam Rivers", email: "sam@harbor.example" }))
}

const anything = <Value>(): StandardSchemaV1<Value> => ({
  "~standard": { version: 1, vendor: "test", validate: (value) => ({ value: value as Value }) }
})

const own = setupFeature({
  events: { "note.added": defineEvent<{ id: string; text: string }>(), "note.checked": defineEvent<{ id: string }>() }
})

const notesHttp = {
  add: { method: "POST", path: "/" },
  open: { method: "GET", path: "/:id" }
} as const

/** Notes, with a rule for who sees them, a page of their own and work that comes back every minute. */
const notes = own.defineFeature({
  id: "teamNotes",
  schema: {
    note: { fields: { text: { type: "string" }, userId: { type: "string" } } },
    noteLink: { fields: { url: { type: "string" } } }
  },
  http: notesHttp,
  actions: {
    add: own.defineAction({
      input: anything<{ text: string }>(),
      handler: async ({ input, db, actor, emit, identity: people }) => {
        const id = crypto.randomUUID()
        emit("note.added", { id, text: input.text })
        await db.batch([
          { type: "create", model: "teamNotes.note", data: { id, text: input.text, userId: actor?.userId } }
        ])
        await people.getUsers?.([sam.userId, "user-kim"])
        return { id }
      }
    }),
    open: own.defineAction({
      input: anything<{ id: string }>(),
      handler: async ({ input, db }) => {
        const note = await db.findOne({ model: "teamNotes.note", where: [{ field: "id", value: input.id }] })
        if (!note) {
          throw new BetterAppsError("NOT_FOUND", `There's no note ${input.id}.`)
        }
        return note
      }
    }),
    break: own.defineAction({
      serverOnly: true,
      input: anything<{ error: unknown }>(),
      handler: ({ input }) => {
        throw input.error
      }
    })
  },
  routes: {
    share: defineRoute({
      path: "/n/:code",
      method: "GET",
      handler: async ({ params, db }) => {
        if (params.code === "gone") {
          throw new BetterAppsError("NOT_FOUND", `There's no link ${params.code}.`)
        }
        if (params.code === "broken") {
          throw new RangeError(`Can't open ${params.code}.`)
        }
        return Response.json(await db.findMany({ model: "teamNotes.noteLink" }))
      }
    })
  },
  scheduled: async ({ db }) => {
    await db.count({ model: "teamNotes.note" })
  }
})

let received: ReturnType<typeof startOpenTelemetry>

beforeEach(() => void (received = startOpenTelemetry()))
afterEach(async () => {
  vi.useRealTimers()
  await received.stop()
})

type On = NonNullable<Parameters<typeof createBetterApps<[typeof notes]>>[0]["on"]>

function setup({
  on,
  telemetry = openTelemetry({ trace, metrics })
}: { on?: On; telemetry?: Telemetry | undefined } = {}) {
  const memory = memoryDatabase()
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
  const app = createBetterApps({ database: memory.database, identity, features: [notes], onError, on, telemetry })
  const send = async (method: string, path: string, body?: unknown) =>
    app.handler(
      new Request(`https://harbor.test${path}`, {
        method,
        headers: { "x-user": "sam", ...(body !== undefined && { "content-type": "application/json" }) },
        ...(body !== undefined && { body: JSON.stringify(body) })
      })
    )
  return { app, memory, onError, send }
}

describe("what's recorded of a call", () => {
  it("is who asked, each query and each event it caused, one inside the other", async () => {
    const { send } = setup({ on: { teamNotes: { "note.added": () => undefined } } })
    expect((await send("POST", "/api/apps/team-notes", { text: "Buy paint" })).status).toBe(200)

    expect(outline(received.spans())).toEqual([
      "teamNotes.add",
      "  identity.getActor",
      "  batch",
      "  identity.getUsers",
      "  incrementOne btap_event",
      "  app handles note.added",
      "  batch btap_event"
    ])
    const [call] = received.spans()
    expect(call).toMatchObject({
      attributes: { "better_apps.feature": "teamNotes", "better_apps.call": "add", "better_apps.source": "http" },
      status: "unset"
    })
    expect(call?.inside.map(({ attributes }) => attributes)).toEqual([
      {},
      { "db.operation.name": "batch", "db.operation.batch.size": 2 },
      { "better_apps.user_count": 2 },
      { "db.operation.name": "incrementOne", "db.collection.name": "btap_event" },
      { "better_apps.feature": "app", "better_apps.event": "note.added", "better_apps.attempt": 1 },
      { "db.operation.name": "batch", "db.collection.name": "btap_event", "db.operation.batch.size": 1 }
    ])
  })

  it("says when the app's own server made it", async () => {
    const { app } = setup()
    await app.api.teamNotes.add({ text: "Buy paint" })
    expect(received.spans()).toMatchObject([
      {
        name: "teamNotes.add",
        attributes: { "better_apps.source": "api" },
        inside: [{ name: "batch btap_team_notes_note" }, {}]
      }
    ])
  })

  it("is inside what the app records itself", async () => {
    const { app } = setup()
    await trace.getTracer("app").startActiveSpan("GET /notes", async (span) => {
      await app.api.teamNotes.add({ text: "Buy paint" })
      span.end()
    })
    expect(outline(received.spans()).slice(0, 2)).toEqual(["GET /notes", "  teamNotes.add"])
  })

  it("has the code of a refusal, which doesn't count as something broken", async () => {
    const { send } = setup()
    expect((await send("GET", "/api/apps/team-notes/n-1")).status).toBe(404)
    expect(received.spans()).toMatchObject([
      {
        name: "teamNotes.open",
        attributes: { "error.type": "NOT_FOUND" },
        status: "unset",
        inside: [{}, { name: "findOne btap_team_notes_note", attributes: { "db.response.returned_rows": 0 } }]
      }
    ])
  })

  it.each([
    ["its class", new RangeError("Sam's note"), "RangeError"],
    ["its own code", Object.assign(new Error("Sam's note"), { code: "ECONNREFUSED" }), "ECONNREFUSED"],
    ["a code of ours that means the server failed", new BetterAppsError("BUSY", "Sam's note", { status: 503 }), "BUSY"],
    ["`Error` when somebody's text is in its name", Object.assign(new Error("x"), { name: "Sam's note" }), "Error"],
    ["its type when it's no error at all", "Sam's note", "string"]
  ])("has %s when something broke", async (_, error, type) => {
    const { app } = setup()
    await expect(app.api.teamNotes.break({ error })).rejects.toBe(error)
    expect(received.spans()).toMatchObject([{ attributes: { "error.type": type }, status: "error" }])
  })

  it("starts with reading the request, so one that can't be read is there too", async () => {
    const { app } = setup()
    const request = new Request("https://harbor.test/api/apps/team-notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{"
    })
    expect((await app.handler(request)).status).toBe(400)
    expect(received.spans()).toMatchObject([
      { name: "teamNotes.add", attributes: { "error.type": "INVALID_INPUT" }, status: "unset", inside: [] }
    ])
  })
})

describe("what's recorded of a route", () => {
  it("is its name and its queries, without the address", async () => {
    const { send } = setup()
    await send("GET", "/n/spring")
    expect(received.spans()).toEqual([
      {
        name: "teamNotes.share",
        attributes: { "better_apps.feature": "teamNotes", "better_apps.route": "share" },
        status: "unset",
        inside: [
          {
            name: "findMany btap_team_notes_note_link",
            attributes: {
              "db.operation.name": "findMany",
              "db.collection.name": "btap_team_notes_note_link",
              "db.response.returned_rows": 0
            },
            status: "unset",
            inside: []
          }
        ]
      }
    ])
  })

  it("says whether it refused somebody or broke", async () => {
    const { send, onError } = setup()
    expect((await send("GET", "/n/gone")).status).toBe(404)
    expect(onError).not.toHaveBeenCalled()
    expect((await send("GET", "/n/broken")).status).toBe(500)
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(RangeError), { feature: "teamNotes", route: "share" })
    expect(received.spans()).toMatchObject([
      { attributes: { "error.type": "NOT_FOUND" }, status: "unset" },
      { attributes: { "error.type": "RangeError" }, status: "error" }
    ])
  })
})

describe("what's recorded of the scheduled job", () => {
  it("is each try of an event, and each feature's own work", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    let isDown = true
    const { app } = setup({
      on: {
        teamNotes: {
          "note.added": () => {
            if (isDown) {
              throw new TypeError("The mail server is down.")
            }
          }
        }
      }
    })
    await app.api.teamNotes.add({ text: "Buy paint" })
    isDown = false
    vi.setSystemTime(Date.now() + 60_000)
    await app.deliverEvents()

    const [call, ...job] = received.spans()
    expect(call?.inside.find(({ name }) => name === "app handles note.added")).toMatchObject({
      attributes: { "better_apps.attempt": 1, "error.type": "TypeError" },
      status: "error"
    })
    expect(outline(job)).toEqual([
      "findMany btap_event",
      "incrementOne btap_event",
      "app handles note.added",
      "batch btap_event",
      "teamNotes scheduled",
      "  count btap_team_notes_note"
    ])
    expect(job[2]).toMatchObject({ attributes: { "better_apps.attempt": 2 }, status: "unset" })
    expect(job[4]?.attributes).toEqual({ "better_apps.feature": "teamNotes" })
  })

  it("says when a feature's work failed", async () => {
    const { app, memory } = setup()
    const count = vi.spyOn(memory.database({ schema: {} }), "count")
    count.mockRejectedValueOnce(new TypeError("No connection to db.harbor.example."))
    await app.deliverEvents()
    expect(received.spans().at(-1)).toMatchObject({
      name: "teamNotes scheduled",
      attributes: { "error.type": "TypeError" },
      status: "error",
      inside: [{ attributes: { "error.type": "TypeError" }, status: "error" }]
    })
  })
})

describe("how long things take", () => {
  it("is counted for calls and events, by what they were and how they went", async () => {
    const { app } = setup({
      on: {
        teamNotes: {
          "note.added": ({ data }) => {
            if (data.text === "bad") {
              throw new TypeError("No.")
            }
          }
        }
      }
    })
    for (const text of ["one", "two", "bad"]) {
      await app.api.teamNotes.add({ text })
    }
    await app.api.teamNotes.open({ id: "n-1" }).catch(() => undefined)

    const call = { "better_apps.feature": "teamNotes", "better_apps.source": "api" }
    const event = { "better_apps.feature": "app", "better_apps.event": "note.added" }
    const series = await received.metrics()
    expect(series.map(({ name, attributes, histogram }) => [name, attributes, histogram.count])).toEqual([
      ["better_apps.event.duration", event, 2],
      ["better_apps.event.duration", { ...event, "error.type": "TypeError" }, 1],
      ["better_apps.call.duration", { ...call, "better_apps.call": "add" }, 3],
      ["better_apps.call.duration", { ...call, "better_apps.call": "open", "error.type": "NOT_FOUND" }, 1]
    ])
  })

  it("is in seconds, in steps that tell quick calls apart", async () => {
    const { app } = setup({
      on: { teamNotes: { "note.added": async () => new Promise((done) => setTimeout(done, 30)) } }
    })
    await app.api.teamNotes.add({ text: "one" })
    for (const { unit, histogram } of await received.metrics()) {
      expect(unit).toBe("s")
      expect(histogram.sum).toBeGreaterThan(0.02)
      expect(histogram.sum).toBeLessThan(5)
      expect(histogram.buckets.boundaries.slice(0, 3)).toEqual([0.005, 0.01, 0.025])
    }
  })

  it("is counted from the first call after the SDK started, however early the app was made", async () => {
    await received.stop()
    const { app } = setup()
    received = startOpenTelemetry()
    await app.api.teamNotes.add({ text: "one" })
    expect(await received.metrics()).toHaveLength(1)
    expect(received.spans()).toHaveLength(1)
  })
})

describe("the database", () => {
  it("has each kind of call recorded, with its table", async () => {
    const { app } = setup()
    const { db } = app
    const model = "teamNotes.note"
    const where = [{ field: "id", value: "n-1" }]
    const other = "teamNotes.noteLink"
    await db.create({ model, data: { id: "n-1", size: 1 } })
    await db.createMany({ model, data: [{ id: "n-2" }, { id: "n-3" }] })
    await db.findOne({ model, where })
    await db.findMany({ model })
    await db.count({ model })
    await expect(db.countGroups({ model, groupBy: ["userId"] })).rejects.toThrow("doesn't count groups")
    await db.update({ model, where, update: { text: "Hi" } })
    await db.updateMany({ model, where, update: { text: "Hi" } })
    await db.incrementOne({ model, where, increment: { size: 1 } })
    await db.consumeOne({ model, where })
    await db.deleteMany({ model, where })
    await db.batch([
      { type: "create", model, data: {} },
      { type: "create", model: other, data: {} }
    ])
    await db.batchWith({ queries: [], operations: [{ type: "create", model, data: {} }] })
    await db.batchWith({ queries: [memoryWrite(() => 1)], operations: [{ type: "create", model, data: {} }] })
    await db.withTransaction({}).count({ model: other })

    const named = received.spans().map(({ name, attributes }) => {
      const { "db.operation.batch.size": size, "db.response.returned_rows": rows } = attributes
      return [name, size, rows]
    })
    const table = "btap_team_notes_note"
    expect(named).toEqual([
      [`create ${table}`, undefined, undefined],
      [`createMany ${table}`, 2, undefined],
      [`findOne ${table}`, undefined, 1],
      [`findMany ${table}`, undefined, 3],
      [`count ${table}`, undefined, undefined],
      [`countGroups ${table}`, undefined, undefined],
      [`update ${table}`, undefined, undefined],
      [`updateMany ${table}`, undefined, undefined],
      [`incrementOne ${table}`, undefined, undefined],
      [`consumeOne ${table}`, undefined, undefined],
      [`deleteMany ${table}`, undefined, undefined],
      ["batch", 2, undefined],
      [`batchWith ${table}`, 1, undefined],
      ["batchWith", 2, undefined],
      ["count btap_team_notes_note_link", undefined, undefined]
    ])
    expect(db.id).toBe("memory")
  })
})

describe("the sign-in provider", () => {
  it("has each kind of question recorded, and still says which it can answer", async () => {
    const asked: string[] = []
    const people = async (question: (from: Identity) => Promise<unknown>, given: Identity) => {
      const feature = own.defineFeature({
        id: "people",
        actions: {
          ask: own.defineAction({ serverOnly: true, handler: async (context) => question(context.identity) })
        }
      })
      const app = createBetterApps({
        database: memoryDatabase().database,
        identity: given,
        features: [feature],
        telemetry: openTelemetry({ trace })
      })
      return app.api.people.ask()
    }
    const full: Identity = {
      ...identity,
      searchUsers: async () => [{ id: "user-kim", name: "Kim" }],
      listMembers: async () => ({ userIds: ["user-kim"], hasMore: false })
    }
    expect(
      await people(
        async (from) => [
          await from.getActorsFor(["user-kim"], "org-harbor"),
          await from.searchUsers?.("Kim", { orgId: null }),
          await from.listMembers?.({ orgId: null, role: "admin", limit: 5 })
        ],
        full
      )
    ).toEqual([
      [{ ...sam, userId: "user-kim" }],
      [{ id: "user-kim", name: "Kim" }],
      { userIds: ["user-kim"], hasMore: false }
    ])
    asked.push(...outline(received.spans()))
    expect(asked).toEqual(["people.ask", "  identity.getActorsFor", "  identity.searchUsers", "  identity.listMembers"])

    const { getActor, getActorsFor } = identity
    expect(
      await people(async (from) => [from.getUsers, from.searchUsers, from.listMembers], { getActor, getActorsFor })
    ).toEqual([undefined, undefined, undefined])
  })
})

describe("`measure`", () => {
  const send = async (span: TelemetrySpan, status: number) => {
    span.setAttributes({ "http.response.status_code": status })
    if (status >= 400) {
      span.fail(String(status))
    }
    return status
  }
  const mail = own.defineFeature({
    id: "mail",
    actions: {
      send: own.defineAction({
        serverOnly: true,
        input: anything<{ status: number }>(),
        handler: async ({ input, measure }) => measure("post", async (span) => send(span, input.status))
      })
    },
    routes: {
      status: defineRoute({
        path: "/mail",
        method: "GET",
        handler: async ({ measure }) => new Response(String(await measure("ping", async (span) => send(span, 200))))
      })
    },
    on: {
      teamNotes: {
        "note.added": async (_event, { measure }) => {
          await measure("notify", async (span) => send(span, 202))
        }
      }
    },
    scheduled: async ({ measure }) => {
      await measure("retry", async (span) => send(span, 200))
    }
  })
  const setupMail = (telemetry?: Telemetry) =>
    createBetterApps({ database: memoryDatabase().database, identity, features: [notes, mail], telemetry })

  it("records a feature's own work wherever it does some, under the feature's name", async () => {
    const app = setupMail(openTelemetry({ trace, metrics }))
    expect(await app.api.mail.send({ status: 200 })).toBe(200)
    await app.handler(new Request("https://harbor.test/mail"))
    await app.api.teamNotes.add({ text: "Buy paint" })
    await app.deliverEvents()
    expect(outline(received.spans()).filter((name) => name.includes("mail"))).toEqual([
      "mail.send",
      "  mail.post",
      "mail.status",
      "  mail.ping",
      "  mail handles note.added",
      "    mail.notify",
      "mail scheduled",
      "  mail.retry"
    ])
    expect(received.spans()[0]?.inside).toEqual([
      {
        name: "mail.post",
        attributes: { "better_apps.feature": "mail", "http.response.status_code": 200 },
        status: "unset",
        inside: []
      }
    ])
  })

  it("can say that work failed which gave an answer anyway", async () => {
    const app = setupMail(openTelemetry({ trace, metrics }))
    expect(await app.api.mail.send({ status: 503 })).toBe(503)
    expect(received.spans()).toMatchObject([
      { status: "unset", inside: [{ status: "error", attributes: { "error.type": "503" } }] }
    ])
  })

  it("only does the work without telemetry", async () => {
    expect(await setupMail().api.mail.send({ status: 503 })).toBe(503)
    expect(received.spans()).toEqual([])
  })
})

describe("what people write and who they are", () => {
  it("is in none of what's recorded, also when things fail", async () => {
    const { app, memory, send } = setup({
      on: {
        teamNotes: {
          "note.added": ({ data }) => {
            throw new Error(`Can't mail "${data.text}" to sam@harbor.example.`)
          }
        }
      }
    })
    const added = await send("POST", "/api/apps/team-notes", { text: "Kim's salary is 90,000" })
    const { id } = (await added.json()) as { id: string }
    await send("GET", `/api/apps/team-notes/${id}`)
    await send("GET", "/api/apps/team-notes/kims-secret")
    await send("GET", "/n/kims-secret?token=t0ken")
    await send("GET", "/n/broken?token=t0ken")
    memory.failNextWrite(new Error("Duplicate id for Kim's salary"))
    await app.api.teamNotes
      .add({ text: "Kim's salary" }, { actor: sam, author: { type: "external", name: "Kim Vale" } })
      .catch(() => undefined)
    await app.api.teamNotes.break({ error: new Error("Kim's salary") }).catch(() => undefined)
    await app.deliverEvents()

    const everything = await received.everything()
    expect(everything).toContain("btap_team_notes_note")
    for (const secret of [
      "Kim",
      "salary",
      "90,000",
      "Sam",
      "Rivers",
      "sam@",
      "harbor",
      "kims-secret",
      "t0ken",
      sam.userId,
      String(sam.orgId),
      "user-kim",
      id
    ]) {
      expect(everything).not.toContain(secret)
    }
  })
})

describe("an app's monitoring that fails", () => {
  const broken = (part: string): Telemetry => {
    const failAt = (name: string) => {
      if (name === part) {
        throw new Error(`${name} failed.`)
      }
    }
    return {
      startSpan: (_name, _attributes, work) => {
        failAt("startSpan")
        const done = work({
          setAttributes: () => failAt("setAttributes"),
          setFailed: () => failAt("setFailed"),
          end: () => failAt("end")
        })
        failAt("startSpan afterwards")
        return done
      },
      recordDuration: () => failAt("recordDuration")
    }
  }

  it.each(["startSpan", "startSpan afterwards", "setAttributes", "setFailed", "end", "recordDuration"])(
    "at %s changes nothing for the app, which hears of it once",
    async (part) => {
      const { app, memory, onError } = setup({ telemetry: broken(part) })
      const { id } = await app.api.teamNotes.add({ text: "one" })
      await app.api.teamNotes.add({ text: "two" })
      expect(await app.api.teamNotes.open({ id })).toMatchObject({ text: "one" })
      const error = new RangeError("No.")
      await expect(app.api.teamNotes.break({ error })).rejects.toBe(error)
      expect(memory.tables.get("teamNotes.note")).toHaveLength(2)
      expect(onError.mock.calls).toEqual([[new Error(`${part} failed.`), {}]])
    }
  )

  const span: RecordedSpan = { setAttributes: () => undefined, setFailed: () => undefined, end: () => undefined }
  const failed = new Error("The export failed.")
  // A promise is taken for whatever the work returns, so types allow all of these.
  const slow: Record<string, (work: (into: RecordedSpan) => unknown) => Promise<unknown>> = {
    "after the work": async (work) => {
      await work(span)
      throw failed
    },
    "before it starts the work": async () => {
      await Promise.resolve()
      throw failed
    },
    "once it started the work late": async (work) => {
      await Promise.resolve()
      await work(span)
      throw failed
    },
    "when it ends the span": async (work) => work({ ...span, end: async () => Promise.reject(failed) })
  }

  it.each(Object.keys(slow))(
    "with a promise, %s, changes nothing for the app, which hears of it once",
    async (when) => {
      const startSpan = (_name: string, _attributes: unknown, work: never) => slow[when]!(work)
      const { app, memory, onError } = setup({ telemetry: { startSpan } as unknown as Telemetry })
      const { id } = await app.api.teamNotes.add({ text: "one" })
      expect(await app.api.teamNotes.open({ id })).toMatchObject({ text: "one" })
      const error = new RangeError("No.")
      await expect(app.api.teamNotes.break({ error })).rejects.toBe(error)
      expect(memory.tables.get("teamNotes.note")).toHaveLength(1)
      await vi.waitFor(() => expect(onError.mock.calls).toEqual([[failed, {}]]))
    }
  )

  it("doesn't tell the app of an error of its own work as one of the monitoring's", async () => {
    const startSpan = async (_name: string, _attributes: unknown, work: (into: RecordedSpan) => unknown) => work(span)
    const { app, onError } = setup({ telemetry: { startSpan } as unknown as Telemetry })
    const error = new RangeError("No.")
    await expect(app.api.teamNotes.break({ error })).rejects.toBe(error)
    await new Promise((done) => void setTimeout(done))
    expect(onError).not.toHaveBeenCalled()
  })

  it("does the work once when it asks for it twice, or never", async () => {
    for (const times of [0, 2]) {
      const startSpan = (_name: string, _attributes: unknown, work: (into: RecordedSpan) => unknown) =>
        Array.from({ length: times }, () => work(span))[0]
      const { app, memory } = setup({ telemetry: { startSpan } as unknown as Telemetry })
      expect(await app.api.teamNotes.add({ text: "one" })).toEqual({ id: expect.any(String) as string })
      expect(memory.tables.get("teamNotes.note")).toHaveLength(1)
    }
  })
})

describe("without telemetry", () => {
  it("nothing is between a feature and the app's own adapters", () => {
    const memory = memoryDatabase()
    const app = createBetterApps({ database: memory.database, identity, features: [notes] })
    expect(app.db).toBe(memory.database({ schema: app.db.schema }))
  })
})

describe("openTelemetry", () => {
  it("takes the app's `trace` and `metrics`, or only one of them", async () => {
    expectTypeOf(openTelemetry).toBeCallableWith({ trace, metrics })
    await setup({ telemetry: openTelemetry({ metrics }) }).app.api.teamNotes.add({ text: "one" })
    expect([received.spans(), await received.metrics()]).toMatchObject([[], [{ name: "better_apps.call.duration" }]])
    await setup({ telemetry: openTelemetry({ trace }) }).app.api.teamNotes.add({ text: "two" })
    expect([received.spans(), await received.metrics()]).toMatchObject([
      [{ name: "teamNotes.add" }],
      [{ histogram: { count: 1 } }]
    ])
  })
})

describe("workersTracing", () => {
  it("records in Cloudflare's own spans, and ends each", async () => {
    const log: unknown[] = []
    const telemetry = workersTracing({
      startActiveSpan: (name, work) => {
        log.push(["start", name])
        return work({
          setAttributes: (attributes) => log.push([name, attributes]),
          setStatus: (status) => log.push([name, status]),
          end: () => log.push(["end", name])
        })
      }
    })
    const { app } = setup({ telemetry })
    await app.api.teamNotes.break({ error: new RangeError("No.") }).catch(() => undefined)
    expect(log).toEqual([
      ["start", "teamNotes.break"],
      [
        "teamNotes.break",
        { "better_apps.feature": "teamNotes", "better_apps.call": "break", "better_apps.source": "api" }
      ],
      ["teamNotes.break", { "error.type": "RangeError" }],
      ["teamNotes.break", { code: "error" }],
      ["end", "teamNotes.break"]
    ])
  })
})
