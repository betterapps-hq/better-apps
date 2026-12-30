import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import {
  createBetterApps,
  defineEvent,
  defineFeature,
  eventModel,
  localIdentity,
  setupFeature,
  type BetterAppsFeature,
  type ErrorContext
} from "./index.js"

function setup<const Features extends readonly BetterAppsFeature[]>(features: Features) {
  const memory = memoryDatabase()
  const onError = vi.fn<(error: unknown, context: ErrorContext) => void>()
  const app = createBetterApps({ database: memory.database, identity: localIdentity(), features, onError })
  return { app, memory, onError }
}

const own = setupFeature({ events: { "retry.done": defineEvent<{ part: number }>() } })

afterEach(() => void vi.useRealTimers())

describe("a feature's scheduled work", () => {
  it("is done in each run, after the events, and also when nobody listens to any", async () => {
    const order: string[] = []
    const scheduled = () => void order.push("scheduled")
    await setup([defineFeature({ id: "retries", scheduled })]).app.deliverEvents()
    expect(order).toEqual(["scheduled"])

    const { app } = setup([
      own.defineFeature({
        id: "retries",
        actions: {
          start: own.defineAction({
            serverOnly: true,
            handler: ({ emit }) => emit("retry.done", { part: 0 }, { later: true })
          })
        },
        on: { retries: { "retry.done": () => void order.push("event") } },
        scheduled
      })
    ])
    await app.api.retries.start()
    await app.deliverEvents()
    expect(order).toEqual(["scheduled", "event", "scheduled"])
  })

  it("is left out with `scheduled: false`, while the events still go out", async () => {
    const scheduled = vi.fn<() => void>()
    const received: unknown[] = []
    const { app, memory } = setup([
      own.defineFeature({
        id: "retries",
        actions: {
          start: own.defineAction({
            serverOnly: true,
            handler: ({ emit }) => emit("retry.done", { part: 0 }, { later: true })
          })
        },
        on: { retries: { "retry.done": ({ data }) => void received.push(data) } },
        scheduled
      })
    ])
    await app.api.retries.start()
    expect(await app.deliverEvents({ scheduled: false })).toEqual({ delivered: 1, failed: 0 })
    expect([received, memory.tables.get(eventModel)]).toEqual([[{ part: 0 }], []])
    expect(scheduled).not.toHaveBeenCalled()
  })

  it("goes on in the same run while there's more, after the events of each part were handled", async () => {
    const order: string[] = []
    let part = 0
    const { app } = setup([
      own.defineFeature({
        id: "retries",
        on: { retries: { "retry.done": ({ data }) => void order.push(`handled ${(data as { part: number }).part}`) } },
        scheduled: ({ emit }) => {
          part += 1
          order.push(`part ${part}`)
          emit("retry.done", { part })
          return { hasMore: part < 3 }
        }
      })
    ])
    expect(await app.deliverEvents()).toEqual({ delivered: 3, failed: 0 })
    expect(order).toEqual(["part 1", "handled 1", "part 2", "handled 2", "part 3", "handled 3"])
  })

  it("starts nothing new 30 seconds after it started", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
    const parts: { startedAt: string; canStart: boolean[] }[] = []
    const { app } = setup([
      defineFeature({
        id: "retries",
        scheduled: ({ canStart }) => {
          const startedAt = new Date().toISOString()
          const before = canStart()
          vi.setSystemTime(Date.now() + 20_000)
          parts.push({ startedAt, canStart: [before, canStart()] })
          return { hasMore: true }
        }
      })
    ])
    await app.deliverEvents()
    expect(parts).toEqual([
      { startedAt: "2026-01-01T00:00:00.000Z", canStart: [true, true] },
      { startedAt: "2026-01-01T00:00:20.000Z", canStart: [true, false] }
    ])
  })

  it("starts nothing new when handling the events of a part takes too long", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
    const scheduled = vi.fn<(part: number) => void>()
    const { app } = setup([
      own.defineFeature({
        id: "retries",
        on: { retries: { "retry.done": () => void vi.setSystemTime(Date.now() + 40_000) } },
        scheduled: ({ emit }) => {
          scheduled(scheduled.mock.calls.length + 1)
          emit("retry.done", { part: 1 })
          return { hasMore: scheduled.mock.calls.length < 3 }
        }
      })
    ])
    await app.deliverEvents()
    expect(scheduled.mock.calls).toEqual([[1]])
  })

  it("runs next to that of other features, so one that waits or fails doesn't hold them up", async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const failure = new Error("Can't read the queue")
    const { app, onError } = setup([
      defineFeature({ id: "slow", scheduled: () => held }),
      defineFeature({
        id: "failing",
        scheduled: async () => {
          throw failure
        }
      }),
      // The first one can only finish after this one ran.
      defineFeature({ id: "quick", scheduled: () => release() })
    ])
    expect(await app.deliverEvents()).toEqual({ delivered: 0, failed: 0 })
    expect(onError.mock.calls).toEqual([[failure, { feature: "failing" }]])
  })

  it("delivers the events saved before it failed, and reports an error it recovered from", async () => {
    const received: unknown[] = []
    const failure = new Error("Stopped halfway")
    const recovered = new Error("One of many")
    const { app, onError } = setup([
      own.defineFeature({
        id: "retries",
        on: { retries: { "retry.done": ({ data }) => void received.push(data) } },
        scheduled: async ({ db, emit, reportError }) => {
          reportError(recovered)
          emit("retry.done", { part: 1 })
          await db.batch([])
          emit("retry.done", { part: 2 })
          throw failure
        }
      })
    ])
    expect(await app.deliverEvents()).toEqual({ delivered: 1, failed: 0 })
    expect(received).toEqual([{ part: 1 }])
    expect(onError.mock.calls).toEqual([
      [recovered, { feature: "retries" }],
      [failure, { feature: "retries" }]
    ])
  })

  it("types its answer and what it emits", () => {
    own.defineFeature({
      id: "retries",
      scheduled: async ({ emit, canStart }) => {
        expectTypeOf(canStart).returns.toEqualTypeOf<boolean>()
        // @ts-expect-error -- `part` is a number.
        emit("retry.done", { part: "one" })
        return { hasMore: false }
      }
    })
    // @ts-expect-error -- It says whether there's more, not how much.
    defineFeature({ id: "retries", scheduled: () => ({ hasMore: 3 }) })
  })
})
