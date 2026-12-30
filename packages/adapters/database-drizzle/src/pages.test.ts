// Core's `readPage` on each database: random lists, with what comes and goes between their pages, and random cursors.
import { BetterAppsError, readPage, type DatabaseAdapter, type Row, type SortBy, type Where } from "better-apps"
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vite-plus/test"
import { databases, schema, type TestDatabase } from "../test/databases.js"
import { drizzleAdapter } from "./index.js"

/** Random numbers that are the same in every run, so a failure can be looked into. */
function randomFrom(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
  const below = (end: number) => Math.floor(next() * end)
  return { below, pick: <T>(from: readonly T[]) => from[below(from.length)]!, chance: (part: number) => next() < part }
}
type Random = ReturnType<typeof randomFrom>

const letters = [..."abcXYZ019-_"]
const newId = ({ pick }: Random) => Array.from({ length: 12 }, () => pick(letters)).join("")

/** A comment that's equal to many others in all but its id. */
const newComment = (random: Random): Row & { id: string } => ({
  id: newId(random),
  subjectId: random.pick(["x", "y"]),
  body: "Hi",
  score: random.below(3),
  views: random.pick([0, 5_000_000_000]),
  pinned: random.chance(0.5),
  createdAt: new Date(Date.UTC(2026, 0, 1) + random.below(6))
})

const sortFields = ["createdAt", "score", "views", "pinned", "id"]

/** Some of the fields that every comment has, in any order and direction. */
function newOrder({ pick, below, chance }: Random): SortBy[] {
  const isMixed = chance(0.3)
  const direction = pick(["asc", "desc"] as const)
  const fields = new Set(Array.from({ length: 1 + below(3) }, () => pick(sortFields)))
  return [...fields].map((field) => ({ field, direction: isMixed ? pick(["asc", "desc"] as const) : direction }))
}

/** Text that databases or JSON may treat in a special way. */
const oddTexts = [
  "",
  "a\0b",
  "\ud83e",
  "🦊",
  "\u0001\u001f\u007f",
  "%_\\",
  "'; drop table comment; --",
  "é".repeat(5000)
]
const oddValues = [
  ...oddTexts,
  null,
  true,
  0,
  -1,
  0.5,
  2 ** 31,
  2 ** 53,
  1e300,
  Date.UTC(1000, 0),
  Date.UTC(9999, 11),
  []
]

describe.each(databases)("pages on $name", ({ name, connect, dispose, unavailable }) => {
  let database: TestDatabase
  let adapter: DatabaseAdapter

  beforeEach(async ({ skip }) => {
    skip(unavailable !== undefined, unavailable)
    database = await connect()
    adapter = drizzleAdapter(database.db, { provider: database.provider, ...database.config })({ schema })
  })
  afterEach(async () => {
    if (unavailable === undefined) {
      await database.close?.()
    }
  })
  afterAll(async () => dispose?.())

  // Each query takes these a lot longer.
  const lists = /Neon|D1/.test(name) ? 12 : 60

  it("have everything that somebody can see once and in order, whatever comes and goes", async () => {
    const random = randomFrom(20_261_230)
    const { below, chance, pick } = random
    await adapter.createMany({ model: "comment", data: Array.from({ length: 250 }, () => newComment(random)) })

    for (let list = 0; list < lists; list += 1) {
      const sortBy = newOrder(random)
      const where: Where[] = chance(0.5) ? [{ field: "subjectId", value: pick(["x", "y"]) }] : []
      const limit = 1 + below(chance(0.5) ? 5 : 100)
      const hidden = pick([0, 0.1, 0.5, 0.95, 1])
      const all = async () =>
        adapter.findMany<Row & { id: string }>({
          model: "comment",
          where,
          sortBy: sortBy.some(({ field }) => field === "id")
            ? sortBy
            : [...sortBy, { field: "id", direction: sortBy.at(-1)!.direction }]
        })
      const before = await all()
      const shown = new Set(before.filter(() => !chance(hidden)).map(({ id }) => id))
      const gone = new Set<string>()
      const added = new Set<string>()
      const isChanging = chance(0.3)

      const pages: string[][] = []
      let cursor: string | undefined
      do {
        const page = await readPage<Row & { id: string }>(adapter, {
          model: "comment",
          where,
          sortBy,
          limit,
          cursor,
          show: (rows) => rows.map((row) => (shown.has(row.id) ? row : null))
        })
        pages.push(page.items.map(({ id }) => id))
        cursor = page.cursor ?? undefined
        if (isChanging) {
          const removed = pick(before).id
          const one = newComment(random)
          gone.add(removed)
          added.add(one.id)
          shown.add(one.id)
          await adapter.deleteMany({ model: "comment", where: [{ field: "id", value: removed }] })
          await adapter.create({ model: "comment", data: one })
        }
      } while (cursor !== undefined)

      const found = pages.flat()
      expect({
        list: { index: list, sortBy, where, limit, hidden, isChanging },
        isOnce: new Set(found).size === found.length,
        shortPages: pages.slice(0, -1).filter((page) => page.length !== limit),
        found: found.filter((id) => !gone.has(id) && !added.has(id))
      }).toEqual({
        list: expect.anything(),
        isOnce: true,
        shortPages: [],
        found: before.map(({ id }) => id).filter((id) => shown.has(id) && !gone.has(id))
      })
    }
  }, 120_000)

  it("refuse a cursor that the database would fail on", async () => {
    const random = randomFrom(42)
    await adapter.createMany({ model: "comment", data: Array.from({ length: 30 }, () => newComment(random)) })
    const sortBy = ["createdAt", "score", "views", "pinned", "id"].map((field) => ({
      field,
      direction: "asc" as const
    }))
    const list = { model: "comment", sortBy, limit: 10 }
    const { cursor } = await readPage(adapter, list)
    const saved = JSON.parse(Buffer.from(cursor!, "base64url").toString()) as unknown[]
    const answers: string[] = []
    for (const [index] of saved.entries()) {
      for (const value of oddValues) {
        const changed = JSON.stringify(saved.map((one, at) => (at === index ? value : one)))
        const answer = await readPage(adapter, { ...list, cursor: Buffer.from(changed).toString("base64url") }).then(
          () => "read",
          (error: unknown) =>
            error instanceof BetterAppsError ? error.code : `${changed.slice(0, 200)}: ${String(error)}`
        )
        answers.push(answer)
      }
    }
    expect([...new Set(answers)]).toEqual(["INVALID_INPUT", "read"])
    // Text can be nearly anything, and so can a number that isn't too large.
    expect(answers.filter((answer) => answer === "read")).toHaveLength(19)
  }, 120_000)
})
