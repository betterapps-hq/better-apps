import { createTestApp } from "@better-apps/testing"
import type { TestIdentity } from "@better-apps/testing/identity"
import { createServerEntry } from "@tanstack/react-start/server"
import { runWithStartContext, type StartStorageContext } from "@tanstack/start-storage-context"
import { defineAction, defineEvent, defineFeature, setupFeature, type BetterAppsEvent } from "better-apps"
import { describe, expect, it, vi } from "vite-plus/test"
import { z } from "zod"
import { createStartBindings, type StartRequestContext, type WaitUntil } from "./index.js"

// The request context a server entry passes, as an app registers it.
declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { waitUntil?: WaitUntil } }
  }
}

const taskFeature = setupFeature({ events: { "task.added": defineEvent<{ taskId: string }>() } })
const tasks = taskFeature.defineFeature({
  id: "tasks",
  schema: { task: { fields: { title: { type: "string" }, ownerId: { type: "string", required: false } } } },
  http: { add: { method: "POST", path: "/" }, whoami: { method: "GET", path: "/caller" } },
  actions: {
    add: taskFeature.defineAction({
      input: z.object({ title: z.string().min(1) }),
      handler: async ({ input, db, actor, emit }) => {
        const id = crypto.randomUUID()
        emit("task.added", { taskId: id })
        await db.batch([
          { type: "create", model: "tasks.task", data: { id, title: input.title, ownerId: actor?.userId } }
        ])
        return { id }
      }
    }),
    whoami: defineAction({
      handler: async ({ actor, request, silent }) => ({ userId: actor?.userId ?? null, url: request?.url, silent })
    })
  }
})

function setup(basePath?: string) {
  const delivered: BetterAppsEvent[] = []
  const audit = defineFeature({
    id: "audit",
    on: { tasks: { "task.added": (event) => void delivered.push(event) } }
  })
  const { app, identity } = createTestApp({
    features: [tasks, audit],
    users: [{ id: "ada", name: "Ada Lovelace" }],
    basePath
  })
  return { app, identity, delivered }
}

function post(identity: TestIdentity, path: string, body: unknown) {
  return new Request(`https://app.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...identity.headers("ada") },
    body: JSON.stringify(body)
  })
}

/** Runs `fn` the way Start runs a server function: inside a request, with the request context after middleware. */
function serve<T>(request: Request, context: StartRequestContext | undefined, fn: () => Promise<T>): Promise<T> {
  let result: Promise<T> | undefined
  const entry = createServerEntry({
    fetch: async () => {
      const run = () => fn()
      result = context
        ? runWithStartContext({ request, contextAfterGlobalMiddlewares: context } as StartStorageContext, run)
        : run()
      await result
      return new Response(null, { status: 204 })
    }
  })
  return Promise.resolve(entry.fetch(request)).then(() => result as Promise<T>)
}

/** A platform `waitUntil` that holds promises until the test settles them. */
function platform() {
  const pending: Promise<unknown>[] = []
  const waitUntil = vi.fn<WaitUntil>((promise) => void pending.push(promise))
  return { waitUntil, settle: () => Promise.all(pending) }
}

describe("handlers", () => {
  it("serves actions over HTTP as the request's user", async () => {
    const { app, identity, delivered } = setup()
    const { handlers } = createStartBindings(app)
    const response = await handlers.ANY({
      request: new Request("https://app.test/api/apps/tasks/caller", { headers: identity.headers("ada") }),
      context: {}
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      userId: "ada",
      url: "https://app.test/api/apps/tasks/caller",
      silent: false
    })
    expect(delivered).toEqual([])
  })

  it("answers other methods and unknown actions the way app.handler does", async () => {
    const { app } = setup()
    const { handlers } = createStartBindings(app)
    const get = await handlers.ANY({ request: new Request("https://app.test/api/apps/tasks"), context: {} })
    expect(get.status).toBe(405)
    expect(get.headers.get("allow")).toBe("POST")
    const missing = await handlers.ANY({
      request: new Request("https://app.test/api/apps/tasks/missing", { method: "POST" }),
      context: {}
    })
    expect(missing.status).toBe(404)
  })

  it("waits for delivery without a waitUntil", async () => {
    const { app, identity, delivered } = setup()
    const { handlers } = createStartBindings(app)
    const response = await handlers.ANY({
      request: post(identity, "/api/apps/tasks", { title: "Ship" }),
      context: {}
    })
    expect(response.status).toBe(200)
    expect(delivered).toMatchObject([{ type: "task.added", actor: { userId: "ada" } }])
  })

  it("hands delivery to the waitUntil it reads from the request context", async () => {
    const { app, identity, delivered } = setup()
    const { waitUntil, settle } = platform()
    const read = vi.fn<(context: StartRequestContext) => WaitUntil | undefined>((context) => context.waitUntil)
    const { handlers } = createStartBindings(app, { waitUntil: read })
    const context = { waitUntil }
    const response = await handlers.ANY({ request: post(identity, "/api/apps/tasks", { title: "Ship" }), context })
    expect(response.status).toBe(200)
    expect(read).toHaveBeenCalledWith(context)
    expect(waitUntil).toHaveBeenCalledOnce()
    await settle()
    expect(delivered).toMatchObject([{ type: "task.added" }])
  })

  it("waits for delivery when the reader finds no waitUntil", async () => {
    const { app, identity, delivered } = setup()
    const { handlers } = createStartBindings(app, { waitUntil: () => undefined })
    await handlers.ANY({ request: post(identity, "/api/apps/tasks", { title: "Ship" }), context: {} })
    expect(delivered).toHaveLength(1)
  })
})

describe("api", () => {
  it("acts as the user of the request being served", async () => {
    const { app, identity } = setup()
    const { api } = createStartBindings(app)
    const request = new Request("https://app.test/invoices", { headers: identity.headers("ada") })
    expect(await serve(request, undefined, () => api.tasks.whoami())).toEqual({
      userId: "ada",
      url: "https://app.test/invoices",
      silent: false
    })
  })

  it("keeps the options callers pass", async () => {
    const { app, identity } = setup()
    const { api } = createStartBindings(app)
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    const other = new Request("https://app.test/other")
    expect(await serve(request, undefined, () => api.tasks.whoami(undefined, { silent: true }))).toMatchObject({
      userId: "ada",
      silent: true
    })
    expect(await serve(request, undefined, () => api.tasks.whoami(undefined, { request: other }))).toEqual({
      userId: null,
      url: "https://app.test/other",
      silent: false
    })
    expect(await serve(request, undefined, () => api.tasks.whoami(undefined, { actor: null }))).toMatchObject({
      userId: null,
      url: "https://app.test/"
    })
  })

  it("runs outside a request when the caller names the actor", async () => {
    const { app, identity } = setup()
    const { api } = createStartBindings(app)
    expect(await api.tasks.whoami(undefined, { actor: identity.actor("ada") })).toEqual({
      userId: "ada",
      silent: false
    })
  })

  it("explains that it needs a request or an actor", async () => {
    const { app } = setup()
    const { api } = createStartBindings(app)
    await expect(api.tasks.whoami()).rejects.toThrow("can't find the request being served")
  })

  it("hands delivery to the waitUntil it reads from the request context", async () => {
    const { app, identity, delivered } = setup()
    const { waitUntil, settle } = platform()
    const { api } = createStartBindings(app, {
      waitUntil: (context) => context.waitUntil
    })
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    await serve(request, { waitUntil }, () => api.tasks.add({ title: "Ship" }))
    expect(waitUntil).toHaveBeenCalledOnce()
    expect(delivered).toEqual([])
    await settle()
    expect(delivered).toMatchObject([{ type: "task.added", actor: { userId: "ada" } }])
  })

  it("prefers a waitUntil the caller passes", async () => {
    const { app, identity } = setup()
    const fromContext = platform()
    const fromCaller = platform()
    const { api } = createStartBindings(app, { waitUntil: () => fromContext.waitUntil })
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    await serve(request, {}, () => api.tasks.add({ title: "Ship" }, { waitUntil: fromCaller.waitUntil }))
    expect(fromCaller.waitUntil).toHaveBeenCalledOnce()
    expect(fromContext.waitUntil).not.toHaveBeenCalled()
    await fromCaller.settle()
  })

  it("waits for delivery when there's no request context to read", async () => {
    const { app, identity, delivered } = setup()
    const read = vi.fn<() => undefined>(() => undefined)
    const { api } = createStartBindings(app, { waitUntil: read })
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    await serve(request, undefined, () => api.tasks.add({ title: "Ship" }))
    expect(read).not.toHaveBeenCalled()
    expect(delivered).toHaveLength(1)
  })
})

describe("client", () => {
  it("calls the app in process as the user of the request being served", async () => {
    const { app, identity } = setup("/rpc")
    const { client } = createStartBindings(app)
    // A form post's own body headers don't carry over to the calls.
    const request = new Request("https://app.test/invoices", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...identity.headers("ada") },
      body: "a=1"
    })
    expect(await serve(request, undefined, () => client().tasks.whoami())).toEqual({
      userId: "ada",
      url: "https://app.test/rpc/tasks/caller",
      silent: false
    })
    expect(await serve(request, undefined, () => client().tasks.add({ title: "Ship" }))).toHaveProperty("id")
  })

  it("calls actions at the method and path their feature gives them", async () => {
    const notes = defineFeature({
      id: "notes",
      actions: {
        get: defineAction({
          input: z.object({ noteId: z.string() }),
          handler: async ({ input, request }) => ({ ...input, method: request?.method, url: request?.url })
        })
      },
      http: { get: { method: "GET", path: "/notes/:noteId" } }
    })
    const { app } = createTestApp({ features: [notes] })
    const { client } = createStartBindings(app)
    expect(
      await serve(new Request("https://app.test/"), undefined, () => client().notes.get({ noteId: "a b" }))
    ).toEqual({
      noteId: "a b",
      method: "GET",
      url: "https://app.test/api/apps/notes/notes/a%20b"
    })
  })

  it("takes over who's calling, and not the input that the served request has in its headers", async () => {
    const orders = defineFeature({
      id: "orders",
      actions: {
        place: defineAction({
          input: z.object({ item: z.string(), retryKey: z.string().optional() }),
          handler: ({ input, actor }) => ({ ...input, userId: actor?.userId })
        }),
        get: defineAction({
          input: z.object({ orderId: z.string(), key: z.string().optional() }),
          handler: ({ input, request }) => ({ ...input, language: request?.headers.get("accept-language") })
        })
      },
      http: {
        place: { method: "POST", path: "/orders", headers: { retryKey: "idempotency-key" } },
        get: { method: "GET", path: "/orders/:orderId", headers: { key: "Order-Key" } }
      }
    })
    const { app, identity } = createTestApp({ features: [orders], users: [{ id: "ada", name: "Ada Lovelace" }] })
    const { client } = createStartBindings(app)
    const request = new Request("https://app.test/checkout", {
      method: "POST",
      headers: {
        ...identity.headers("ada"),
        "accept-language": "nl",
        "idempotency-key": "the-request's-own",
        "order-key": "the-request's-own"
      }
    })
    const placed = await serve(request, undefined, async () => [
      await client().orders.place({ item: "foil" }),
      await client().orders.place({ item: "mask", retryKey: "the-call's-own" })
    ])
    expect(placed).toEqual([
      { item: "foil", userId: "ada" },
      { item: "mask", userId: "ada", retryKey: "the-call's-own" }
    ])
    expect(await serve(request, undefined, () => client().orders.get({ orderId: "1" }))).toEqual({
      orderId: "1",
      language: "nl"
    })
  })

  it("throws the app's errors as client errors", async () => {
    const { app, identity } = setup()
    const { client } = createStartBindings(app)
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    await expect(serve(request, undefined, () => client().tasks.add({ title: "" }))).rejects.toMatchObject({
      name: "BetterAppsClientError",
      code: "INVALID_INPUT",
      status: 400
    })
  })

  it("hands delivery to the waitUntil it reads from the request context", async () => {
    const { app, identity, delivered } = setup()
    const { waitUntil, settle } = platform()
    const { client } = createStartBindings(app, { waitUntil: (context) => context.waitUntil })
    const request = new Request("https://app.test/", { headers: identity.headers("ada") })
    await serve(request, { waitUntil }, () => client().tasks.add({ title: "Ship" }))
    expect(waitUntil).toHaveBeenCalledOnce()
    await settle()
    expect(delivered).toMatchObject([{ type: "task.added", actor: { userId: "ada" } }])
  })

  it("explains that it needs a request", () => {
    const { app } = setup()
    const { client } = createStartBindings(app)
    expect(() => client()).toThrow("can't find the request being served")
  })
})
