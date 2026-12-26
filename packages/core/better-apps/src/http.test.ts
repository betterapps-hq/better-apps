import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import { BetterAppsClientError, createBetterAppsClient } from "./client.js"
import {
  createBetterApps,
  defineAction,
  defineFeature,
  localIdentity,
  type ActionHttp,
  type FeatureHttp,
  type StandardSchemaV1
} from "./index.js"

/** A schema that takes anything, so a test sees the input as the call carried it. */
const any = <Input>(): StandardSchemaV1<Input> => ({
  "~standard": { version: 1, vendor: "test", validate: (value) => ({ value: value as Input }) }
})

interface ListInput {
  mine?: boolean
  limit?: number
  search?: string
  from?: Date | string
  userIds?: string[]
  data?: Record<string, unknown>
  key?: string
}

const eventsHttp = {
  list: {
    method: "GET",
    path: "/events",
    query: { mine: "boolean", limit: "number", userIds: "list", data: "json" },
    headers: { key: "booking-key" }
  },
  get: { method: "GET", path: "/events/:eventId" },
  create: { method: "POST", path: "/events", created: "/events/:event.id", headers: { retry: "idempotency-key" } },
  cancel: { method: "PUT", path: "/events/:eventId/cancellation", headers: { key: "booking-key" } },
  remove: { method: "DELETE", path: "/events/:eventId", query: { quietly: "boolean" } }
} as const satisfies FeatureHttp

const events = defineFeature({
  id: "events",
  http: eventsHttp,
  actions: {
    list: defineAction({ input: any<ListInput>(), handler: ({ input }) => ({ input }) }),
    get: defineAction({ input: any<{ eventId: string }>(), handler: ({ input }) => ({ input }) }),
    create: defineAction({
      input: any<{ id: string | null; retry?: string }>(),
      handler: ({ input }) => ({ event: { id: input.id }, retry: input.retry ?? null })
    }),
    cancel: defineAction({
      input: any<{ eventId: string; reason?: string; key?: string }>(),
      handler: ({ input }) => ({ input })
    }),
    remove: defineAction({
      input: any<{ eventId: string; quietly?: boolean }>(),
      handler: (): void => undefined
    }),
    count: defineAction({ handler: () => 3 }),
    purge: defineAction({ serverOnly: true, handler: () => "purged" })
  }
})

function setup() {
  const app = createBetterApps({ database: memoryDatabase().database, identity: localIdentity(), features: [events] })
  const requests: Request[] = []
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async (url, init) => {
    const request = new Request(url, init)
    requests.push(request.clone())
    return app.handler(request)
  })
  const client = createBetterAppsClient<typeof app>({
    baseURL: "https://app.test",
    fetch,
    http: { events: eventsHttp }
  })
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.handler(
      new Request(`https://app.test/api/apps/events${path}`, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? null : JSON.stringify(body)
      })
    )
  return { app, client, requests, send }
}

describe("an action with an http", () => {
  it("reads a GET's input from the path, the query and the headers it names", async () => {
    const { send } = setup()
    const found = await send("GET", "/events/caf%C3%A9%2F1")
    expect(await found.json()).toEqual({ input: { eventId: "café/1" } })
    const listed = await send(
      "GET",
      `/events?mine=true&limit=20&search=2027&userIds=ada&userIds=grace&data=${encodeURIComponent('{"level":3}')}`,
      undefined,
      { "booking-key": "secret" }
    )
    expect(await listed.json()).toEqual({
      input: { mine: true, limit: 20, search: "2027", userIds: ["ada", "grace"], data: { level: 3 }, key: "secret" }
    })
  })

  it("leaves a value of the wrong kind for the action's schema to refuse", async () => {
    const { send } = setup()
    const response = await send("GET", "/events?mine=yes&limit=many&userIds=")
    expect(await response.json()).toEqual({ input: { mine: "yes", limit: "many", userIds: [] } })
  })

  it("answers 400 for a repeated field, broken JSON, or a field in two places", async () => {
    const { send } = setup()
    const refused = async (response: Promise<Response>) => {
      const { status, headers } = await response
      const { error } = (await (await response).json()) as { error: { code: string; issues: unknown } }
      return { status, cache: headers.get("cache-control"), code: error.code, issues: error.issues }
    }
    const invalid = (message: string, field: string) => ({
      status: 400,
      cache: "private, no-store",
      code: "INVALID_INPUT",
      issues: [{ message, path: [field] }]
    })
    expect(await refused(send("GET", "/events?limit=1&limit=2"))).toEqual(invalid('Send "limit" once.', "limit"))
    expect(await refused(send("GET", "/events?data={"))).toEqual(invalid('"data" isn\'t valid JSON.', "data"))
    expect(await refused(send("GET", "/events?key=secret"))).toEqual(
      invalid('Send "key" in the booking-key header only.', "key")
    )
    expect(await refused(send("PUT", "/events/e1/cancellation", { eventId: "e2" }))).toEqual(
      invalid('Send "eventId" in the path only.', "eventId")
    )
    expect((await send("PUT", "/events/e1/cancellation", ["e2"])).status).toBe(400)
  })

  it("reads a write's input from its path, headers and JSON body, and takes nothing but JSON", async () => {
    const { app, send } = setup()
    const response = await send("PUT", "/events/e1/cancellation", { reason: "Snow" }, { "booking-key": "secret" })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ input: { reason: "Snow", eventId: "e1", key: "secret" } })
    const form = new Request("https://app.test/api/apps/events/events/e1/cancellation", {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "{}"
    })
    expect((await app.handler(form)).status).toBe(415)
  })

  it("takes a write without a body, except a POST that another site could send", async () => {
    const { app, send } = setup()
    const cancelled = await send("PUT", "/events/e1/cancellation")
    expect([cancelled.status, await cancelled.json()]).toEqual([200, { input: { eventId: "e1" } }])
    expect((await send("POST", "/events")).status).toBe(415)
    const untyped = new Request("https://app.test/api/apps/events/events/e1/cancellation", {
      method: "PUT",
      body: new TextEncoder().encode('{"reason":"Snow"}')
    })
    expect(untyped.headers.get("content-type")).toBeNull()
    expect((await app.handler(untyped)).status).toBe(415)
  })

  it("answers 201 with where to find what it made, and 204 for nothing", async () => {
    const { send } = setup()
    const made = await send("POST", "/events", { id: "a/1" }, { "idempotency-key": "7d1f" })
    expect(made.status).toBe(201)
    expect(made.headers.get("location")).toBe("/api/apps/events/events/a%2F1")
    expect(await made.json()).toEqual({ event: { id: "a/1" }, retry: "7d1f" })
    const unnamed = await send("POST", "/events", { id: null })
    expect([unnamed.status, unnamed.headers.get("location")]).toEqual([200, null])
    const removed = await send("DELETE", "/events/e1?quietly=true")
    expect([removed.status, await removed.text()]).toEqual([204, ""])
  })

  it("tells caches to keep nothing, and answers HEAD without a body", async () => {
    const { send } = setup()
    const head = await send("HEAD", "/events/e1")
    expect([head.status, await head.text(), head.headers.get("cache-control")]).toEqual([200, "", "private, no-store"])
    expect((await send("POST", "/count", {})).headers.get("cache-control")).toBeNull()
  })

  it("keeps POST /{action} for an action the http leaves out, and only for those", async () => {
    const { send } = setup()
    const counted = await send("POST", "/count", {})
    expect([counted.status, await counted.json()]).toEqual([200, 3])
    expect((await send("POST", "/create", { id: "e1" })).status).toBe(404)
    expect((await send("POST", "/purge", {})).status).toBe(404)
    const wrong = await send("PATCH", "/events/e1", {})
    expect([wrong.status, wrong.headers.get("allow")]).toEqual([405, "GET, HEAD, DELETE"])
  })

  it("stops the app from starting when it can't work", () => {
    const app = (http: Record<string, ActionHttp>) => () =>
      createBetterApps({
        database: memoryDatabase().database,
        identity: localIdentity(),
        features: [
          defineFeature({
            id: "notes",
            http,
            actions: {
              get: defineAction({ handler: () => null }),
              add: defineAction({ handler: () => null }),
              purge: defineAction({ serverOnly: true, handler: () => null })
            }
          })
        ]
      })
    const get: ActionHttp = { method: "GET", path: "/notes/:id" }
    expect(app({ get, add: { method: "POST", path: "/notes", created: "/notes/:note.id" } })).not.toThrow()
    expect(app({ missing: get })).toThrow(`"missing" names an action browsers can't call`)
    expect(app({ purge: get })).toThrow(`"purge" names an action browsers can't call`)
    expect(app({ get, add: get })).toThrow('has the same method and path as the "notes" action "get"')
    expect(app({ get: { ...get, headers: { id: "note-id" } } })).toThrow('takes "id" from two places')
    expect(app({ get: { ...get, headers: { key: "note-key" }, query: { key: "list" } } })).toThrow(
      'takes "key" from two places'
    )
    expect(app({ add: { method: "POST", path: "/notes", query: { tags: "list" } } })).toThrow("lists a query")
    expect(app({ add: { method: "POST", path: "/notes", created: "/notes/:id" } })).toThrow(
      "where no GET action answers"
    )
    expect(app({ get: { method: "GET", path: "/add" }, add: { method: "GET", path: "notes" } })).toThrow(
      "must start with /"
    )
  })
})

describe("the client of an action with an http", () => {
  it("sends the input the way the server reads it", async () => {
    const { client, requests } = setup()
    const { input } = await client.events.list({
      mine: false,
      limit: 5,
      search: "2027",
      from: new Date("2027-01-05T09:00:00Z"),
      userIds: ["ada", "grace"],
      data: { level: 3, indoor: true },
      key: "secret"
    })
    expect(input).toEqual({
      mine: false,
      limit: 5,
      search: "2027",
      from: "2027-01-05T09:00:00.000Z",
      userIds: ["ada", "grace"],
      data: { level: 3, indoor: true },
      key: "secret"
    })
    expect(requests[0]?.method).toBe("GET")
    expect(requests[0]?.url).not.toContain("secret")
    expect((await client.events.list({ userIds: [] })).input).toEqual({ userIds: [] })
    expect((await client.events.list({ key: "Bearer secret" })).input).toEqual({ key: "Bearer secret" })
    expect((await client.events.list({ userIds: ["", "ada"] })).input).toEqual({ userIds: ["", "ada"] })
    for (const limit of [1e21, 1e-7, -2.5e-9, 0]) {
      expect((await client.events.list({ limit })).input).toEqual({ limit })
    }
    expect((await client.events.get({ eventId: "a/b c" })).input).toEqual({ eventId: "a/b c" })
    expect((await client.events.cancel({ eventId: "e1", reason: "Snow", key: "secret" })).input).toEqual({
      eventId: "e1",
      reason: "Snow",
      key: "secret"
    })
    expect(await client.events.create({ id: "e2", retry: "7d1f" })).toEqual({ event: { id: "e2" }, retry: "7d1f" })
    expect(await client.events.remove({ eventId: "e1", quietly: true })).toBeNull()
    expect(await client.events.count()).toBe(3)
    expect(requests.at(-1)?.url).toBe("https://app.test/api/apps/events/count")
  })

  it("sends a query from a browser that can't say how long it is", async () => {
    const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size")!
    onTestFinished(() => void Object.defineProperty(URLSearchParams.prototype, "size", size))
    Reflect.deleteProperty(URLSearchParams.prototype, "size")
    const sent: string[] = []
    const client = createBetterAppsClient({
      http: { events: eventsHttp },
      fetch: async (url) => {
        sent.push(url)
        return Response.json(null)
      }
    }) as unknown as { events: { list(input?: ListInput): Promise<unknown> } }
    await client.events.list({ mine: true, search: "épée" })
    await client.events.list({})
    expect(sent).toEqual(["/api/apps/events/events?mine=true&search=%C3%A9p%C3%A9e", "/api/apps/events/events"])
  })

  it("refuses input an address can't carry, before anything is sent", async () => {
    const { client, requests } = setup()
    const refused = async (call: Promise<unknown>) => {
      const error = await call.catch((reason: unknown) => reason)
      expect(error).toBeInstanceOf(BetterAppsClientError)
      const { code, issues } = error as BetterAppsClientError
      return [code, issues?.[0]?.path]
    }
    expect(await refused(client.events.get({ eventId: ".." }))).toEqual(["INVALID_INPUT", ["eventId"]])
    expect(await refused(client.events.get({ eventId: "" }))).toEqual(["INVALID_INPUT", ["eventId"]])
    expect(await refused(client.events.get({} as { eventId: string }))).toEqual(["INVALID_INPUT", ["eventId"]])
    expect(await refused(client.events.list({ search: { any: 1 } as never }))).toEqual(["INVALID_INPUT", ["search"]])
    expect(await refused(client.events.list({ key: "a\nb" }))).toEqual(["INVALID_INPUT", ["key"]])
    expect(await refused(client.events.list({ key: " secret" }))).toEqual(["INVALID_INPUT", ["key"]])
    expect(await refused(client.events.list({ userIds: [""] }))).toEqual(["INVALID_INPUT", ["userIds"]])
    expect(requests).toHaveLength(0)
  })

  it("asks for the http in its types once a feature has one", () => {
    const { app } = setup()
    // @ts-expect-error The events feature has an http, and the client can't know it from the types alone.
    createBetterAppsClient<typeof app>({ baseURL: "https://app.test" })
    expectTypeOf(createBetterAppsClient<typeof app>)
      .parameter(0)
      .toHaveProperty("http")
  })
})
