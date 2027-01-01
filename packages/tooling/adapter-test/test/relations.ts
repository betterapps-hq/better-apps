// Better Auth basic and joins suites, adapted to a second collection and a mapped, unique reference.
import type { DatabaseAdapter, DatabaseSchema, Row } from "@better-apps/core"
import { it, expect } from "vite-plus/test"
import { adapterTestSchema } from "../src/schema.js"

const owner = { type: "string", fieldName: "commentId", references: { model: "comment", field: "id" } } as const
export const relationSchema: DatabaseSchema = {
  ...adapterTestSchema,
  badge: { modelName: "badge", fields: { owner: { ...owner, unique: true }, label: { type: "string" } } },
  note: { modelName: "note", fields: { owner: { ...owner, required: false }, ratings: { type: "number[]" } } }
}

type Parent = { body: string; badge: Row | null; note: Row[]; reaction: Row[] }

export function relationTests(open: () => DatabaseAdapter) {
  const model = "comment"
  const select = ["body"]
  const join = { badge: true, note: true, reaction: true } as const
  const order = { field: "id", direction: "asc" } as const
  const where = (value: string) => [{ field: "id", value }]
  async function seed(db: DatabaseAdapter) {
    await db.createMany({ model, data: ["a", "b", "c"].map((id) => ({ id, subjectId: "s", body: id })) })
    await db.create({ model: "badge", data: { id: "star", owner: "a", label: "Star" } })
    for (const id of ["a", "b"]) {
      await db.createMany({
        model: "note",
        data: [1, 2, 3, 4].map((i) => ({ id: id + i, owner: id, ratings: [i, -1] }))
      })
      await db.createMany({
        model: "reaction",
        data: [1, 2, 3].map((place) => ({ id: id + place, commentId: id, emoji: "x", place }))
      })
    }
  }
  function verify(row: Parent, id: string, limited: boolean) {
    expect(Object.keys(row).sort()).toEqual(["badge", "body", "note", "reaction"])
    expect(row.body).toBe(id)
    expect(row.badge).toEqual(id === "a" ? { id: "star", owner: "a", label: "Star" } : null)
    for (const [key, limit, values] of [
      ["note", 3, [1, 2, 3, 4]],
      ["reaction", 2, [1, 2, 3]]
    ] as const) {
      const children = row[key]
      const expected = id === "c" ? [] : values.map((n) => id + n)
      const actual = children.map((r) => r.id)
      const count = limited ? Math.min(limit, expected.length) : expected.length
      expect(children).toHaveLength(count)
      expect(new Set(actual).size).toBe(count)
      expect(expected).toEqual(expect.arrayContaining(actual))
      for (const child of children) {
        expect(child[key === "note" ? "owner" : "commentId"]).toBe(id)
      }
    }
  }
  for (const limited of [false, true]) {
    const options = { model, select, join: limited ? { ...join, note: { limit: 3 }, reaction: { limit: 2 } } : join }
    const label = limited ? "with independent limits" : "with all children"
    it("projects one parent and multiple relations " + label, async () => {
      const db = open()
      await seed(db)
      const result = await db.findOne<Parent>({ ...options, where: where("b") })
      expect(result).not.toBeNull()
      verify(result!, "b", limited)
    })
    it("keeps sibling collections separate across parents " + label, async () => {
      const db = open()
      await seed(db)
      const rows = await db.findMany<Parent>({ ...options, sortBy: order, limit: limited ? 2 : 3 })
      expect(rows).toHaveLength(limited ? 2 : 3)
      rows.forEach((row, i) => verify(row, ["a", "b", "c"][i]!, limited))
    })
  }
  it("returns a single mapped relation and hides its key in both read methods", async () => {
    const db = open()
    await seed(db)
    const input = { model: "note", select: ["ratings"], join: { comment: true } } as const
    const one = await db.findOne({ ...input, where: where("b1") })
    expect(one).toMatchObject({ ratings: [1, -1], comment: { id: "b", body: "b" } })
    expect(Object.keys(one!).sort()).toEqual(["comment", "ratings"])
    const rows = await db.findMany<{ ratings: number[]; comment: Row }>({ ...input, sortBy: order })
    expect(rows.map((r) => [r.comment.id, r.ratings, "owner" in r])).toEqual(
      ["a", "b"].flatMap((id) => [1, 2, 3, 4].map((i) => [id, [i, -1], false]))
    )
  })
  it("returns null for an absent unique child and empty arrays for missing collections", async () => {
    const db = open()
    await seed(db)
    const result = await db.findOne({ model, where: where("c"), select, join })
    expect(result).toEqual({ body: "c", badge: null, note: [], reaction: [] })
  })
  it("keeps a missing foreign key and inverse join null", async () => {
    const db = open()
    const model = "note"
    const query = { model, where: where("orphan") }
    try {
      const note = await db.create({ model, data: { id: "orphan", ratings: [2] } })
      expect(note.owner).toBeNull()
      expect(await db.findOne({ ...query, join: { comment: true } })).toEqual({
        id: "orphan",
        ratings: [2],
        owner: null,
        comment: null
      })
    } finally {
      await db.deleteMany(query)
    }
  })
  it("reads and filters on a mapped reference and round-trips numeric lists", async () => {
    const db = open()
    await db.create({ model, data: { id: "a", subjectId: "s", body: "Hi" } })
    const data = { id: "n", owner: "a", ratings: [0, 1, -2] }
    expect(await db.create({ model: "note", data })).toEqual(data)
    expect(await db.findOne({ model: "note", where: [{ field: "owner", value: "a" }] })).toEqual(data)
  })
}
