// What a destination still has to get, and that it gets it as soon as somebody turns it on.
import { describe, expect, it } from "vite-plus/test"
import { add, minutes, receiver, setup, start, stopTheClock, travel } from "../test/app.js"
import { createLatch } from "../test/receivers.js"

stopTheClock()

const other = "https://other.example.com/hooks"

describe("the counts of a destination", () => {
  it("say what waits, until when, and what failed", async () => {
    const t = setup({ retryDelays: [600] })
    const { destination } = await add(t)
    const { destination: quiet } = await add(t, { url: other })
    const read = async (destinationId = destination.id) => {
      const { destination: got } = await t.api.get({ destinationId }, t.as("alex"))
      const { destinations } = await t.api.list({}, t.as("alex"))
      expect(destinations.find(({ id }) => id === destinationId)).toEqual(got)
      const { pendingCount, failedCount, nextAttemptTime } = got
      return { pendingCount, failedCount, nextAttemptTime }
    }
    const nothing = { pendingCount: 0, failedCount: 0, nextAttemptTime: null }
    await t.pay()
    expect(await read()).toEqual(nothing)

    t.receivers.set(receiver, 500)
    await t.pay()
    await t.pay()
    const next = new Date(start.getTime() + 600_000)
    expect(await read()).toEqual({ pendingCount: 2, failedCount: 0, nextAttemptTime: next })
    travel(minutes(10))
    await t.run()
    // It's down by now, so the other one waits for the destination's own time, which is a minute later.
    const later = new Date(start.getTime() + minutes(11))
    expect(await read()).toEqual({ pendingCount: 1, failedCount: 1, nextAttemptTime: later })
    await t.runFor(minutes(2))
    expect(await read()).toEqual({ ...nothing, failedCount: 2 })
    // A test isn't something that the destination misses.
    await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    expect(await read()).toEqual({ ...nothing, failedCount: 2 })
    expect(await read(quiet.id)).toEqual(nothing)

    t.receivers.set(receiver, 200)
    const { deliveries } = await t.api.listDeliveries(
      { destinationId: destination.id, status: ["failed"] },
      t.as("alex")
    )
    await t.api.resend({ deliveryId: deliveries.find(({ event }) => !event.isTest)!.id }, t.as("alex"))
    expect(await read()).toEqual({ ...nothing, failedCount: 1 })
  })

  it("come with the answer to a change, and no next try while it's paused", async () => {
    const t = setup()
    const { destination } = await add(t)
    const paused = await t.api.update({ destinationId: destination.id, status: "paused" }, t.as("alex"))
    expect(paused.destination).toMatchObject({ pendingCount: 0, nextAttemptTime: null })
    await t.pay()
    const { destination: waiting } = await t.api.get({ destinationId: destination.id }, t.as("alex"))
    expect(waiting).toMatchObject({ pendingCount: 1, failedCount: 0, nextAttemptTime: null })
    const { destination: same } = await t.api.update({ destinationId: destination.id, status: "paused" }, t.as("alex"))
    expect(same).toEqual(waiting)
    const { destination: on } = await t.api.update({ destinationId: destination.id, status: "enabled" }, t.as("alex"))
    expect(on).toMatchObject({ pendingCount: 1, nextAttemptTime: start })
    // The app hears of the change, and has no use for how many wait at that moment.
    await t.run()
    expect(
      Object.keys((t.events("destination.updated")[0]!.data as { destination: object }).destination)
    ).not.toContain("pendingCount")
  })
})

describe("a destination that's turned on", () => {
  const waiting = async (count: number) => {
    const t = setup()
    const { destination } = await add(t)
    const { id: destinationId } = destination
    await t.api.update({ destinationId, status: "paused" }, t.as("alex"))
    for (let index = 0; index < count; index += 1) {
      await t.pay()
    }
    expect(t.receivers.requests).toEqual([])
    return { t, destinationId, options: { ...t.as("alex"), waitUntil: t.waitUntil } }
  }

  it("gets what waits right away, without a run, and after whoever did it has the answer", async () => {
    const { t, destinationId, options } = await waiting(4)
    const answer = createLatch()
    t.receivers.set(receiver, async () => answer.opened.then(() => 200))
    const { destination } = await t.api.update({ destinationId, status: "enabled" }, options)
    expect(destination).toMatchObject({ status: "enabled", pendingCount: 4 })
    answer.open()
    await t.settle()
    expect(t.receivers.requests).toHaveLength(4)
    expect(await t.deliveryRows()).toMatchObject(Array(4).fill({ status: "delivered", attemptCount: 1 }))
    expect(await t.destinationRows()).toMatchObject([{ nextSendTime: null, failingSince: null }])
    await t.run()
    expect(t.receivers.requests).toHaveLength(4)
    expect(t.errors).toEqual([])
  })

  it("gets it at its new address too", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    await t.api.update({ destinationId: destination.id, url: other }, { ...t.as("alex"), waitUntil: t.waitUntil })
    await t.settle()
    expect(t.receivers.to(other)).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
  })

  it("keeps the rest for a run when it still doesn't answer", async () => {
    const { t, destinationId, options } = await waiting(3)
    t.receivers.set(receiver, 503)
    await t.api.update({ destinationId, status: "enabled" }, options)
    await t.settle()
    expect(t.receivers.requests).toHaveLength(1)
    t.receivers.set(receiver, 200)
    await t.runFor(minutes(3))
    expect(await t.deliveryRows()).toMatchObject(Array(3).fill({ status: "delivered" }))
    expect(t.errors).toEqual([])
  })

  it("is asked for nothing more when nothing waits, or when only its description changes", async () => {
    const { t, destinationId, options } = await waiting(0)
    await t.api.update({ destinationId, status: "enabled" }, options)
    await t.settle()
    t.receivers.set(receiver, 500)
    await t.pay()
    await t.api.update({ destinationId, description: "Shop" }, options)
    await t.settle()
    expect(t.receivers.requests).toHaveLength(1)
  })
})
