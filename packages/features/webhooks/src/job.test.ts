import { describe, expect, it, vi } from "vite-plus/test"
import { add, hours, minutes, receiver, setup, stopTheClock, travel, type TestApp } from "../test/app"
import { createLatch, createReceivers, type SentRequest } from "../test/receivers"
import type { SendWebhook } from "./options"
import { SendError } from "./sendError"

stopTheClock()

/** Waits for what goes on by itself. D1 takes longer than the second that `waitFor` has. */
const eventually = async (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 20_000 })

const address = (name: string) => `https://${name}.example.com/`

/** Has events wait for the job, without a first try. */
async function payLater(t: TestApp, count: number, orgId = "acme") {
  const previousErrors = t.errors.length
  for (let index = 0; index < count; index += 1) {
    await t.app.emit("invoice.paid", { invoice: { id: `later_${index}`, orgId, paidAt: new Date() } })
    // emit reports subscriber failures to onError and defers the retry to a later run.
    if (t.errors.length > previousErrors) {
      throw t.errors[previousErrors]
    }
  }
}

const countOf = (items: readonly string[]) => {
  const counts = new Map<string, number>()
  items.forEach((item) => counts.set(item, (counts.get(item) ?? 0) + 1))
  return counts
}
const idsOf = (requests: readonly SentRequest[]) => requests.map(({ event }) => event.id)

describe("the scheduled job", () => {
  it("reports a failed delivery write while queueing the event, before waiting for a send", async () => {
    const failure = new Error("Could not save the delivery.")
    const t = setup(
      {},
      {
        onQuery(method, args) {
          if (method === "batch" && JSON.stringify(args).includes('"webhooks.delivery"')) {
            throw failure
          }
        }
      }
    )
    await add(t)
    await expect(payLater(t, 1)).rejects.toBe(failure)
  })

  it("sends each event once, also when several run at the same time", async () => {
    const t = setup()
    await add(t)
    await add(t, { url: address("two") })
    await payLater(t, 40)
    await Promise.all([t.run(), t.run(), t.run()])
    await t.run()
    for (const url of [receiver, address("two")]) {
      const counts = countOf(idsOf(t.receivers.to(url)))
      expect(counts.size).toBe(40)
      expect(Math.max(...counts.values())).toBe(1)
    }
    expect(
      (await t.deliveryRows()).every(({ status, attemptCount }) => status === "delivered" && attemptCount === 1)
    ).toBe(true)
    expect(await t.destinationRows()).toMatchObject([{ nextSendTime: null }, { nextSendTime: null }])
    expect(t.errors).toEqual([])
  })

  it("leaves what another server took a moment earlier", async () => {
    let taken: "webhooks.destination" | "webhooks.delivery" | null = null
    const later = () => new Date(Date.now() + minutes(1))
    const t = setup(
      {},
      {
        // Another server is just before this one with what it's about to take.
        onQuery: async (method, [query]) => {
          const { model } = query as { model?: string }
          if (taken === model && (method === "updateMany" || method === "incrementOne")) {
            const field = taken === "webhooks.destination" ? "nextSendTime" : "nextAttemptTime"
            taken = null
            await t.db.updateMany({
              model,
              where: [{ field, operator: "ne", value: null }],
              update: { [field]: later() }
            })
          }
        }
      }
    )
    await add(t)
    await payLater(t, 1)
    for (const model of ["webhooks.destination", "webhooks.delivery"] as const) {
      taken = model
      await t.run()
      expect(taken).toBe(null)
      expect(t.receivers.requests).toEqual([])
      travel(minutes(1))
    }
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 1 }])
  })

  it("sees an event that was saved while it finished with its destination", async () => {
    let isLast = false
    const t = setup(
      {},
      {
        // Another server saves an event at the last moment, and stops before it can say so.
        onQuery: async (method, args) => {
          if (isLast && method === "updateMany" && JSON.stringify(args).includes('"update":{"nextSendTime":null}')) {
            isLast = false
            const [event] = await t.eventRows()
            const [delivery] = await t.deliveryRows()
            const eventId = crypto.randomUUID()
            await t.db.create({ model: "webhooks.event", data: { ...event, id: eventId } })
            const late = { id: crypto.randomUUID(), eventId, status: "pending", nextAttemptTime: new Date() }
            await t.db.create({ model: "webhooks.delivery", data: { ...delivery, ...late, attemptCount: 0 } })
          }
        }
      }
    )
    await add(t)
    await payLater(t, 1)
    isLast = true
    await t.run()
    await t.run()
    expect(isLast).toBe(false)
    expect(t.receivers.requests).toHaveLength(2)
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("takes over what a server that stopped had taken", async () => {
    const t = setup()
    await add(t)
    // The server is gone before the receiver answers.
    t.receivers.set(receiver, async () => new Promise(() => undefined))
    await t.app.emit(
      "invoice.paid",
      { invoice: { id: "1", orgId: "acme", paidAt: new Date() } },
      { waitUntil: () => undefined }
    )
    await eventually(() => expect(t.receivers.requests).toHaveLength(1))
    const next = setup({}, { beside: t })
    travel(59_000)
    await next.run()
    expect(next.receivers.requests).toEqual([])
    travel(1000)
    await next.run()
    expect(idsOf(next.receivers.requests)).toEqual(idsOf(t.receivers.requests))
    expect(await next.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 2 }])
  })

  it.each(["findMany", "updateMany"])(
    "stops giving up on what waits when somebody turns the destination on just before its %s",
    async (step) => {
      let isGivingUp = false
      const t = setup(
        {},
        {
          onQuery: async (method, [query]) => {
            if (isGivingUp && method === step && (query as { model: string }).model === "webhooks.delivery") {
              isGivingUp = false
              await t.api.update({ destinationId: destination.id, status: "enabled" }, t.as("alex"))
              await t.app.emit("invoice.paid", { invoice: { id: "new", orgId: "acme", paidAt: new Date() } })
            }
          }
        }
      )
      const { destination } = await add(t)
      await t.app.emit("invoice.paid", { invoice: { id: "old", orgId: "acme", paidAt: new Date() } })
      await t.api.update({ destinationId: destination.id, status: "disabled" }, t.as("alex"))
      isGivingUp = true
      await t.run()
      expect(isGivingUp).toBe(false)
      await t.run()
      expect(t.receivers.requests).toHaveLength(2)
      expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }, { status: "delivered" }])
    }
  )

  it("gives up on an event that makes the server stop each time", async () => {
    const options = { retryDelays: [60, 60] }
    const t = setup(options)
    await add(t)
    // Nothing here works after an answer, so the job makes each try.
    await t.app.emit("invoice.paid", { invoice: { id: "1", orgId: "acme", paidAt: new Date() } })
    for (const attemptCount of [1, 2, 3]) {
      // Each server is gone before the receiver answers.
      const stopping = setup(options, { beside: t })
      stopping.receivers.set(receiver, async () => new Promise(() => undefined))
      void stopping.run()
      await eventually(() => expect(stopping.receivers.requests).toHaveLength(1))
      expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount }])
      travel(minutes(1))
    }
    await t.run()
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ status: "failed", nextAttemptTime: null }])
    await t.run()
    expect(t.events("delivery.failed")).toMatchObject([{ data: { delivery: { status: "failed", lastAttempt: null } } }])
    expect(await t.destinationRows()).toMatchObject([{ status: "enabled", nextSendTime: null }])
  })

  it("sends again when it can't save how a try went", async () => {
    let isBroken = false
    const t = setup(
      {},
      {
        onQuery: (method, args) => {
          if (isBroken && method === "batchWith" && JSON.stringify(args).includes("webhooks.attempt")) {
            throw new Error("The database is away.")
          }
        }
      }
    )
    await add(t)
    isBroken = true
    await t.pay()
    expect(t.errors.map(String)).toEqual(["Error: The database is away."])
    isBroken = false
    await t.runFor(minutes(2))
    expect(t.receivers.requests).toHaveLength(2)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })

  it("goes on when one destination breaks", async () => {
    const t = setup(
      {},
      {
        onQuery: (method, args) => {
          if (method === "incrementOne" && JSON.stringify(args).includes(brokenId)) {
            throw new Error("This one is broken.")
          }
        }
      }
    )
    let brokenId = "nothing"
    await add(t)
    await add(t, { url: address("two") })
    await payLater(t, 1)
    brokenId = (await t.deliveryRows()).at(0)!.id
    await t.app.deliverEvents()
    expect(t.errors.map(String)).toEqual(["Error: This one is broken."])
    expect((await t.deliveryRows()).map(({ status }) => status).sort()).toEqual(["delivered", "pending"])
    brokenId = "nothing"
    await t.runFor(minutes(3))
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["delivered", "delivered"])
  })

  it("starts nothing new after half a minute, and goes on the next time", async () => {
    const t = setup({ maxConcurrentSends: 1 })
    await add(t)
    await payLater(t, 30)
    t.receivers.set(receiver, () => {
      travel(4000)
      return 200
    })
    await t.run()
    const sent = t.receivers.requests.length
    expect(sent).toBeGreaterThanOrEqual(7)
    expect(sent).toBeLessThanOrEqual(10)
    await t.runFor(minutes(5))
    expect(t.receivers.requests).toHaveLength(30)
  })

  it("lets others go first after a few seconds of one with much waiting", async () => {
    const t = setup({ maxConcurrentSends: 1 })
    await add(t)
    await payLater(t, 30)
    travel(1000)
    await add(t, { url: address("two"), userId: "gus" })
    await payLater(t, 1, "globex")
    t.receivers.set(receiver, () => {
      travel(2000)
      return 200
    })
    await t.run()
    const position = t.receivers.requests.findIndex(({ url }) => url === address("two"))
    expect(position).toBeGreaterThan(0)
    expect(position).toBeLessThan(6)
  })
})

describe("how many requests are open at the same time", () => {
  /** Receivers that answer when a test says so. */
  function hold(t: TestApp, urls: readonly string[]) {
    const latch = createLatch()
    urls.forEach((url) => t.receivers.set(url, async () => latch.opened.then(() => 200)))
    return latch
  }
  const tick = async () => new Promise((resolve) => setTimeout(resolve, 100))

  it("is at most `maxConcurrentSends` in the job, and three for one destination", async () => {
    const t = setup({ maxConcurrentSends: 8 })
    const urls = ["a", "b", "c", "d", "e"].map(address)
    for (const url of urls) {
      await add(t, { url })
    }
    await payLater(t, 10)
    const latch = hold(t, urls)
    const running = t.run()
    await eventually(() => expect(t.receivers.requests).toHaveLength(8))
    await tick()
    expect(t.receivers.requests).toHaveLength(8)
    expect(Math.max(...countOf(t.receivers.requests.map(({ url }) => url)).values())).toBe(3)
    latch.open()
    await running
    expect(t.receivers.requests).toHaveLength(50)
    expect(t.receivers.mostOpen).toBe(8)
  })

  it("is as many as fit, also when each destination has one event", async () => {
    const t = setup({ maxConcurrentSends: 6 })
    const urls = ["a", "b", "c", "d", "e", "f"].map(address)
    for (const url of urls) {
      await add(t, { url })
    }
    await payLater(t, 1)
    const latch = hold(t, urls)
    const started = Date.now()
    const running = t.run()
    try {
      await eventually(() => expect(t.receivers.requests).toHaveLength(6))
      // Polling for the receivers must leave the job's time budget intact.
      expect(Date.now()).toBe(started)
    } finally {
      latch.open()
      await running
    }
  })

  it("is at most half for destinations that are failing, so the others always have room", async () => {
    const t = setup({ maxConcurrentSends: 6, maxPerOrg: 40 })
    const dead = Array.from({ length: 20 }, (_, index) => address(`dead${index}`))
    for (const url of dead) {
      await add(t, { url })
      t.receivers.set(url, "unreachable")
    }
    await t.pay()
    await t.run()
    await t.runFor(minutes(20), minutes(5))
    travel(hours(2))
    await add(t, { url: address("fine"), userId: "gus" })
    await payLater(t, 5, "globex")
    t.receivers.requests.length = 0
    const latch = hold(t, dead)
    const running = t.run()
    await eventually(() => expect(t.receivers.to(address("fine"))).toHaveLength(5))
    await tick()
    expect(t.receivers.requests.filter(({ url }) => url.includes("dead"))).toHaveLength(3)
    latch.open()
    await running
  })

  it("is at most half for those that just started failing, which still get a few at a time", async () => {
    const t = setup({ maxConcurrentSends: 6 })
    const failing = ["a", "b", "c", "d"].map(address)
    for (const url of failing) {
      await add(t, { url })
      t.receivers.set(url, "unreachable")
    }
    await t.pay()
    await payLater(t, 5)
    t.receivers.requests.length = 0
    const latch = hold(t, failing)
    const running = t.run()
    await eventually(() => expect(t.receivers.requests).toHaveLength(3))
    await tick()
    expect(t.receivers.requests).toHaveLength(3)
    latch.open()
    await running
  })

  it("is at most `maxConcurrentSends` for first tries, with half for one destination", async () => {
    const t = setup({ maxConcurrentSends: 4 })
    await add(t)
    const latch = hold(t, [receiver])
    const pay = async () =>
      t.app.emit(
        "invoice.paid",
        { invoice: { id: "1", orgId: "acme", paidAt: new Date() } },
        { waitUntil: t.waitUntil }
      )
    for (let index = 0; index < 5; index += 1) {
      await pay()
    }
    await eventually(async () => expect(await t.deliveryRows()).toHaveLength(5))
    await eventually(() => expect(t.receivers.requests).toHaveLength(2))
    for (const url of ["a", "b", "c"].map(address)) {
      await add(t, { url })
      t.receivers.set(url, async () => latch.opened.then(() => 200))
    }
    await pay()
    await eventually(() => expect(t.receivers.requests).toHaveLength(4))
    await tick()
    expect(t.receivers.requests).toHaveLength(4)
    latch.open()
    await t.settle()
    // The others are for the job, and there's room again.
    await t.run()
    expect(t.receivers.requests).toHaveLength(9)
    await t.pay()
    expect(t.receivers.requests).toHaveLength(13)
  })

  it("frees the places of first tries whose server stopped them", async () => {
    const t = setup({ maxConcurrentSends: 2 })
    await add(t)
    t.receivers.set(receiver, async () => new Promise(() => undefined))
    const invoice = { id: "1", orgId: "acme", paidAt: new Date() }
    await t.app.emit("invoice.paid", { invoice }, { waitUntil: () => undefined })
    await eventually(() => expect(t.receivers.requests).toHaveLength(1))
    t.receivers.set(receiver, 200)
    await t.pay()
    expect(t.receivers.requests).toHaveLength(1)
    travel(minutes(1))
    await t.pay()
    expect(t.receivers.requests).toHaveLength(2)
  })
})

describe("a destination that waits for room", () => {
  /** Has a run in which the first destination takes all the room, does something, and lets the first one's answers come. */
  async function runWithout(room: { answer: () => number; meanwhile: (t: TestApp, second: string) => unknown }) {
    let second: string | null = null
    const isFull = createLatch()
    const t = setup(
      { maxConcurrentSends: 3 },
      {
        // They get their turns at the same time, and whichever comes first gets the room.
        onQuery: async (method, args) => {
          if (second && method === "updateMany" && JSON.stringify(args).includes(second)) {
            await isFull.opened
          }
        }
      }
    )
    await add(t)
    await payLater(t, 3)
    travel(1000)
    const { destination } = await add(t, { url: address("two"), userId: "gus" })
    await payLater(t, 1, "globex")
    second = destination.id
    const latch = createLatch()
    t.receivers.set(receiver, async () => {
      // The first destination reserves the whole batch before starting any send. Let the other
      // destination claim its turn as soon as we know the gate is full.
      isFull.open()
      await latch.opened
      return room.answer()
    })
    const run = t.run()
    try {
      await isFull.opened
      await eventually(async () => {
        const two = (await t.destinationRows()).find(({ id }) => id === second)
        expect(Number(two?.nextSendTime)).toBeGreaterThan(Date.now())
      })
      await room.meanwhile(t, second)
    } finally {
      latch.open()
      await run
    }
    expect(t.receivers.to(receiver)).toHaveLength(3)
    return t
  }

  it.each([
    { when: "its half a minute is over", passed: 31_000, answer: () => 200 },
    {
      when: "the platform allows no more requests",
      passed: 0,
      answer: () => {
        throw new SendError("NOT_SENT")
      }
    }
  ])("gets nothing from a run once $when", async ({ passed, answer }) => {
    const t = await runWithout({ answer, meanwhile: () => travel(passed) })
    expect(t.receivers.to(address("two"))).toEqual([])
    t.receivers.set(receiver, 200)
    await t.runFor(minutes(2))
    expect(t.receivers.to(address("two"))).toHaveLength(1)
  })

  it("gets nothing once somebody has paused it", async () => {
    const t = await runWithout({
      answer: () => 200,
      meanwhile: async ({ api, as }, destinationId) => api.update({ destinationId, status: "paused" }, as("gus"))
    })
    await t.runFor(minutes(2))
    expect(t.receivers.to(address("two"))).toEqual([])
  })

  it("gets it at its new address", async () => {
    const t = await runWithout({
      answer: () => 200,
      meanwhile: async ({ api, as }, destinationId) => api.update({ destinationId, url: address("new") }, as("gus"))
    })
    await t.runFor(minutes(2))
    expect(t.receivers.to(address("two"))).toEqual([])
    expect(t.receivers.to(address("new"))).toHaveLength(1)
  })
})

describe("a platform that allows no more requests", () => {
  it("ends the run, and nothing counts as a try", async () => {
    let left = 4
    const receivers = createReceivers()
    const send: SendWebhook = async (request) => {
      if (left === 0) {
        throw new SendError("NOT_SENT")
      }
      left -= 1
      return receivers.send(request)
    }
    const t = setup({ send })
    await add(t)
    await payLater(t, 10)
    await t.run()
    expect(receivers.requests).toHaveLength(4)
    const waiting = (await t.deliveryRows()).filter(({ status }) => status === "pending")
    expect(waiting).toHaveLength(6)
    expect(waiting.every(({ attemptCount }) => attemptCount === 0)).toBe(true)
    expect(await t.destinationRows()).toMatchObject([{ status: "enabled", failingSince: null }])
    left = 100
    await t.runFor(minutes(2))
    expect(receivers.requests).toHaveLength(10)
    expect(await t.attemptRows()).toHaveLength(10)
  })
})

describe("what's kept of each try", () => {
  it("is when, how long, and what came back or why nothing did", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, () => {
      travel(120)
      return { statusCode: 500, body: `${"é".repeat(600)}\0` }
    })
    const began = new Date()
    await t.pay()
    expect(await t.attemptRows()).toMatchObject([
      { startTime: began, durationMs: 120, statusCode: 500, error: null, responseBody: "é".repeat(512) }
    ])
  })

  it("says when an address was blocked, without a request", async () => {
    const t = setup({ allowLocalAddresses: true })
    await add(t, { url: "http://localhost:3000/" })
    const strict = setup({}, { beside: t })
    await strict.pay()
    expect(strict.receivers.requests).toEqual([])
    expect(await strict.attemptRows()).toMatchObject([{ statusCode: null, error: "BLOCKED_ADDRESS" }])
  })
})

describe("the log", () => {
  /** Saves events that are a day too old. */
  async function fillWithOld(t: TestApp, count: number) {
    const old = new Date(Date.now() - hours(24 * 31))
    const data = Array.from({ length: count }, (_, index) => ({
      id: `event_${index}`,
      type: "invoice.paid",
      orgId: "acme",
      author: null,
      data: null,
      timestamp: old,
      createdAt: old
    }))
    for (let index = 0; index < data.length; index += 50) {
      await t.db.createMany({ model: "webhooks.event", data: data.slice(index, index + 50) })
    }
  }

  it("is deleted after `retentionDays`, with what still waits", async () => {
    const t = setup({ retentionDays: 4 })
    const { destination } = await add(t)
    await t.pay()
    await t.api.update({ destinationId: destination.id, status: "paused" }, t.as("alex"))
    await t.pay()
    await t.runFor(hours(95), hours(5))
    expect(await t.eventRows()).toHaveLength(2)
    travel(hours(2))
    await t.pay()
    await t.run()
    expect(await t.eventRows()).toHaveLength(1)
    expect(await t.deliveryRows()).toHaveLength(1)
    expect(await t.attemptRows()).toHaveLength(0)
  })

  it("is deleted a part at a time", async () => {
    const t = setup()
    await fillWithOld(t, 2150)
    await t.run()
    expect(await t.db.count({ model: "webhooks.event" })).toBe(150)
    await t.run()
    expect(await t.db.count({ model: "webhooks.event" })).toBe(0)
  })

  it("leaves the rest for the next run after half a minute", async () => {
    const t = setup(
      {},
      {
        onQuery: (method, [query]) => {
          if (method === "deleteMany" && (query as { model: string }).model === "webhooks.event") {
            travel(20_000)
          }
        }
      }
    )
    await fillWithOld(t, 350)
    await t.run()
    expect(await t.db.count({ model: "webhooks.event" })).toBe(150)
    await t.run()
    expect(await t.db.count({ model: "webhooks.event" })).toBe(0)
  })
})
