import { describe, expect, it, vi } from "vite-plus/test"
import { memoryDatabase } from "../test/memory-database.js"
import { BetterAppsError, pageCursor, readPage, type Row, type SortBy } from "./index.js"

const start = Date.UTC(2026, 0, 1)
const idOf = (index: number) => `note-${String(index).padStart(4, "0")}`

/** Notes, two to a minute, so that every other one is as old as the one before it. */
async function setup(count: number) {
  const db = memoryDatabase().database({
    schema: {
      note: {
        modelName: "note",
        fields: { createdAt: { type: "date" }, size: { type: "number" }, isPinned: { type: "boolean" } }
      },
      task: { modelName: "task", fields: { createdAt: { type: "date" } } }
    }
  })
  const data = Array.from({ length: count }, (_, index) => ({
    id: idOf(index),
    createdAt: new Date(start + Math.floor(index / 2) * 60_000),
    size: index % 3,
    isPinned: index % 7 === 0
  }))
  await db.createMany({ model: "note", data })
  return { db, reads: vi.spyOn(db, "findMany") }
}

const newestFirst: SortBy = { field: "createdAt", direction: "desc" }
const oldestFirst: SortBy = { field: "createdAt", direction: "asc" }
const list = { model: "note", sortBy: oldestFirst }
const ids = (items: readonly Row[]) => items.map(({ id }) => id)
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => idOf(from + index))
/** Shows only the notes with one of these numbers. */
const showOnly = (isShown: (index: number) => boolean) => (rows: readonly Row[]) =>
  rows.map((row) => (isShown(Number(String(row.id).slice(5))) ? row : null))

const isRefused = {
  code: "INVALID_INPUT",
  message: "That page cursor isn't valid.",
  issues: [{ message: "That page cursor isn't valid.", path: ["cursor"] }]
}

describe("readPage", () => {
  it("has 20 items unless asked, and 100 at most", async () => {
    const { db } = await setup(150)
    expect((await readPage(db, list)).items).toHaveLength(20)
    expect((await readPage(db, { ...list, limit: 7 })).items).toHaveLength(7)
    expect((await readPage(db, { ...list, limit: 500 })).items).toHaveLength(100)
  })

  it("goes on after the last item, also between two that are equally old", async () => {
    const { db } = await setup(9)
    const first = await readPage(db, { ...list, limit: 5 })
    const second = await readPage(db, { ...list, limit: 5, cursor: first.cursor ?? undefined })
    expect([ids(first.items), ids(second.items)]).toEqual([range(0, 5), range(5, 9)])
    expect(second.cursor).toBeNull()
  })

  it("has no next page after one that's just full", async () => {
    const { db } = await setup(20)
    expect((await readPage(db, list)).cursor).toBeNull()
  })

  it("puts those that are equal in the order of the rest of the list", async () => {
    const { db } = await setup(6)
    expect(ids((await readPage(db, { ...list, sortBy: newestFirst })).items)).toEqual(range(0, 6).reverse())
    const sortBy: SortBy[] = [
      { field: "isPinned", direction: "desc" },
      { field: "size", direction: "asc" }
    ]
    expect(ids((await readPage(db, { ...list, sortBy })).items)).toEqual([0, 3, 1, 4, 2, 5].map(idOf))
  })

  it("reads what's asked for of a row, and what the next page needs", async () => {
    const { db } = await setup(3)
    const { items, cursor } = await readPage(db, { ...list, select: ["size"], limit: 1 })
    expect(items).toEqual([{ id: idOf(0), createdAt: new Date(start), size: 0 }])
    expect(cursor).not.toBeNull()
  })

  it("has what's shown for each row", async () => {
    const { db } = await setup(3)
    const show = async (rows: readonly Row[]) => rows.map(({ id }) => `Note ${String(id)}`)
    expect((await readPage(db, { ...list, show })).items).toEqual(range(0, 3).map((id) => `Note ${id}`))
  })

  it("fills a page past what somebody can't see", async () => {
    const { db } = await setup(300)
    const show = showOnly((index) => index % 10 === 9)
    const first = await readPage(db, { ...list, show })
    const second = await readPage(db, { ...list, show, cursor: first.cursor ?? undefined })
    expect(ids([...first.items, ...second.items])).toEqual(range(0, 300).filter((_, index) => index % 10 === 9))
    expect([first.items.length, second.items.length, second.cursor]).toEqual([20, 10, null])
  })

  it("doesn't tell that something is left out after the last item", async () => {
    const { db } = await setup(200)
    const { items, cursor } = await readPage(db, { ...list, show: showOnly((index) => index < 20) })
    expect(items).toHaveLength(20)
    expect(cursor).toBeNull()
  })

  it("reads a few more when a few are left out, and a lot more in a long stretch", async () => {
    const { db, reads } = await setup(4000)
    const readBy = async (isShown: (index: number) => boolean) => {
      reads.mockClear()
      const { items } = await readPage(db, { ...list, show: showOnly(isShown) })
      return { items: items.length, reads: reads.mock.calls.map(([{ limit }]) => limit) }
    }
    expect(await readBy(() => true)).toEqual({ items: 20, reads: [21] })
    expect(await readBy((index) => index !== 4)).toEqual({ items: 20, reads: [21, 12] })
    expect(await readBy((index) => index % 2 === 0)).toEqual({ items: 20, reads: [21, 20] })
    expect(await readBy((index) => index < 20 || index > 3000)).toEqual({
      items: 20,
      reads: [21, 12, 48, 192, 768, 1000, 1000]
    })
    expect((await readBy(() => false)).reads).toEqual([21, 84, 336, 1000, 1000, 1000, 1000])
  })

  it("takes rows that are found in another way", async () => {
    const { db, reads } = await setup(60)
    // Reads what's in the first ten minutes first, as a list of what's coming up would.
    const read: Parameters<typeof readPage>[1]["read"] = async (page) => {
      const near = await db.findMany({
        model: "note",
        where: [{ field: "createdAt", operator: "lt", value: new Date(start + 600_000) }],
        ...page
      })
      return near.length === page.limit ? near : db.findMany({ model: "note", ...page })
    }
    const first = await readPage(db, { ...list, read, limit: 15 })
    expect(reads).toHaveBeenCalledTimes(1)
    const second = await readPage(db, { ...list, read, limit: 15, cursor: first.cursor ?? undefined })
    expect(ids([...first.items, ...second.items])).toEqual(range(0, 30))
  })

  it("refuses a cursor from another list or another order", async () => {
    const { db } = await setup(9)
    const { cursor } = await readPage(db, { ...list, limit: 5 })
    const others = [
      { model: "task", sortBy: oldestFirst },
      { model: "note", sortBy: newestFirst },
      { model: "note", sortBy: { field: "id", direction: "asc" } },
      { model: "note", sortBy: [oldestFirst, { field: "size", direction: "asc" }] }
    ] as const
    for (const other of others) {
      await expect(readPage(db, { ...other, cursor: cursor ?? undefined })).rejects.toMatchObject(isRefused)
    }
    await expect(readPage(db, { ...list, cursor: "" })).rejects.toBeInstanceOf(BetterAppsError)
  })

  it("says which field a list can't be sorted by", async () => {
    const { db } = await setup(0)
    await expect(readPage(db, { model: "note", sortBy: { field: "title", direction: "asc" } })).rejects.toThrow(
      'The "note" model has no "title" field to sort a list by.'
    )
  })
})

describe("pageCursor", () => {
  const { encode, decode } = pageCursor("everything", {
    id: { type: "string" },
    at: { type: "date" },
    size: { type: "number" },
    views: { type: "number", bigint: true },
    isPinned: { type: "boolean" }
  })
  const position = { id: "Zoë 🦊 東京", at: new Date(start), size: -3, views: 3_000_000_000, isPinned: false }
  /** A cursor as somebody could write it who knows how they're made. */
  const write = (value: unknown) =>
    Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url")
  const [mark, ...values] = JSON.parse(Buffer.from(encode(position), "base64url").toString()) as unknown[]

  it("gives back what's put in it, and fits in an address", () => {
    expect(decode(encode(position))).toEqual(position)
    expect(encode(position)).toMatch(/^[\w-]+$/)
    expect(decode(write([mark, ...values]))).toEqual(position)
  })

  const replaced = (index: number, value: unknown) => [mark, ...values.map((one, at) => (at === index ? value : one))]
  it.each([
    ["nothing", ""],
    ["something else", "%"],
    ["no JSON", write("nope")],
    ["bytes that aren't text", Buffer.from([0xff, 0xfe]).toString("base64url")],
    ["no list", write({ length: 6 })],
    ["another list's", pageCursor("nothing", { id: { type: "string" } }).encode({ id: "a" })],
    ["a value too few", write([mark, ...values].slice(0, -1))],
    ["a value too many", write([mark, ...values, 1])],
    ["an empty id", write(replaced(0, null))],
    ["an id that's a number", write(replaced(0, 5))],
    ["a null character", write(replaced(0, "a\0b"))],
    ["half a character", write(replaced(0, "\ud83e"))],
    ["a date as text", write(replaced(1, "2026-01-01"))],
    ["a date before all", write(replaced(1, Date.UTC(1000, 0) - 1))],
    ["a date after all", write(replaced(1, Date.UTC(10_000, 0)))],
    ["a part of a number", write(replaced(2, 0.5))],
    ["a number past 32 bits", write(replaced(2, 2 ** 31))],
    ["a number past what's exact", write(replaced(3, 2 ** 53))],
    ["a number as text", write(replaced(3, "3"))],
    ["a yes as a number", write(replaced(4, 1))]
  ])("refuses %s", (_, cursor) => {
    expect(() => decode(cursor)).toThrow(expect.objectContaining(isRefused))
  })

  it("needs a value for each field", () => {
    expect(() => encode({ ...position, at: null as unknown as Date })).toThrow(
      'A page can\'t start after a row that has no "at".'
    )
  })
})
