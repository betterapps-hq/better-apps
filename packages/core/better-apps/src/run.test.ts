import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import {
  createBetterApps,
  defineEvent,
  defineFeature,
  eventModel,
  localIdentity,
  setupFeature,
  type BetterAppsFeature,
  type DatabaseLimits
} from "./index.js"

/** Counts what an app asks of its database, whoever asks. */
function countQueries(memory: ReturnType<typeof memoryDatabase>) {
  const queries = { made: 0 }
  return {
    queries,
    database: (options: Parameters<typeof memory.database>[0]) =>
      new Proxy(memory.database(options), {
        get: (adapter, key) => {
          const value: unknown = Reflect.get(adapter, key)
          return typeof value === "function"
            ? (...input: unknown[]): unknown => {
                queries.made += 1
                return Reflect.apply(value, adapter, input)
              }
            : value
        }
      })
  }
}

function setup<const Features extends readonly BetterAppsFeature[]>(features: Features, limits?: DatabaseLimits) {
  const memory = memoryDatabase(limits)
  const { database, queries } = countQueries(memory)
  const app = createBetterApps({
    database,
    identity: localIdentity({ id: "sam", name: "Sam" }),
    subjects: { note: { canView: () => true } },
    features
  })
  return { app, queries, waiting: () => memory.tables.get(eventModel)?.length ?? 0 }
}

const own = setupFeature({ events: { "note.added": defineEvent<{ index: number }>() } })

/** A feature whose call leaves as many events as it's asked to, and what handles them. */
const notes = (handle: NonNullable<BetterAppsFeature["on"]>[string]) =>
  own.defineFeature({
    id: "notes",
    actions: {
      add: own.defineAction({
        serverOnly: true,
        handler: ({ emit }) => {
          for (let index = 0; index < 20; index += 1) {
            emit("note.added", { index }, { later: true })
          }
        }
      })
    },
    on: { notes: handle }
  })

afterEach(() => void vi.useRealTimers())

describe("a database that limits the queries of a request", () => {
  it("gets half of them for new work, and the next run goes on with the rest", async () => {
    const handled: number[] = []
    const { app, queries, waiting } = setup(
      [notes({ "note.added": ({ data }) => void handled.push((data as { index: number }).index) })],
      { queriesPerRequest: 20 }
    )
    await app.api.notes.add()
    let runs = 0
    while (waiting() > 0) {
      queries.made = 0
      await app.deliverEvents()
      expect(queries.made).toBeLessThanOrEqual(12)
      runs += 1
    }
    expect([...handled].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, index) => index))
    // One query finds the events, and each takes one to claim it and one to remove it.
    expect(runs).toBe(4)
  })

  it("counts what the call before the events made, and leaves those for the next run", async () => {
    const handle = vi.fn<() => void>()
    const feature = own.defineFeature({
      id: "notes",
      actions: {
        add: own.defineAction({
          serverOnly: true,
          handler: async ({ db, emit }) => {
            await Promise.all(Array.from({ length: 10 }, async () => db.count({ model: "notes.note" })))
            emit("note.added", { index: 0 })
          }
        })
      },
      on: { notes: { "note.added": handle } }
    })
    const { app } = setup([feature], { queriesPerRequest: 20 })
    await app.api.notes.add()
    expect(handle).not.toHaveBeenCalled()
    await app.deliverEvents()
    expect(handle).toHaveBeenCalledOnce()
  })

  it("counts what's asked of the sign-in provider and of the app's records too", async () => {
    const parts: number[] = []
    const { app } = setup(
      [
        defineFeature({
          id: "retries",
          scheduled: async ({ identity, subjects }) => {
            parts.push(parts.length)
            await identity.getUsers?.(["sam"])
            await subjects.getOrgId({ subjectType: "note", subjectId: "1" }, null)
            return { hasMore: true }
          }
        })
      ],
      { queriesPerRequest: 12 }
    )
    await app.deliverEvents()
    expect(parts).toEqual([0, 1, 2])
  })

  it("lets every feature do one part of its scheduled work, however much the events took", async () => {
    const done: string[] = []
    const part = (id: string) =>
      defineFeature({
        id,
        scheduled: ({ canStart }) => {
          done.push(`${id} ${canStart()}`)
          return { hasMore: true }
        }
      })
    const { app } = setup([notes({ "note.added": () => undefined }), part("retries"), part("reminders")], {
      queriesPerRequest: 20
    })
    await app.api.notes.add()
    await app.deliverEvents()
    expect(done).toEqual(["retries false", "reminders false"])
  })
})

describe("a handler of events", () => {
  it("can start as much as it likes for 30 seconds without a limit on queries", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
    const answers: boolean[] = []
    const { app } = setup([
      notes({
        "note.added": async (_event, { db, canStart }) => {
          await Promise.all(Array.from({ length: 1000 }, async () => db.count({ model: "notes.note" })))
          answers.push(canStart())
          vi.setSystemTime(Date.now() + 15_000)
          answers.push(canStart())
        }
      })
    ])
    await app.api.notes.add()
    expect(await app.deliverEvents()).toEqual({ delivered: 2, failed: 0 })
    expect(answers).toEqual([true, true, true, false])
  })
})
