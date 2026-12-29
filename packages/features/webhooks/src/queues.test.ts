import { describe, expect, it, vi } from "vite-plus/test"
import { days, encryptionKey, hours, minutes, setup, start, stopTheClock, travel, type UserId } from "../test/app.js"
import { refusal } from "../test/errors.js"
import { messagesOf, queueUrl, testQueue } from "../test/queues.js"
import { createLatch } from "../test/receivers.js"
import { holdSleep } from "../test/sleep.js"
import { QueueSetupError, webhooks, WebhooksError, type WebhooksOptions } from "./index.js"
import { deliveryModel } from "./schema.js"
import { SendError } from "./sendError.js"

vi.mock("./sleep.js", async () => import("../test/sleep.js"))

stopTheClock()

const token = "a token that nobody may see"
const bookings = queueUrl("bookings")
const queues = [testQueue()]

const open = (
  options: Partial<WebhooksOptions<undefined, never, Record<never, never>, typeof queues>> = {},
  extra: Parameters<typeof setup>[1] = {}
) => setup({ queues, ...options }, extra)

type App = ReturnType<typeof open>

const queue = { type: "testQueue", name: "bookings", token } as const

/** Adds a queue as an organization's owner. */
const addQueue = async (t: App, { name = "bookings", userId = "alex" }: { name?: string; userId?: UserId } = {}) => {
  const { destination } = await t.api.create({ queue: { ...queue, name }, events: ["*"] }, t.as(userId))
  return destination
}

/** Has something happen, and waits until webhooks has saved it and planned a call. The call itself comes later. */
async function happen(t: App, id: string, type: "invoice.paid" | "invoice.sent" = "invoice.paid") {
  let handled: Promise<unknown> | undefined
  const waitUntil = (work: Promise<unknown>) => {
    // Core hands over its own work first, and then what the handlers keep going.
    handled ??= work
    t.waitUntil(work)
  }
  await t.app.emit(type, { invoice: { id, orgId: "acme", paidAt: new Date() } }, { waitUntil })
  await handled
}

/** Has something happen in an app without background work, so only a run sends it. */
const emit = async (t: App, id: string) =>
  t.app.emit("invoice.paid", { invoice: { id, orgId: "acme", paidAt: new Date() } })

/** Hands over every event again, as core does when something went wrong after they were saved. */
async function repeatAll(t: App) {
  for (const { id, type, data, createdAt } of await t.eventRows()) {
    const event = {
      id,
      type,
      data,
      createdAt,
      orgId: "acme",
      feature: "app",
      actor: null,
      author: null,
      silent: false,
      subjects: []
    }
    await t.feature.onAny!.handle({ ...event, isRestricted: false }, { db: t.db } as never)
  }
}

/** Has several things happen in the same second, and waits for what that sends. */
async function payMany(t: App, count: number) {
  const letGo = holdSleep()
  await Promise.all(Array.from({ length: count }, async (_, index) => happen(t, `many_${index}`)))
  letGo()
  await t.settle()
}

const reads = async (t: App, destinationId: string) => (await t.api.get({ destinationId }, t.as("alex"))).destination

describe("a queue as a destination", () => {
  it("shows what was filled in, without the token", async () => {
    const t = open()
    const made = await t.api.create({ queue, events: ["invoice.paid"], description: "Our orders" }, t.as("alex"))
    expect(made).toMatchObject({
      destination: {
        orgId: "acme",
        url: null,
        queue: { type: "testQueue", name: "bookings" },
        description: "Our orders",
        events: ["invoice.paid"],
        status: "enabled"
      },
      secret: null
    })
    expect(made.destination.queue).toEqual({ type: "testQueue", name: "bookings" })
    expect(await reads(t, made.destination.id)).toEqual(made.destination)
    expect((await t.api.list({}, t.as("alex"))).destinations).toEqual([made.destination])
    expect(t.events()).toMatchObject([
      { type: "destination.created", data: { destination: { url: null, queue: { name: "bookings" } } } }
    ])
    await t.pay()
    const everything = [await t.destinationRows(), await t.attemptRows(), await t.deliveryRows(), t.events(), t.errors]
    expect(JSON.stringify(everything)).not.toContain(token)
  })

  it("is added and shown over HTTP", async () => {
    const t = open()
    const response = await t.fetch("POST", "/destinations", { body: { queue, events: ["*"] }, userId: "alex" })
    expect(response.status).toBe(201)
    const body = await response.text()
    expect(body).not.toContain(token)
    const { destination, secret } = JSON.parse(body) as { destination: { id: string }; secret: unknown }
    expect(secret).toBeNull()
    expect(response.headers.get("location")).toBe(`/api/apps/webhooks/destinations/${destination.id}`)
    const read = await t.fetch("GET", `/destinations/${destination.id}`, { userId: "alex" })
    expect(await read.json()).toMatchObject({ destination: { url: null, queue: { type: "testQueue" } } })
  })

  it.each([
    ["both", { url: "https://example.com", queue }, ["url"], "Pass a `url` or a `queue`, and not both."],
    ["neither", {}, ["url"], "Pass a `url` or a `queue`, and not both."],
    [
      "a kind that the app doesn't offer",
      { queue: { type: "carrierPigeons" } },
      ["queue", "type"],
      "Choose a kind of queue that this app offers."
    ],
    ["a queue without a type", { queue: { name: "bookings", token } }, ["queue", "type"], undefined],
    ["what its kind can't use", { queue: { ...queue, name: "?" } }, ["queue", "name"], "Enter the queue's name."],
    ["a queue without its token", { queue: { ...queue, token: undefined } }, ["queue", "token"], "Enter a token."]
  ])("refuses %s", async (_, input, path, message) => {
    const t = open()
    const response = await t.fetch("POST", "/destinations", { body: { ...input, events: ["*"] }, userId: "alex" })
    expect(response.status).toBe(400)
    const { error } = (await response.json()) as { error: { issues: { path: unknown; message: string }[] } }
    expect(error.issues).toMatchObject([{ path, ...(message && { message }) }])
    expect(await t.destinationRows()).toEqual([])
  })

  it("isn't there in an app that offers none", async () => {
    const t = setup()
    const response = await t.fetch("POST", "/destinations", { body: { queue, events: ["*"] }, userId: "alex" })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("This app sends to addresses, and not to queues.")
  })

  it("has no secrets", async () => {
    const t = open()
    const { id } = await addQueue(t)
    expect(await t.api.listSecrets({ destinationId: id }, t.as("alex"))).toEqual({ secrets: [] })
    expect(await refusal(t.api.rotateSecret({ destinationId: id }, t.as("alex")))).toMatchObject({ code: "CONFLICT" })
    expect(await t.secretRows()).toEqual([])
  })

  it("loses its token as soon as it's removed", async () => {
    const t = open()
    const { id } = await addQueue(t)
    expect(await t.destinationRows()).toMatchObject([{ encryptedCredentials: expect.any(String) }])
    await t.pay()
    await t.pay()
    await t.api.remove({ destinationId: id }, t.as("alex"))
    expect(await t.destinationRows()).toEqual([])
  })

  it("can be of each kind once", () => {
    expect(() => webhooks({ encryptionKey, queues: [testQueue(), testQueue()] })).toThrow("same kind of queue twice")
  })
})

describe("the kinds of queue to choose from", () => {
  const getSetup = ({ orgId }: { orgId: string | null }) => ({ account: "4242", customer: orgId ?? "nobody" })

  it("each have what an organization needs to know to let the app in", async () => {
    const t = open({ queues: [testQueue({ getSetup })] })
    const queueType = { type: "testQueue", account: "4242", customer: "acme" }
    expect(await t.api.listQueueTypes(undefined, t.as("alex"))).toEqual({ queueTypes: [queueType] })
    const response = await t.fetch("GET", "/queue-types/testQueue", { userId: "gus" })
    expect(await response.json()).toEqual({ queueType: { ...queueType, customer: "globex" } })
    expect(await t.api.getQueueType({ type: "testQueue" }, t.as("sol"))).toMatchObject({
      queueType: { customer: "nobody" }
    })
    // Server code says for whom, and nobody else can.
    expect(await t.api.listQueueTypes({ orgId: "initech" })).toMatchObject({ queueTypes: [{ customer: "initech" }] })
    expect(await refusal(t.api.listQueueTypes())).toMatchObject({ code: "INVALID_INPUT", paths: [["orgId"]] })
    expect((await t.fetch("GET", "/queue-types?orgId=globex", { userId: "alex" })).status).toBe(400)
  })

  it("are only those that the app offers", async () => {
    const t = open()
    expect(await t.api.listQueueTypes(undefined, t.as("alex"))).toEqual({ queueTypes: [{ type: "testQueue" }] })
    expect((await t.fetch("GET", "/queue-types/carrierPigeons", { userId: "alex" })).status).toBe(404)
    const without = setup()
    expect(await without.api.listQueueTypes(undefined, without.as("alex"))).toEqual({ queueTypes: [] })
  })
})

describe("a queue that its kind tries before it's saved", () => {
  it("isn't saved when that fails", async () => {
    const tried: unknown[] = []
    const t = open({
      queues: [
        testQueue({
          check: async ({ settings, credentials, orgId, destinationId, fetch }) => {
            tried.push({ name: settings.name, credentials, orgId, destinationId })
            const { status } = await fetch(bookings, { method: "POST", body: "{}" })
            if (status !== 200) {
              const issues = [{ message: "It doesn't open.", path: ["queue", "token"] }]
              throw new WebhooksError("INVALID_INPUT", "It doesn't open.", { issues })
            }
          }
        })
      ]
    })
    t.receivers.set(bookings, 403)
    const refused = { code: "INVALID_INPUT", message: "It doesn't open.", paths: [["queue", "token"]] }
    expect(await refusal(addQueue(t))).toMatchObject(refused)
    expect(await t.destinationRows()).toEqual([])

    t.receivers.set(bookings, 200)
    const { id } = await addQueue(t)
    expect(tried).toMatchObject([
      { name: "bookings", credentials: token, orgId: "acme" },
      { orgId: "acme", destinationId: id }
    ])

    t.receivers.set(bookings, 403)
    const change = async (changes: object) => t.api.update({ destinationId: id, ...changes }, t.as("alex"))
    expect(await refusal(change({ queue }))).toMatchObject(refused)
    // What stays the same isn't tried again.
    await change({ queue: { type: "testQueue", name: "bookings" }, description: "Ours" })
    expect(tried).toHaveLength(3)
  })

  it("isn't saved either when its service doesn't answer", async () => {
    const check = async ({ fetch }: { fetch: typeof globalThis.fetch }) => {
      await fetch(bookings, { method: "POST", body: "{}" })
    }
    const t = open({ queues: [testQueue({ check })] })
    t.receivers.set(bookings, "timeout")
    expect(await refusal(addQueue(t))).toEqual({
      code: "INVALID_INPUT",
      message: "The service of this queue didn't answer. Try again in a minute.",
      paths: [["queue"]]
    })
  })

  it("isn't saved either when trying it takes too long", async () => {
    const check = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new DOMException("", "TimeoutError"))
      .mockReturnValueOnce(new Promise(() => undefined))
    const t = open({ queues: [testQueue({ check })], timeoutSeconds: 1 })
    const refused = { message: "The service of this queue didn't answer. Try again in a minute." }
    expect(await refusal(addQueue(t))).toMatchObject(refused)
    expect(await refusal(addQueue(t))).toMatchObject(refused)
    expect(check).toHaveBeenCalledTimes(2)
    expect(await t.destinationRows()).toEqual([])
  })
})

describe("changing a queue", () => {
  it("takes back what was shown, without a token", async () => {
    const t = open()
    const before = await addQueue(t)
    travel(minutes(1))
    const { destination } = await t.api.update(
      { destinationId: before.id, queue: before.queue!, events: before.events },
      t.as("alex")
    )
    expect(destination).toEqual(before)
    expect(t.events("destination.updated")).toEqual([])
    await t.pay()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("needs a token for another queue", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const other = { type: "testQueue", name: "orders" } as const
    expect(await refusal(t.api.update({ destinationId: id, queue: other }, t.as("alex")))).toMatchObject({
      code: "INVALID_INPUT",
      paths: [["queue", "token"]]
    })
    const { destination } = await t.api.update({ destinationId: id, queue: { ...other, token } }, t.as("alex"))
    expect(destination.queue).toEqual(other)
    expect(t.events("destination.updated")).toMatchObject([{ data: { changed: ["queue"] } }])
  })

  it("starts afresh with a new token", async () => {
    const t = open()
    t.receivers.set(bookings, ({ headers }) => (headers["authorization"] === "Bearer new" ? 200 : 403))
    const { id } = await addQueue(t)
    await t.pay()
    await t.runFor(hours(2), minutes(5))
    expect(await reads(t, id)).toMatchObject({ failingSince: expect.any(Date) })
    expect(t.events("destination.failing")).toHaveLength(1)
    const { destination } = await t.api.update({ destinationId: id, queue: { ...queue, token: "new" } }, t.as("alex"))
    expect(destination).toMatchObject({ failingSince: null, queue: { name: "bookings" } })
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 1 }])
    expect(t.events("destination.updated")).toMatchObject([{ data: { changed: ["queue"] } }])
  })

  it("never makes an address of a queue, or a queue of an address", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const { destination } = await t.api.create({ url: "https://example.com", events: ["*"] }, t.as("alex"))
    expect(await refusal(t.api.update({ destinationId: id, url: "https://example.com" }, t.as("alex")))).toMatchObject({
      code: "INVALID_INPUT",
      paths: [["url"]]
    })
    expect(await refusal(t.api.update({ destinationId: destination.id, queue }, t.as("alex")))).toMatchObject({
      code: "INVALID_INPUT",
      paths: [["queue"]]
    })
  })

  it("stores its token again with a new key", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const newKey = "another key, which is long enough as well"
    const later = open({ encryptionKey: [newKey, encryptionKey] }, { beside: t })
    await later.run()
    const last = open({ encryptionKey: newKey }, { beside: t })
    await last.pay()
    expect(last.receivers.requests).toMatchObject([{ headers: { authorization: `Bearer ${token}` } }])
    expect(await last.deliveryRows()).toMatchObject([{ destinationId: id, status: "delivered" }])
  })
})

describe("sending to a queue", () => {
  it("puts an event in it a second later, without a signature", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const invoice = await t.pay()
    expect(Date.now()).toBe(start.getTime() + 1000)
    const [request] = t.receivers.requests
    expect(t.receivers.requests).toHaveLength(1)
    expect(request).toMatchObject({ url: bookings, headers: { authorization: `Bearer ${token}` } })
    expect(Object.keys(request!.headers).filter((name) => name.toLowerCase().startsWith("webhook-"))).toEqual([])
    expect(messagesOf(request!)).toMatchObject([
      { type: "invoice.paid", orgId: "acme", isTest: false, data: { invoice: { id: invoice.id } } }
    ])
    const { deliveries } = await t.api.listDeliveries({ destinationId: id }, t.as("alex"))
    expect(deliveries).toMatchObject([
      { status: "delivered", nextAttemptTime: null, lastAttempt: { statusCode: 200, error: null } }
    ])
    expect(await t.destinationRows()).toMatchObject([{ nextSendTime: null, failingSince: null }])
  })

  it("sends all events of the same second in one call", async () => {
    const t = open()
    await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 200, body: "done" }))
    await payMany(t, 4)
    expect(t.receivers.requests).toHaveLength(1)
    expect(messagesOf(t.receivers.requests[0]!)).toHaveLength(4)
    const attempts = await t.attemptRows()
    expect(attempts).toHaveLength(4)
    expect(new Set(attempts.map(({ deliveryId }) => deliveryId)).size).toBe(4)
    attempts.forEach((attempt) => expect(attempt).toMatchObject({ statusCode: 200, responseBody: "done" }))
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(Array(4).fill("delivered"))
  })

  it("makes one call a second, with as many events as fit", async () => {
    const t = open()
    await addQueue(t)
    const times: number[] = []
    t.receivers.set(bookings, () => {
      times.push(Date.now() - start.getTime())
      return 200
    })
    await payMany(t, 12)
    expect(t.receivers.requests.map((request) => messagesOf(request).length)).toEqual([5, 5, 2])
    expect(times).toEqual([1000, 2000, 3000])
  })

  it("counts that second from the call, also when it had to wait for others", async () => {
    const t = open({ maxConcurrentSends: 1 })
    const other = queueUrl("other")
    await addQueue(t)
    await addQueue(t, { name: "other" })
    t.receivers.set(bookings, 503)
    await emit(t, "first")
    await t.run()
    // From now on a run takes the one that failed beside the other one, and only one can make a call at a time.
    const times: number[] = []
    t.receivers.set(bookings, () => {
      times.push(Date.now())
      return 200
    })
    t.receivers.set(other, () => {
      travel(900)
      return 200
    })
    travel(minutes(1))
    for (let index = 0; index < 12; index += 1) {
      await emit(t, `many_${index}`)
    }
    await t.run()
    expect(times).toHaveLength(3)
    times.slice(1).forEach((time, index) => expect(time - times[index]!).toBeGreaterThanOrEqual(1000))
  })

  it("puts no more bytes in a call than the queue takes", async () => {
    const t = open({ transform: () => ({ text: "x".repeat(1500) }) as never })
    await addQueue(t)
    await payMany(t, 5)
    expect(t.receivers.requests.map((request) => messagesOf(request).length)).toEqual([2, 2, 1])
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(Array(5).fill("delivered"))
  })

  it("leaves the next call to an event that comes during a call", async () => {
    const t = open()
    await addQueue(t)
    const times: number[] = []
    const latch = createLatch()
    t.receivers.set(bookings, async () => {
      times.push(Date.now() - start.getTime())
      if (times.length === 1) {
        // Another event comes while the first call waits for its answer.
        travel(300)
        await happen(t, "late")
        latch.open()
      }
      return 200
    })
    await payMany(t, 7)
    await latch.opened
    // The first call was full, so its turn would have made the next one. The event had planned that already.
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
    expect(t.receivers.requests.map((request) => messagesOf(request).length)).toEqual([5, 3])
  })

  it("leaves it to the scheduled job in an app without background work", async () => {
    const t = open()
    await addQueue(t)
    await t.app.emit("invoice.paid", { invoice: { id: "one", orgId: "acme", paidAt: new Date() } })
    expect(t.receivers.requests).toEqual([])
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it.each<[string, (t: App, destinationId: string) => Promise<unknown>]>([
    ["a new event", async (t) => emit(t, "late")],
    ["an event that core hands over again", async (t) => repeatAll(t)],
    [
      "a new token",
      async (t, destinationId) =>
        t.api.update({ destinationId, queue: { ...queue, token: "another token" } }, t.as("alex"))
    ]
  ])("gets one call a second with two runs at once, also after %s in between", async (_, change) => {
    const t = open()
    const beside = open({}, { beside: t })
    const { id } = await addQueue(t)
    const times: number[] = []
    for (const app of [t, beside]) {
      app.receivers.set(bookings, () => {
        times.push(Date.now())
        return 200
      })
    }
    for (let index = 0; index < 6; index += 1) {
      await emit(t, `many_${index}`)
    }
    travel(1000)
    const letGo = holdSleep()
    const run = t.run()
    // The first run made a call, and waits before the next one.
    while ((await t.attemptRows()).length < 5) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    await change(t, id)
    const other = beside.run()
    // Long enough for the other run to make a call, if it did that without waiting.
    await new Promise((resolve) => setTimeout(resolve, 100))
    letGo()
    await Promise.all([run, other])
    expect(times).toHaveLength(2)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
    expect((await t.deliveryRows()).filter(({ status }) => status !== "delivered")).toEqual([])
  })

  it("gets all that waits in one run, also when events come meanwhile in an app without background work", async () => {
    const t = open()
    await addQueue(t)
    const times: number[] = []
    t.receivers.set(bookings, async () => {
      times.push(Date.now())
      if (times.length < 3) {
        await emit(t, `late_${times.length}`)
      }
      return 200
    })
    for (let index = 0; index < 12; index += 1) {
      await emit(t, `many_${index}`)
    }
    await t.run()
    expect(t.receivers.requests.map((request) => messagesOf(request).length)).toEqual([5, 5, 4])
    times.slice(1).forEach((time, index) => expect(time - times[index]!).toBeGreaterThanOrEqual(1000))
  })

  it("waits a second too for an event that's saved just as a run is done with the queue", async () => {
    let isLast = false
    const isPlanned = createLatch()
    const t: App = open(
      {},
      {
        onQuery: async (method, args) => {
          const query = JSON.stringify(args)
          // The event is saved, and its call isn't planned until the run is over.
          if (isLast && method === "batch" && query.includes('"failingSince"')) {
            await isPlanned.opened
          }
          if (
            !isLast &&
            times.length > 0 &&
            method === "updateMany" &&
            query.includes('"update":{"nextSendTime":null}')
          ) {
            isLast = true
            late = emit(t, "late")
            while ((await t.deliveryRows()).length < 2) {
              await new Promise((resolve) => setTimeout(resolve, 1))
            }
          }
        }
      }
    )
    const times: number[] = []
    let late: Promise<unknown> | undefined
    await addQueue(t)
    t.receivers.set(bookings, () => {
      times.push(Date.now())
      return 200
    })
    await emit(t, "first")
    await t.run()
    isPlanned.open()
    await late
    expect(times).toHaveLength(2)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
  })

  it("isn't done twice by two servers", async () => {
    const t = open()
    await addQueue(t)
    const beside = open({}, { beside: t })
    const letGo = holdSleep()
    await happen(t, "here")
    await happen(beside, "there")
    letGo()
    await Promise.all([t.settle(), beside.settle()])
    await Promise.all([t.run(), beside.run()])
    const calls = [...t.receivers.requests, ...beside.receivers.requests]
    expect(calls).toHaveLength(1)
    expect(messagesOf(calls[0]!)).toHaveLength(2)
  })

  it("waits while it's paused", async () => {
    const t = open()
    const { id } = await addQueue(t)
    await t.api.update({ destinationId: id, status: "paused" }, t.as("alex"))
    await t.pay()
    await t.run()
    expect(t.receivers.requests).toEqual([])
    await t.api.update({ destinationId: id, status: "enabled" }, t.as("alex"))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })
})

describe("an event that's too big for a queue", () => {
  it("fails at once, and says nothing about the queue", async () => {
    const t = open({
      transform: ({ event }) => ({ text: event.type === "invoice.sent" ? "x".repeat(3000) : "" }) as never
    })
    const { id } = await addQueue(t)
    const letGo = holdSleep()
    for (const type of ["invoice.paid", "invoice.sent"] as const) {
      await happen(t, type, type)
    }
    letGo()
    await t.settle()
    expect(t.receivers.requests).toHaveLength(1)
    expect(messagesOf(t.receivers.requests[0]!)).toMatchObject([{ type: "invoice.paid" }])
    const { deliveries } = await t.api.listDeliveries({ destinationId: id }, t.as("alex"))
    const large = deliveries.find(({ event }) => event.type === "invoice.sent")
    expect(large).toMatchObject({ status: "failed", lastAttempt: { statusCode: null, error: "TOO_LARGE" } })
    expect(deliveries.find(({ event }) => event.type === "invoice.paid")).toMatchObject({ status: "delivered" })
    expect(await reads(t, id)).toMatchObject({ failingSince: null })
    // What work after an answer tells the app goes out with the next run.
    await t.run()
    expect(t.events("delivery.failed")).toMatchObject([
      { data: { delivery: { id: large!.id, status: "failed", lastAttempt: { error: "TOO_LARGE" } } } }
    ])
  })
})

describe("a queue that gets too many calls", () => {
  it("is left alone for as long as it says, without using up a try", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 429, retryAfter: 300 }))
    await payMany(t, 2)
    expect(t.receivers.requests).toHaveLength(1)
    expect((await t.deliveryRows()).map(({ attemptCount }) => attemptCount)).toEqual([0, 0])
    const [first] = (await t.api.listDeliveries({ destinationId: id }, t.as("alex"))).deliveries
    expect(first).toMatchObject({ status: "pending", lastAttempt: { statusCode: 429 } })
    expect(first!.nextAttemptTime).toEqual(new Date(Date.now() + 300_000))

    // A new event waits with the others.
    await t.pay()
    await t.runFor(minutes(4))
    expect(t.receivers.requests).toHaveLength(1)

    t.receivers.set(bookings, 200)
    await t.runFor(minutes(2))
    expect(t.receivers.requests.slice(1).flatMap(messagesOf)).toHaveLength(3)
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(Array(3).fill("delivered"))
    expect(await reads(t, id)).toMatchObject({ failingSince: null })
  })

  it("is left alone for as long as it says, also when its token is stored with a new key meanwhile", async () => {
    const earlier = open()
    await addQueue(earlier)
    const [before] = await earlier.destinationRows()
    const newKey = "another key, which is long enough as well"
    const t = open({ encryptionKey: [newKey, encryptionKey] }, { beside: earlier })
    t.receivers.set(bookings, async () => {
      while ((await t.destinationRows())[0]?.encryptedCredentials === before!.encryptedCredentials) {
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
      return { statusCode: 429, retryAfter: 300 }
    })
    await emit(t, "one")
    await t.run()
    expect(await t.destinationRows()).toMatchObject([
      { failingSince: expect.any(Date), nextSendTime: new Date(Date.now() + 300_000) }
    ])
  })

  it("is left alone too by a run that had no room for its call until then", async () => {
    const t = open({ maxConcurrentSends: 2 })
    const beside = open({}, { beside: t })
    const address = "https://example.com/slow"
    await t.api.create({ url: address, events: ["invoice.sent"] }, t.as("alex"))
    await t.api.create({ queue, events: ["invoice.paid"] }, t.as("alex"))
    const isAnswered = createLatch()
    t.receivers.set(address, async () => {
      await isAnswered.opened
      return 200
    })
    const callers: string[] = []
    t.receivers.set(bookings, () => {
      callers.push("the run")
      return 200
    })
    beside.receivers.set(bookings, () => {
      callers.push("another server")
      return { statusCode: 429, retryAfter: 300 }
    })
    for (const id of ["one", "two"]) {
      await t.app.emit("invoice.sent", { invoice: { id, orgId: "acme", paidAt: new Date() } })
    }
    for (let index = 0; index < 12; index += 1) {
      await emit(t, `many_${index}`)
    }
    // The address takes both places while the queue's second isn't over yet.
    const letGo = holdSleep()
    const run = t.run()
    while (t.receivers.requests.length < 2) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    letGo()
    // Long enough for the run to come to the queue.
    await new Promise((resolve) => setTimeout(resolve, 100))
    await happen(beside, "new")
    await beside.settle()
    await beside.run()
    const nextSendTime = async () => (await t.destinationRows()).find((row) => row.queue)?.nextSendTime
    const held = await nextSendTime()
    expect(held).toEqual(expect.any(Date))
    isAnswered.open()
    await run
    expect(callers).toEqual(["another server"])
    expect(await nextSendTime()).toEqual(held)
  })

  it.each<[string, (t: App, destinationId: string) => Promise<unknown>]>([
    [
      "there's another token",
      async (t, destinationId) => t.api.update({ destinationId, queue: { ...queue, token: "new" } }, t.as("alex"))
    ],
    [
      "it's another queue",
      async (t, destinationId) => t.api.update({ destinationId, queue: { ...queue, name: "orders" } }, t.as("alex"))
    ],
    [
      "somebody turns it off and on",
      async (t, destinationId) => {
        await t.api.update({ destinationId, status: "paused" }, t.as("alex"))
        await t.api.update({ destinationId, status: "enabled" }, t.as("alex"))
      }
    ]
  ])("gets what waits right away once %s", async (_, change) => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 429, retryAfter: 3600 }))
    await payMany(t, 2)
    expect((await t.deliveryRows()).map(({ attemptCount }) => attemptCount)).toEqual([0, 0])
    t.receivers.set(bookings, 200)
    t.receivers.set(queueUrl("orders"), 200)
    await change(t, id)
    await t.run()
    expect(await t.deliveryRows()).toMatchObject(Array(2).fill({ status: "delivered", attemptCount: 1 }))
  })

  const tooMany = (retryAfter: number | null) => ({ statusCode: 429, body: "", retryAfter })
  const broken = { statusCode: 500, body: "", retryAfter: null }

  it.each([
    ["another is refused", [tooMany(300), broken]],
    ["another was refused", [broken, tooMany(300)]],
    ["another can come back sooner", [tooMany(300), tooMany(5)]],
    ["another doesn't say how long", [tooMany(300), tooMany(null)]],
    ["others are refused and accepted", [{ ...broken, statusCode: 200 }, tooMany(300), broken]]
  ])("is left alone for the longest that one message was told, also when %s", async (_, answers) => {
    const times: number[] = []
    const t = open({
      queues: [
        testQueue({
          send: async (messages) => {
            times.push(Date.now())
            return messages.map((_message, index) =>
              times.length === 1 ? answers[index]! : { ...broken, statusCode: 200 }
            )
          }
        })
      ]
    })
    await addQueue(t)
    await payMany(t, answers.length)
    expect(await t.destinationRows()).toMatchObject([
      { failingSince: expect.any(Date), nextSendTime: new Date(times[0]! + 300_000) }
    ])
    await t.runFor(minutes(10))
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(300_000)
    expect((await t.deliveryRows()).filter(({ status }) => status !== "delivered")).toEqual([])
  })

  it("gets no other call within a second when it says to come back at once", async () => {
    const t = open()
    await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 429, retryAfter: 0 }))
    await t.pay()
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
    travel(1000)
    await t.run()
    expect(t.receivers.requests).toHaveLength(2)
  })

  it("is left alone for a minute when it doesn't say how long", async () => {
    const t = open()
    await addQueue(t)
    t.receivers.set(bookings, 429)
    await t.pay()
    expect(await t.destinationRows()).toMatchObject([{ nextSendTime: new Date(Date.now() + 60_000) }])
  })

  it("is paused when that goes on for days, like one that's down", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 429, retryAfter: 1800 }))
    await payMany(t, 2)
    await t.runFor(hours(2), minutes(10))
    expect(t.events("destination.failing")).toHaveLength(1)
    await t.runFor(days(3), hours(1))
    expect(t.events("destination.paused")).toHaveLength(1)
    expect(await reads(t, id)).toMatchObject({ status: "paused", statusReason: "failing" })
    expect(t.events("delivery.failed")).toEqual([])
  })
})

describe("a queue that refuses a call", () => {
  it("gives each event in it another try", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, () => ({ statusCode: 503, body: "Not now." }))
    await payMany(t, 3)
    const { deliveries } = await t.api.listDeliveries({ destinationId: id }, t.as("alex"))
    expect(deliveries).toHaveLength(3)
    deliveries.forEach((delivery) =>
      expect(delivery).toMatchObject({
        status: "pending",
        nextAttemptTime: new Date(Date.now() + 30_000),
        lastAttempt: { statusCode: 503 }
      })
    )
    // A new event doesn't bring the next call forward.
    await t.pay()
    expect(t.receivers.requests).toHaveLength(1)
    t.receivers.set(bookings, 200)
    travel(minutes(1))
    await t.run()
    expect(messagesOf(t.receivers.requests[1]!)).toHaveLength(4)
    expect(await reads(t, id)).toMatchObject({ failingSince: null })
  })

  it("tells the app of each event that has no tries left", async () => {
    const t = open({ retryDelays: [60], pauseAfterDays: false })
    await addQueue(t)
    t.receivers.set(bookings, 500)
    await payMany(t, 2)
    await t.runFor(minutes(5))
    expect((await t.deliveryRows()).map(({ status, attemptCount }) => [status, attemptCount])).toEqual([
      ["failed", 2],
      ["failed", 2]
    ])
    const failed = t.events("delivery.failed") as unknown as { data: { delivery: { id: string } } }[]
    expect(new Set(failed.map(({ data }) => data.delivery.id)).size).toBe(2)
    expect(failed).toHaveLength(2)
    expect(await t.destinationRows()).toMatchObject([{ failingSince: null, nextSendTime: null }])
  })

  it("gets one event at a time while it's down, and all of them once it's back", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, "unreachable")
    await payMany(t, 5)
    await t.runFor(minutes(10))
    const before = t.receivers.requests.length
    await t.pay()
    await t.runFor(minutes(3))
    expect(t.receivers.requests.length).toBeGreaterThan(before)
    expect(t.receivers.requests.slice(before).map((request) => messagesOf(request).length)).not.toContain(2)
    t.receivers.set(bookings, 200)
    const down = t.receivers.requests.length
    await t.runFor(minutes(15))
    expect(t.receivers.requests.slice(down).map((request) => messagesOf(request).length)).toEqual([1, 5])
    expect(await reads(t, id)).toMatchObject({ failingSince: null })
    expect((await t.attemptRows()).filter(({ error }) => error === "UNREACHABLE").length).toBeGreaterThan(5)
  })

  /** A queue that has been down for a while, with events that wait. */
  async function openDown(count: number) {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, "unreachable")
    await payMany(t, count)
    await t.runFor(minutes(10))
    const times: number[] = []
    const before = t.receivers.requests.length
    t.receivers.set(bookings, () => {
      times.push(Date.now())
      return 200
    })
    return {
      t,
      id,
      times,
      sizes: () => t.receivers.requests.slice(before).map((request) => messagesOf(request).length)
    }
  }

  it("still gets one call a second when it comes back, also with two runs at once", async () => {
    const { t, times, sizes } = await openDown(4)
    const beside = open({}, { beside: t })
    beside.receivers.set(bookings, () => {
      times.push(Date.now())
      return 200
    })
    travel(hours(1))
    const letGo = holdSleep()
    const run = t.run()
    // `vi.waitFor` moves the clock on, and the time between two calls is what this is about.
    while ((await t.destinationRows())[0]?.failingSince) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    // The first run waits before its next call, and another one leaves that to it.
    await beside.run()
    expect(times).toHaveLength(1)
    letGo()
    await run
    expect(sizes()).toEqual([1, 3])
    expect(beside.receivers.requests).toEqual([])
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(Array(4).fill("delivered"))
  })

  it("gets its next call a second after a test that shows it's back", async () => {
    const { t, id, times, sizes } = await openDown(3)
    await t.api.sendTest({ destinationId: id }, t.as("alex"))
    expect(await t.destinationRows()).toMatchObject([{ failingSince: null, nextSendTime: new Date(times[0]! + 1000) }])
    await t.run()
    expect(sizes()).toEqual([1, 3])
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
  })

  it("has an event that comes during its next try wait a second too, in an app without background work", async () => {
    const t = open()
    await addQueue(t)
    t.receivers.set(bookings, 503)
    await t.pay()
    const times: number[] = []
    t.receivers.set(bookings, async () => {
      times.push(Date.now())
      if (times.length === 1) {
        await t.app.emit("invoice.paid", { invoice: { id: "late", orgId: "acme", paidAt: new Date() } })
      }
      return 200
    })
    travel(minutes(1))
    await t.run()
    expect(times).toHaveLength(2)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000)
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("is disabled once it's gone for good", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, 410)
    await payMany(t, 2)
    expect(await reads(t, id)).toMatchObject({ status: "disabled", statusReason: "gone" })
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["failed", "failed"])
  })

  it("stays on when somebody enters another token while the earlier one is refused for good", async () => {
    const t = open()
    const { id } = await addQueue(t)
    t.receivers.set(bookings, async () => {
      await t.api.update({ destinationId: id, queue: { ...queue, token: "another token" } }, t.as("alex"))
      return 410
    })
    await t.pay()
    expect(await reads(t, id)).toMatchObject({ status: "enabled", failingSince: null })
  })

  it("keeps what each message got when they differ", async () => {
    const t = open({
      queues: [
        testQueue({
          send: async (messages) =>
            messages.map((_, index) => ({ statusCode: index === 1 ? 500 : 200, body: "", retryAfter: null }))
        })
      ]
    })
    const { id } = await addQueue(t)
    await payMany(t, 3)
    expect((await t.deliveryRows()).map(({ status }) => status).sort()).toEqual(["delivered", "delivered", "pending"])
    expect(await reads(t, id)).toMatchObject({ failingSince: expect.any(Date) })
  })
})

describe("the requests of a kind of queue", () => {
  const sendsWith = (send: (fetch: typeof globalThis.fetch) => Promise<Response>) =>
    open({
      queues: [
        testQueue({
          send: async (messages, { fetch }) => {
            const { status } = await send(fetch)
            return messages.map(() => ({ statusCode: status, body: "", retryAfter: null }))
          }
        })
      ]
    })

  it("never go to a private address", async () => {
    const t = sendsWith(async (fetch) => fetch("https://10.0.0.1/queue", { method: "POST" }))
    await addQueue(t)
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(await t.attemptRows()).toMatchObject([{ error: "BLOCKED_ADDRESS", statusCode: null }])
  })

  it("can only send something", async () => {
    const t = sendsWith(async (fetch) => fetch(bookings))
    await addQueue(t)
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(await t.attemptRows()).toMatchObject([{ error: "UNREACHABLE" }])
  })

  it("have more of an answer than what the log keeps", async () => {
    let heard = 0
    const t = sendsWith(async (fetch) => {
      const response = await fetch(bookings, { method: "POST", body: "{}" })
      heard = (await response.text()).length
      return response
    })
    t.receivers.set(bookings, ({ maxAnswerBytes }) => ({ body: "x".repeat(maxAnswerBytes) }))
    await addQueue(t)
    await t.pay()
    expect(heard).toBe(64 * 1024)

    const usual = open()
    usual.receivers.set(bookings, () => ({ body: "x".repeat(5000) }))
    await addQueue(usual)
    await usual.pay()
    expect(await usual.attemptRows()).toMatchObject([{ responseBody: "x".repeat(1024) }])
  })

  it("can have an answer without a body", async () => {
    const t = sendsWith(async (fetch) => fetch(bookings, { method: "POST", body: "{}" }))
    t.receivers.set(bookings, 204)
    await addQueue(t)
    await t.pay()
    expect(await t.attemptRows()).toMatchObject([{ error: null, statusCode: 204, responseBody: null }])
  })

  it("are given up on after a while", async () => {
    const t = open({ timeoutSeconds: 1, queues: [testQueue({ send: async () => new Promise(() => undefined) })] })
    await addQueue(t)
    await t.pay()
    expect(await t.attemptRows()).toMatchObject([{ error: "TIMEOUT" }])
  })

  it("need an answer for each message", async () => {
    const t = open({ queues: [testQueue({ send: async () => [] })] })
    await addQueue(t)
    await t.pay()
    expect(String(t.errors[0])).toContain('"testQueue" answered for 0 of 1 messages.')
    // It may have arrived. So it stays taken for a while, and then it's tried again.
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 1 }])
    travel(minutes(10))
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 2 }])
  })

  it("stop once the platform allows no more", async () => {
    const t = open()
    await addQueue(t)
    t.receivers.set(bookings, () => {
      throw new SendError("NOT_SENT")
    })
    await payMany(t, 2)
    expect((await t.deliveryRows()).map(({ attemptCount, status }) => [attemptCount, status])).toEqual([
      [0, "pending"],
      [0, "pending"]
    ])
    expect(await t.attemptRows()).toEqual([])
    t.receivers.set(bookings, 200)
    await t.run()
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("end for an event whose last try stopped halfway", async () => {
    const t = open({ retryDelays: [] })
    const { id } = await addQueue(t)
    await t.app.emit("invoice.paid", { invoice: { id: "one", orgId: "acme", paidAt: new Date() } })
    await t.db.updateMany({ model: deliveryModel, where: [], update: { attemptCount: 1 } })
    await t.run()
    await t.run()
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ destinationId: id, status: "failed" }])
    expect(t.events("delivery.failed")).toHaveLength(1)
  })
})

describe("a queue that can't be sent to", () => {
  it("keeps its events when its token can't be read", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const later = open({ encryptionKey: "a key that never stored a thing here" }, { beside: t })
    await later.pay()
    await later.run()
    expect(later.receivers.requests).toEqual([])
    expect(await later.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    expect(String(later.errors[0])).toContain(`The token of webhook destination ${id} can't be read`)
    const test = later.api.sendTest({ destinationId: id }, later.as("alex"))
    expect(await refusal(test)).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Enter it again") })
    travel(minutes(2))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("keeps its events when the app no longer offers its kind", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const later = setup({}, { beside: t })
    await later.pay()
    await later.run()
    expect(await later.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    expect(String(later.errors[0])).toContain('a queue of the kind "testQueue"')
    expect(await refusal(later.api.sendTest({ destinationId: id }, later.as("alex")))).toMatchObject({
      code: "CONFLICT"
    })
    travel(minutes(2))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })
})

describe("a kind of queue that the app itself can't send to", () => {
  it("keeps its events, and only the app hears of it", async () => {
    let isBroken = true
    const usual = testQueue()
    const t = open({
      queues: [
        testQueue({
          send: async (messages, to) => {
            if (isBroken) {
              throw new QueueSetupError("The key of this app doesn't work.")
            }
            return usual.send(messages, to)
          }
        })
      ]
    })
    const { id } = await addQueue(t)
    await t.api.create({ url: "https://hooks.example.com/acme", events: ["*"] }, t.as("alex"))
    await payMany(t, 2)
    await t.runFor(days(4), hours(1))
    // The others go on as usual.
    expect(t.receivers.to("https://hooks.example.com/acme")).toHaveLength(2)
    expect(await reads(t, id)).toMatchObject({ status: "enabled", failingSince: null })
    const waiting = (await t.deliveryRows()).filter(({ destinationId }) => destinationId === id)
    expect(waiting).toMatchObject([
      { status: "pending", attemptCount: 0 },
      { status: "pending", attemptCount: 0 }
    ])
    expect(t.errors.length).toBeGreaterThan(1)
    expect(new Set(t.errors.map(String))).toEqual(new Set(["QueueSetupError: The key of this app doesn't work."]))

    const response = await t.fetch("POST", `/destinations/${id}/deliveries`, { body: {}, userId: "alex" })
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("key")

    isBroken = false
    travel(minutes(2))
    await t.run()
    expect(t.receivers.to(bookings).flatMap(messagesOf)).toHaveLength(2)
  })
})

describe("a queue without a token", () => {
  it("isn't held to what another queue answered before it was changed", async () => {
    const send: ReturnType<typeof testQueue>["send"] = async (messages, { settings, fetch }) => {
      const { status } = await fetch(queueUrl(settings.name), { method: "POST", body: "{}" })
      return messages.map(() => ({ statusCode: status, body: "", retryAfter: null }))
    }
    const parse = ({ name }: { name: string }) => ({ settings: { name }, credentials: null })
    const t = open({ queues: [testQueue({ parse, send })] })
    const { id } = await addQueue(t)
    t.receivers.set(bookings, async () => {
      travel(1000)
      await t.api.update({ destinationId: id, queue: { ...queue, name: "orders" } }, t.as("alex"))
      return 403
    })
    await t.pay()
    expect(await reads(t, id)).toMatchObject({ failingSince: null, queue: { name: "orders" } })
    travel(minutes(1))
    await t.run()
    expect(t.receivers.to(queueUrl("orders"))).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })
})

describe("characters that not every service takes", () => {
  it("are written as their codes, and count as those", async () => {
    const bodies: string[] = []
    const send = async (messages: readonly { body: string }[]) => {
      bodies.push(...messages.map(({ body }) => body))
      return messages.map(() => ({ statusCode: 200, body: "", retryAfter: null }))
    }
    const text = "a\uffff b\ufffe c\ufffd"
    let count = 1
    const t = open({ queues: [testQueue({ send })], transform: () => ({ text: text.repeat(count) }) as never })
    const { id } = await addQueue(t)
    await t.api.sendTest({ destinationId: id, type: "invoice.paid" }, t.as("alex"))
    expect(bodies[0]).not.toMatch(/[\ufffe\uffff]/)
    expect(JSON.parse(bodies[0]!)).toMatchObject({ data: { text } })

    // It's 1,500 bytes with the characters themselves, and more than the queue's 2,000 without.
    count = 100
    const { attempt } = await t.api.sendTest({ destinationId: id, type: "invoice.paid" }, t.as("alex"))
    expect(attempt).toMatchObject({ error: "TOO_LARGE" })
    expect(bodies).toHaveLength(1)
  })
})

describe("sending to a queue because somebody asked", () => {
  it("tests it, and sends again", async () => {
    const t = open()
    const { id } = await addQueue(t)
    const { delivery, attempt } = await t.api.sendTest({ destinationId: id }, t.as("alex"))
    expect(delivery).toMatchObject({ status: "delivered", event: { type: "webhook.test" } })
    expect(attempt).toMatchObject({ status: "delivered", isManual: true, statusCode: 200 })
    expect(messagesOf(t.receivers.requests[0]!)).toMatchObject([{ type: "webhook.test", isTest: true }])
    const again = await t.api.resend({ deliveryId: delivery.id }, t.as("alex"))
    expect(again.attempt).toMatchObject({ status: "delivered" })
    expect(t.receivers.requests).toHaveLength(2)
  })

  it("says that an event is too big", async () => {
    const t = open({
      queues: [testQueue({ limits: { messageBytes: 100, batchMessages: 5, batchBytes: 200, callsPerSecond: 1 } })]
    })
    const { id } = await addQueue(t)
    const { attempt } = await t.api.sendTest({ destinationId: id, type: "invoice.paid" }, t.as("alex"))
    expect(attempt).toMatchObject({ status: "failed", error: "TOO_LARGE", statusCode: null })
    expect(t.receivers.requests).toEqual([])
  })
})
