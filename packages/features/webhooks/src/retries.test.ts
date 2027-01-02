import { describe, expect, it, vi } from "vite-plus/test"
import { add, days, hours, minutes, receiver, setup, start, stopTheClock, travel, type TestApp } from "../test/app"
import { createLatch } from "../test/receivers"

stopTheClock()

const seconds = (count: number) => count * 1000
/** When each request to the receiver was made, in seconds after the first. */
const timesOf = (t: Pick<TestApp, "receivers">) => {
  const times = t.receivers.requests.map(({ headers }) => Number(headers["Webhook-Timestamp"]))
  return times.map((time) => time - times[0]!)
}
const only = async (t: Pick<TestApp, "destinationRows">) => (await t.destinationRows())[0]!

describe("an event that's refused while others are accepted", () => {
  it("is tried 8 times over 3 days, and then given up on alone", async () => {
    const t = setup()
    const { destination } = await add(t)
    // One order that the receiver's own code trips over, and others that are fine.
    t.receivers.set(receiver, ({ event }) =>
      (event.data as { invoice: { id: string } }).invoice.id === "bad" ? 500 : 200
    )
    await t.pay({ id: "bad" })
    const requests = () => t.receivers.requests.filter(({ body }) => body.includes('"bad"'))
    const waits = [30, 300, 3600, 10_800, 28_800, 86_400, 129_600]
    for (const [index, wait] of waits.entries()) {
      expect(await t.deliveryRows()).toContainEqual(
        expect.objectContaining({
          status: "pending",
          attemptCount: index + 1,
          nextAttemptTime: new Date(Date.now() + seconds(wait))
        })
      )
      await t.pay()
      travel(seconds(wait) - 1)
      await t.run()
      expect(requests()).toHaveLength(index + 1)
      travel(1)
      await t.run()
      expect(requests()).toHaveLength(index + 2)
    }
    const failed = (await t.deliveryRows()).filter(({ status }) => status === "failed")
    expect(failed).toMatchObject([{ attemptCount: 8, nextAttemptTime: null }])
    expect(await only(t)).toMatchObject({ status: "enabled", failingSince: null, warnedAt: null })
    expect(t.events().map(({ type }) => type)).toEqual(["destination.created", "delivery.failed"])
    expect(t.events("delivery.failed")).toMatchObject([
      {
        author: null,
        actor: null,
        data: {
          destination: { id: destination.id, status: "enabled" },
          delivery: {
            id: failed[0]!.id,
            destinationId: destination.id,
            event: { id: failed[0]!.eventId, type: "invoice.paid", timestamp: start.toISOString() },
            status: "failed",
            nextAttemptTime: null,
            lastAttempt: {
              status: "failed",
              startTime: new Date().toISOString(),
              durationMs: 0,
              statusCode: 500,
              error: null
            },
            createdAt: start.toISOString()
          }
        }
      }
    ])
    expect(t.errors).toEqual([])
  })

  it("is given up on alone too when it's the only one there is", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    await t.runFor(days(3) + hours(2), minutes(20))
    expect(await t.deliveryRows()).toMatchObject([{ status: "failed", attemptCount: 8 }])
    expect(await only(t)).toMatchObject({ status: "enabled", failingSince: null, warnedAt: null, nextSendTime: null })
    expect(t.events("destination.paused")).toEqual([])
    expect(t.events("delivery.failed")).toHaveLength(1)
  })

  it("doesn't make its receiver count as down when another gets through at the same moment", async () => {
    const t = setup()
    await add(t)
    const answer = createLatch()
    t.receivers.set(receiver, async ({ event }) => {
      if ((event.data as { invoice: { id: string } }).invoice.id === "bad") {
        return 500
      }
      await answer.opened
      return 200
    })
    const fine = t.pay({ id: "fine" })
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(1), { timeout: 20_000 })
    const bad = { id: "bad", orgId: "acme", paidAt: new Date() }
    await t.app.emit("invoice.paid", { invoice: bad }, { waitUntil: t.waitUntil })
    await vi.waitFor(async () => expect((await only(t)).failingSince).not.toBeNull(), { timeout: 20_000 })
    answer.open()
    await fine
    expect(await only(t)).toMatchObject({ failingSince: null })
  })

  it("waits up to a tenth longer, so not everything comes back in the same second", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5)
    const t = setup()
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    expect(await t.deliveryRows()).toMatchObject([{ nextAttemptTime: new Date(Date.now() + seconds(31.5)) }])
  })

  it.each([
    [10, 30],
    [90, 90],
    [86_400, 86_400],
    [10_000_000, 86_400],
    [Number.POSITIVE_INFINITY, 30]
  ])("waits at least as long as the receiver asks, up to a day: %o seconds", async (retryAfter, wait) => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, () => ({ statusCode: 429, retryAfter }))
    await t.pay()
    expect(await t.deliveryRows()).toMatchObject([{ nextAttemptTime: new Date(Date.now() + seconds(wait)) }])
  })

  it("waits less than the receiver asks when its event would be deleted before the last try", async () => {
    const t = setup({ retryDelays: [30, 30], retentionDays: 1, pauseAfterDays: false })
    await add(t)
    t.receivers.set(receiver, () => ({ statusCode: 429, retryAfter: 86_400 }))
    await t.pay()
    await t.runFor(days(1), minutes(10))
    expect(t.receivers.requests).toHaveLength(3)
    expect(t.events("delivery.failed")).toHaveLength(1)
  })

  it.each([
    [199],
    [300],
    [302],
    [304],
    [400],
    [401],
    [404],
    [429],
    [500],
    [503],
    ["unreachable"],
    ["timeout"]
  ] as const)("is tried again after %o", async (behavior) => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, behavior)
    await t.pay()
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending" }])
    const error = { unreachable: "UNREACHABLE", timeout: "TIMEOUT" }[behavior as "timeout"] ?? null
    expect(await t.attemptRows()).toMatchObject([{ statusCode: typeof behavior === "number" ? behavior : null, error }])
    travel(seconds(30))
    t.receivers.set(receiver, 204)
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })
})

describe("a receiver that's down", () => {
  it("gets one event at a time, and everything once it's back", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 5; index += 1) {
      await t.pay()
    }
    await t.runFor(minutes(6))
    t.receivers.requests.length = 0
    // New ones wait too, without a try of their own.
    for (let index = 0; index < 20; index += 1) {
      await t.pay()
    }
    expect(t.receivers.requests).toEqual([])
    await t.runFor(minutes(10))
    expect(t.receivers.requests.length).toBeGreaterThanOrEqual(3)
    expect(t.receivers.requests.length).toBeLessThanOrEqual(10)

    t.receivers.set(receiver, 200)
    t.receivers.requests.length = 0
    await t.runFor(minutes(10))
    expect(t.receivers.requests).toHaveLength(25)
    expect((await t.deliveryRows()).every(({ status }) => status === "delivered")).toBe(true)
    expect(await only(t)).toMatchObject({ failingSince: null, warnedAt: null, nextSendTime: null })
  })

  it("is asked less often the longer it's down, and never more than every 10 minutes less", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 40; index += 1) {
      await t.pay()
    }
    await t.runFor(hours(3), minutes(5))
    await t.runFor(hours(1))
    const times = timesOf(t).filter((time) => time > 3 * 3600)
    const gaps = times.slice(1).map((time, index) => time - times[index]!)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(540)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(660)
  })

  it("is something the app hears of after an hour, once", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 10; index += 1) {
      await t.pay()
    }
    await t.runFor(minutes(55))
    expect(t.events("destination.failing")).toEqual([])
    await t.runFor(hours(3), minutes(5))
    expect(t.events("destination.failing")).toMatchObject([
      {
        author: null,
        data: { destination: { id: destination.id, status: "enabled", failingSince: start.toISOString() } }
      }
    ])
    // It's told again once it was back in between.
    t.receivers.set(receiver, 200)
    await t.runFor(minutes(30), minutes(5))
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 10; index += 1) {
      await t.pay()
    }
    await t.runFor(hours(3), minutes(5))
    expect(t.events("destination.failing")).toHaveLength(2)
  })

  it("is paused after 3 days, and everything still waits when it's turned on", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 5; index += 1) {
      await t.pay()
    }
    await t.runFor(days(3) - minutes(20), minutes(20))
    expect(await only(t)).toMatchObject({ status: "enabled" })
    await t.runFor(hours(1), minutes(20))
    expect(await only(t)).toMatchObject({ status: "paused", statusReason: "failing", nextSendTime: null })
    expect(t.events("destination.paused")).toMatchObject([
      { author: null, data: { destination: { id: destination.id, status: "paused", statusReason: "failing" } } }
    ])
    expect(t.events("delivery.failed")).toEqual([])
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(Array.from({ length: 5 }, () => "pending"))

    t.receivers.requests.length = 0
    await t.pay()
    await t.runFor(hours(2), minutes(20))
    expect(t.receivers.requests).toEqual([])

    t.receivers.set(receiver, 200)
    const { destination: on } = await t.api.update({ destinationId: destination.id, status: "enabled" }, t.as("alex"))
    expect(on).toMatchObject({ status: "enabled", statusReason: null, failingSince: null })
    await t.run()
    expect(t.receivers.requests).toHaveLength(6)
    expect((await t.deliveryRows()).every(({ status }) => status === "delivered")).toBe(true)
  })

  it("can have the app say that it's never paused, and then each event runs out of tries", async () => {
    const t = setup({ pauseAfterDays: false, retryDelays: [30, 60] })
    await add(t)
    t.receivers.set(receiver, "unreachable")
    await t.pay()
    await t.pay()
    await t.runFor(hours(1))
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["failed", "failed"])
    expect(await only(t)).toMatchObject({ status: "enabled" })
    expect(t.events("delivery.failed")).toHaveLength(2)
  })

  it("gets all tries again after it's turned on", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    await t.runFor(minutes(10))
    expect((await t.deliveryRows())[0]!.attemptCount).toBeGreaterThan(1)
    const set = async (status: "paused" | "enabled") =>
      t.api.update({ destinationId: destination.id, status }, t.as("alex"))
    await set("paused")
    await set("enabled")
    expect(await t.deliveryRows()).toMatchObject([{ attemptCount: 0, nextAttemptTime: new Date() }])
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([
      { attemptCount: 1, nextAttemptTime: new Date(Date.now() + seconds(30)) }
    ])
  })
})

describe("a receiver that says it's gone", () => {
  it("is disabled at once, and what waits is given up on", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    await t.pay()
    t.receivers.set(receiver, 410)
    await t.pay()
    expect(await only(t)).toMatchObject({ status: "disabled", statusReason: "gone" })
    await t.run()
    expect(t.events("destination.disabled")).toMatchObject([
      { author: null, data: { destination: { id: destination.id, status: "disabled", statusReason: "gone" } } }
    ])
    expect((await t.deliveryRows()).map(({ status }) => status)).toEqual(["failed", "failed", "failed"])
    expect(t.events("delivery.failed")).toEqual([])
    await t.runFor(hours(1), minutes(10))
    await t.pay()
    expect(t.receivers.requests).toHaveLength(3)
  })

  it("is still told when the server stops right as it's disabled", async () => {
    let stops = false
    let isBack = false
    const t = setup(
      {},
      {
        // The write that disables it goes through, and nothing the server does after that.
        onQuery: async (method, args) => {
          if (isBack) {
            return
          }
          if (stops && (await only(t)).status === "disabled") {
            throw new Error("The server stopped")
          }
          stops ||= JSON.stringify([method, args]).includes('"disabled"')
        }
      }
    )
    await add(t)
    t.receivers.set(receiver, 410)
    await t.pay().catch(() => undefined)
    isBack = true
    await t.runFor(minutes(5))
    expect(await only(t)).toMatchObject({ status: "disabled" })
    expect(t.events("destination.disabled")).toHaveLength(1)
  })

  it("says so once, however many hear it at the same time", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, 410)
    const invoice = { id: "invoice", orgId: "acme", paidAt: new Date() }
    await Promise.all(
      Array.from({ length: 5 }, async () => t.app.emit("invoice.paid", { invoice }, { waitUntil: t.waitUntil }))
    )
    await t.settle()
    await t.run()
    expect(t.events("destination.disabled")).toHaveLength(1)
    expect((await t.deliveryRows()).every(({ status }) => status === "failed")).toBe(true)
  })
})

describe("a new address", () => {
  const moved = "https://new.example.com/"

  it("gets what waits right away, with all its tries", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, "unreachable")
    await t.pay()
    await t.runFor(hours(2), minutes(5))
    await t.api.update({ destinationId: destination.id, url: moved }, t.as("alex"))
    expect(await only(t)).toMatchObject({ failingSince: null, warnedAt: null })
    t.receivers.set(moved, 500)
    await t.run()
    expect(t.receivers.to(moved)).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ attemptCount: 1 }])
  })

  it("is only kept while the destination is paused", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.api.update({ destinationId: destination.id, status: "paused" }, t.as("alex"))
    await t.pay()
    await t.api.update({ destinationId: destination.id, url: moved }, t.as("alex"))
    await t.run()
    expect(t.receivers.requests).toEqual([])
    expect(await only(t)).toMatchObject({ status: "paused", url: moved, nextSendTime: null })
  })

  it("still gets an event whose last try is refused late by the old one", async () => {
    const t = setup({ retryDelays: [30] })
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    travel(seconds(30))
    const answer = createLatch()
    t.receivers.set(receiver, async () => {
      await answer.opened
      return 500
    })
    const running = t.run()
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(2), { timeout: 20_000 })
    await t.api.update({ destinationId: destination.id, url: moved }, t.as("alex"))
    answer.open()
    await running
    expect(t.events("delivery.failed")).toEqual([])
    expect(t.receivers.requests.map(({ url }) => url)).toEqual([receiver, receiver, moved])
    // The retry and the send to the new address start at the same instant on the test clock.
    const [initial, ...retries] = await t.attemptRows()
    expect(initial?.statusCode).toBe(500)
    expect(retries.map(({ statusCode }) => statusCode).sort()).toEqual([200, 500])
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })

  it("isn't turned off by a late answer of the old one", async () => {
    const t = setup()
    const { destination } = await add(t)
    const answer = createLatch()
    t.receivers.set(receiver, async () => {
      await answer.opened
      return 410
    })
    const paying = t.pay()
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(1), { timeout: 20_000 })
    await t.api.update({ destinationId: destination.id, url: moved }, t.as("alex"))
    answer.open()
    await paying
    expect(await only(t)).toMatchObject({ status: "enabled", statusReason: null, failingSince: null })
    expect(t.events("destination.disabled")).toEqual([])
    await t.runFor(minutes(2))
    expect(t.receivers.to(moved)).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })
})
