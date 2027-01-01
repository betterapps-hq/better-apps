import assert from "node:assert/strict"
import type { DatabaseAdapter, Row } from "@better-apps/core"
import { readRegressions, writeRegressions } from "./regressions.js"

export { adapterTestSchema, testTables } from "./schema.js"

const model = "comment"
const byId = (value: string) => [{ field: "id", value }]
const comment = (id: string, score = 0) => ({ id, subjectId: "post", body: "Hi", score })
const reactions = [
  { id: "a1", commentId: "a", emoji: "yes", place: 1 },
  { id: "a2", commentId: "a", emoji: "no", place: 2 },
  { id: "b1", commentId: "b", emoji: "yes", place: 1 }
]
async function seed(db: DatabaseAdapter) {
  await db.createMany({ model, data: [comment("a", 1), comment("b", 1), comment("c", 2)] })
  await db.createMany({ model: "reaction", data: reactions })
}

/** Register with any runner that accepts a name and an async test. Supply a clean database per test. */
export function runAdapterTests(
  test: (name: string, run: () => Promise<void>) => unknown,
  open: () => DatabaseAdapter | Promise<DatabaseAdapter>
) {
  function check(name: string, run: (db: DatabaseAdapter) => Promise<void>) {
    test(name, async () => run(await open()))
  }
  readRegressions(check)
  writeRegressions(check)
  check("round-trips defaults, renamed fields, JSON and lists", async (db) => {
    const row = await db.create({
      model,
      data: { subjectId: "s", body: "100%_real", authorName: "Ada", tags: ["js"], metadata: { level: 1 } }
    })
    assert.equal(typeof row.id, "string")
    assert.ok(row.createdAt instanceof Date)
    assert.equal(row.score, 0)
    assert.equal(row.pinned, false)
    const found = await db.findOne({ model, where: byId(String(row.id)), select: ["authorName", "metadata", "tags"] })
    assert.deepEqual(found, { authorName: "Ada", metadata: { level: 1 }, tags: ["js"] })
    assert.equal(await db.count({ model, where: [{ field: "metadata", path: "level", value: "1" }] }), 0)
    assert.equal(await db.count({ model, where: [{ field: "metadata", path: "level", value: 1 }] }), 1)
    await db.create({ model, data: comment("second") })
    assert.equal(await db.count({ model, where: [{ field: "body", operator: "contains", value: "%_" }] }), 1)
  })
  check("joins both directions without exposing hidden selection keys", async (db) => {
    await seed(db)
    const rows = await db.findMany<{ score: number; reaction: Row[] }>({
      model,
      sortBy: { field: "id", direction: "asc" },
      select: ["score"],
      join: { reaction: { limit: 1 } }
    })
    assert.deepEqual(
      rows.map((r) => r.reaction.length),
      [1, 1, 0]
    )
    assert.equal(rows[0]!.reaction[0]!.commentId, "a")
    assert.equal(rows[1]!.reaction[0]!.commentId, "b")
    assert.equal("id" in rows[0]!, false)
    const one = await db.findOne<{ emoji: string; comment: Row }>({
      model: "reaction",
      where: byId("a1"),
      select: ["emoji"],
      join: { comment: true }
    })
    assert.equal(one?.comment.id, "a")
    assert.equal(one?.comment.body, "Hi")
    assert.ok(one && !("commentId" in one))
    assert.equal(await db.findOne({ model, where: byId("missing"), join: { reaction: true } }), null)
  })
  check("paginates tied rows and counts groups with minima", async (db) => {
    await seed(db)
    const rows = await db.findMany({
      model,
      sortBy: [
        { field: "score", direction: "asc" },
        { field: "id", direction: "desc" }
      ],
      after: { score: 1, id: "b" },
      select: ["id"]
    })
    assert.deepEqual(rows, [{ id: "a" }, { id: "c" }])
    const groups = await db.countGroups({ model: "reaction", groupBy: ["commentId"], min: ["place"] })
    assert.deepEqual(
      groups.find((g) => g.group.commentId === "a"),
      { group: { commentId: "a" }, count: 2, min: { place: 1 } }
    )
    const latest = await db.findMany({
      model: "reaction",
      distinct: "commentId",
      sortBy: [
        { field: "place", direction: "desc" },
        { field: "id", direction: "asc" }
      ],
      after: { place: 2, id: "a2" },
      select: ["id"]
    })
    assert.deepEqual(latest, [{ id: "b1" }])
  })
  check("combines indexed alternatives and related filters without duplicates", async (db) => {
    await seed(db)
    const rows = await db.findMany({
      model,
      matchAny: [byId("a"), [{ field: "commentId", from: "reaction", matches: [{ field: "emoji", value: "yes" }] }]],
      select: ["id"],
      sortBy: { field: "id", direction: "asc" }
    })
    assert.deepEqual(rows, [{ id: "a" }, { id: "b" }])
    assert.equal(await db.count({ model: "reaction", where: [{ field: "commentId", matches: byId("a") }] }), 2)
    assert.equal(await db.count({ model, where: [{ anyOf: [byId("b"), byId("c")] }] }), 2)
  })
  check("atomically consumes only one guarded row and returns its previous values", async (db) => {
    await seed(db)
    await assert.rejects(db.consumeOne({ model, where: [] }), /condition/)
    assert.equal(await db.consumeOne({ model, where: [...byId("a"), { field: "score", value: 2 }] }), null)
    const rows = await Promise.all(Array.from({ length: 4 }, () => db.consumeOne({ model, where: byId("a") })))
    assert.equal(rows.filter(Boolean).length, 1)
    assert.equal(rows.find(Boolean)?.body, "Hi")
    assert.equal(await db.count({ model: "reaction" }), 1)
    assert.ok(await db.consumeOne({ model, where: [{ field: "body", value: "Hi" }] }))
    assert.equal(await db.count({ model }), 1)
  })
  check("only one concurrent guarded increment wins", async (db) => {
    await db.create({ model, data: comment("a") })
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        db.incrementOne({
          model,
          where: [...byId("a"), { field: "score", value: 0 }],
          increment: { score: 1 },
          set: { body: "won" }
        })
      )
    )
    assert.equal(results.filter(Boolean).length, 1)
    assert.deepEqual(await db.findOne({ model, where: byId("a"), select: ["body", "score"] }), {
      body: "won",
      score: 1
    })
  })
  check("rolls back partial batches and bulk inserts", async (db) => {
    const data = comment("duplicate")
    await assert.rejects(db.createMany({ model, data: [data, data] }))
    assert.equal(await db.count({ model }), 0)
    await assert.rejects(
      db.batch([
        { type: "create", model, data },
        { type: "create", model, data }
      ])
    )
    assert.equal(await db.count({ model }), 0)
  })
  check("stops a conditional batch before a losing write can publish anything", async (db) => {
    const update = { type: "update", model, where: byId("a"), update: { body: "changed" } } as const
    const create = { type: "create", model, data: comment("b") } as const
    assert.equal(await db.batchWith({ queries: [], operations: [update, create] }), false)
    assert.equal(await db.count({ model }), 0)
    await db.create({ model, data: comment("a") })
    assert.equal(await db.batchWith({ queries: [], operations: [update, create] }), true)
    assert.equal(await db.count({ model }), 2)
  })
  check("returns ordered batch results and applies cascades", async (db) => {
    await seed(db)
    const results = await db.batch([
      { type: "updateMany", model, where: [{ field: "score", value: 1 }], update: { body: "edited" } },
      { type: "deleteMany", model, where: byId("a") }
    ])
    assert.deepEqual(results, [2, 1])
    assert.equal(await db.count({ model: "reaction" }), 1)
    assert.equal((await db.findOne({ model, where: byId("b") }))?.body, "edited")
  })

  check("filters and pages parents before joining their children", async (db) => {
    await seed(db)
    const [row] = await db.findMany<{ id: string; reaction: Row[] }>({
      model,
      where: [{ field: "score", operator: "gte", value: 1 }],
      sortBy: { field: "id", direction: "desc" },
      offset: 1,
      limit: 1,
      select: ["id"],
      join: { reaction: true }
    })
    assert.deepEqual(row, { id: "b", reaction: [reactions[2]] })
    assert.deepEqual(await db.findMany({ model, where: byId("none"), join: { reaction: true } }), [])
    assert.deepEqual(await db.findOne({ model, where: byId("a"), select: ["id"], join: { reaction: { limit: 0 } } }), {
      id: "a",
      reaction: []
    })
  })
  check("matches case-insensitive patterns literally across all string operators", async (db) => {
    await db.createMany({
      model,
      data: [
        { ...comment("a"), body: "A%_B" },
        { ...comment("b"), body: "AXXB" }
      ]
    })
    for (const operator of ["eq", "ne", "in", "not_in", "starts_with", "ends_with", "contains"] as const) {
      const values = {
        eq: "a%_b",
        ne: "a%_b",
        in: ["a%_b"],
        not_in: ["a%_b"],
        starts_with: "a%_",
        ends_with: "%_b",
        contains: "%_"
      }
      const found = await db.findMany({
        model,
        select: ["id"],
        where: [{ field: "body", operator, mode: "insensitive", value: values[operator] }]
      })
      assert.deepEqual(found, [{ id: operator === "ne" || operator === "not_in" ? "b" : "a" }])
    }
    assert.equal(await db.deleteMany({ model, where: [{ field: "body", operator: "contains", value: ".*" }] }), 0)
  })
  check("combines null tests and disjunctions under a required filter", async (db) => {
    await db.createMany({
      model,
      data: [comment("a"), { ...comment("b"), authorName: "Sam" }, { ...comment("c", 2), authorName: null }]
    })
    const found = await db.findMany({
      model,
      where: [
        { field: "score", value: 0 },
        { field: "authorName", value: null, connector: "OR" },
        { field: "body", value: "missing", connector: "OR" }
      ],
      select: ["id"]
    })
    assert.deepEqual(found, [{ id: "a" }])
    assert.equal(await db.count({ model, where: [{ field: "authorName", operator: "ne", value: null }] }), 1)
  })
  check("returns the updated row even when its old predicates no longer match", async (db) => {
    await db.create({ model, data: comment("a") })
    const where = [...byId("a"), { field: "authorName", value: null }]
    const updated = await db.update({ model, where, update: { authorName: "Ada" } })
    assert.equal(updated?.authorName, "Ada")
    assert.equal(await db.update({ model, where, update: { authorName: "Ben" } }), null)
    assert.equal((await db.findOne({ model, where: byId("a") }))?.authorName, "Ada")
  })
}
