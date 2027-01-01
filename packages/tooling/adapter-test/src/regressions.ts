// Adapted from Better Auth's adapter suites. See README.md for the pinned sources and LICENSE for attribution.
import assert from "node:assert/strict"
import type { DatabaseAdapter, Where } from "@better-apps/core"

const model = "comment"
const byId = (value: string) => [{ field: "id", value }]
const order = { field: "id", direction: "asc" } as const
const comment = (id: string, score = 0) => ({ id, subjectId: "post", body: "Hi", score })
const ids = async (db: DatabaseAdapter, where: readonly Where[] = []) =>
  (await db.findMany({ model, where, select: ["id"], sortBy: order })).map((row) => row.id)

type Check = (name: string, run: (db: DatabaseAdapter) => Promise<void>) => void

export function writeRegressions(check: Check) {
  check("rejects conflicting writes to a counter and leaves the row unchanged", async (db) => {
    const target = { model, where: byId("a") }
    const before = await db.create({ model, data: comment("a", 1) })
    await assert.rejects(
      db.incrementOne({ ...target, increment: { score: 1 }, set: { score: 10, body: "changed" } }),
      /cannot both increment and set "score"/
    )
    assert.deepEqual(await db.findOne(target), before)
  })
  for (const initial of [{}, { place: null }, { place: 0 }]) {
    check(
      `increments a counter from ${"place" in initial ? String(initial.place) : "an omitted value"}`,
      async (db) => {
        await db.create({ model, data: comment("a") })
        const target = { model: "reaction", where: byId("r") }
        await db.create({ model: target.model, data: { id: "r", commentId: "a", emoji: "yes", ...initial } })
        const result = await db.incrementOne({ ...target, increment: { place: 4 } })
        const stored = await db.findOne(target)
        assert.deepEqual([result?.place, stored?.place], [4, 4])
      }
    )
  }
  check("only one set-only transition wins and the stale guard leaves its result intact", async (db) => {
    await db.create({ model, data: comment("a") })
    const transition = (body: string) =>
      db.incrementOne({ model, where: [...byId("a"), { field: "body", value: "Hi" }], increment: {}, set: { body } })
    const results = await Promise.all(["accepted", "rejected", "expired"].map(transition))
    const winners = results.filter((row) => row !== null)
    assert.equal(winners.length, 1)
    assert.equal(winners[0]?.body, ["accepted", "rejected", "expired"][results.findIndex(Boolean)])
    assert.deepEqual(await db.findOne({ model, where: byId("a") }), winners[0])
    assert.equal(await transition("late"), null)
  })
  check("returns each successful bounded increment exactly once", async (db) => {
    await db.create({ model, data: comment("a") })
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        db.incrementOne({
          model,
          where: [...byId("a"), { field: "score", operator: "lt", value: 3 }],
          increment: { score: 1 }
        })
      )
    )
    assert.deepEqual(
      results
        .filter((r) => r !== null)
        .map((r) => r.score)
        .sort(),
      [1, 2, 3]
    )
    assert.equal((await db.findOne({ model, where: byId("a") }))?.score, 3)
  })
  check("a non-unique guard changes exactly one eligible row per win", async (db) => {
    await db.createMany({ model, data: [comment("a", 2), comment("b", 2), comment("c", 2)] })
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        db.incrementOne({
          model,
          where: [{ field: "score", operator: "gt", value: 0 }],
          increment: { score: -1 },
          set: { pinned: true }
        })
      )
    )
    const winners = results.filter((row) => row !== null)
    assert.ok(winners.length > 0)
    const rows = await db.findMany<{ id: string; score: number; pinned: boolean }>({ model })
    assert.equal(rows.length, 3)
    for (const row of rows) {
      const hits = winners.filter((w) => w.id === row.id)
      assert.ok(row.score >= 0)
      assert.equal(row.score, 2 - hits.length)
      assert.equal(row.pinned, hits.length > 0)
    }
    assert.equal(
      rows.reduce((sum, row) => sum + row.score, 0),
      6 - winners.length
    )
  })
  check("keeps a case-insensitive guard on a keyed decrement and set", async (db) => {
    await db.createMany({ model, data: [comment("a", 2), comment("b", 2)] })
    const input = {
      model,
      where: [{ field: "body", value: "HI", mode: "insensitive" }, ...byId("b")],
      increment: { score: -1 },
      set: { body: "done" }
    } as const
    const win = await db.incrementOne(input)
    assert.deepEqual([win?.id, win?.score, win?.body], ["b", 1, "done"])
    assert.equal(await db.incrementOne(input), null)
    assert.deepEqual(await db.findMany({ model, sortBy: order, select: ["id", "score"] }), [
      { id: "a", score: 2 },
      { id: "b", score: 1 }
    ])
  })
  check("reads back a changed predicate and a second field with the id last", async (db) => {
    await db.createMany({ model, data: [comment("a"), comment("b")] })
    const where = [{ field: "body", value: "Hi" }, ...byId("b")]
    const won = await db.update({ model, where, update: { body: "won", authorName: "Ada" } })
    assert.deepEqual([won?.id, won?.body, won?.authorName], ["b", "won", "Ada"])
    assert.equal(await db.update({ model, where, update: { body: "lost" } }), null)
    assert.deepEqual(await db.findOne({ model, where: byId("b") }), won)
    assert.deepEqual(await ids(db, [{ field: "body", value: "Hi" }]), ["a"])
  })
  check("does not use an excluded id to read back an update", async (db) => {
    await db.createMany({ model, data: [comment("a"), comment("b"), comment("c")] })
    const hit = await db.update({ model, where: [{ field: "id", operator: "ne", value: "a" }], update: { score: 7 } })
    assert.ok(hit && (hit.id === "b" || hit.id === "c"))
    assert.equal(hit.score, 7)
    assert.deepEqual(await ids(db, [{ field: "score", value: 7 }]), [hit.id])
  })
  check("bulk updates without predicates cover the whole table", async (db) => {
    await db.createMany({ model, data: [comment("a"), comment("b")] })
    assert.equal(await db.updateMany({ model, where: [], update: { pinned: true } }), 2)
    assert.deepEqual(await ids(db, [{ field: "pinned", value: true }]), ["a", "b"])
  })
  for (const operation of ["consumeOne", "updateMany", "deleteMany"] as const) {
    check(`${operation} requires both the AND and OR groups and preserves unrelated rows`, async (db) => {
      await db.createMany({ model, data: [comment("a"), comment("b", 1), comment("c", 1), comment("d")] })
      const where: Where[] = [
        { field: "id", value: "a", connector: "OR" },
        { field: "score", value: 1 },
        { field: "id", value: "b", connector: "OR" }
      ]
      if (operation === "updateMany") {
        assert.equal(await db.updateMany({ model, where, update: { pinned: true } }), 1)
        assert.deepEqual(await ids(db, [{ field: "pinned", value: true }]), ["b"])
        assert.equal(
          await db.updateMany({ model, where: [...where, { field: "score", value: 2 }], update: { pinned: false } }),
          0
        )
        assert.deepEqual(await ids(db, [{ field: "pinned", value: false }]), ["a", "c", "d"])
      } else {
        if (operation === "consumeOne") {
          assert.equal((await db.consumeOne({ model, where }))?.id, "b")
          assert.equal(await db.consumeOne({ model, where }), null)
        } else {
          assert.equal(await db.deleteMany({ model, where }), 1)
          assert.equal(await db.deleteMany({ model, where }), 0)
        }
        assert.deepEqual(await ids(db), ["a", "c", "d"])
      }
    })
  }
  check("deletes numeric and boolean matches without removing controls", async (db) => {
    await db.createMany({
      model,
      data: [comment("a", 2), comment("b", 2), { ...comment("c"), pinned: true }, comment("d")]
    })
    assert.equal(await db.deleteMany({ model, where: [{ field: "score", value: 2 }] }), 2)
    assert.deepEqual(await ids(db), ["c", "d"])
    assert.equal(await db.deleteMany({ model, where: [{ field: "pinned", value: true }] }), 1)
    assert.deepEqual(await ids(db), ["d"])
  })
}

export function readRegressions(check: Check) {
  check("findOne returns the logical field when selecting its mapped column", async (db) => {
    await db.create({ model, data: { ...comment("a"), authorName: "Ada" } })
    const result = await db.findOne({ model, where: byId("a"), select: ["author"] })
    assert.deepEqual(result, { authorName: "Ada" })
  })
  check("findMany returns mapped fields without exposing the join key", async (db) => {
    await db.create({ model, data: { ...comment("a"), authorName: "Ada" } })
    const select = Object.freeze(["body", "author"])
    const result = await db.findMany({ model, select, join: { reaction: true } })
    assert.deepEqual(result, [{ body: "Hi", authorName: "Ada", reaction: [] }])
  })
  for (const [operator, literal] of [
    ["starts_with", ".*prefix"],
    ["ends_with", "suffix.*"],
    ["contains", "a.*b"]
  ] as const) {
    check(`${operator} reads and deletes literal regex text only`, async (db) => {
      await db.createMany({
        model,
        data: [
          { ...comment("a"), body: literal },
          { ...comment("b"), body: literal.replace(".*", "xx") }
        ]
      })
      const where = [{ field: "body", operator, value: ".*" }]
      assert.deepEqual(await ids(db, where), ["a"])
      assert.equal(await db.deleteMany({ model, where }), 1)
      assert.deepEqual(await ids(db), ["b"])
    })
  }
  for (const mode of ["sensitive", "insensitive"] as const) {
    check(`keeps escaped LIKE characters literal in ${mode} joins`, async (db) => {
      const body = "a_B%c\\d[x]"
      await db.createMany({
        model,
        data: [
          { ...comment("a"), body },
          { ...comment("b"), body: "axBxcydx" },
          { ...comment("c"), body: "a_B%cd[x]" }
        ]
      })
      await db.create({ model: "reaction", data: { id: "r", commentId: "a", emoji: "yes", place: 1 } })
      for (const [operator, needle] of [
        ["starts_with", "a_B%c\\"],
        ["ends_with", "B%c\\d[x]"],
        ["contains", "_B%c\\d"]
      ] as const) {
        const where = [{ field: "body", operator, mode, value: mode === "insensitive" ? needle.toUpperCase() : needle }]
        assert.deepEqual(await ids(db, where), ["a"])
        const input = { model, where, select: ["id"], join: { reaction: true } } as const
        const expected = { id: "a", reaction: [{ id: "r", commentId: "a", emoji: "yes", place: 1 }] }
        assert.deepEqual(await db.findOne(input), expected)
        assert.deepEqual(await db.findMany(input), [expected])
      }
    })
  }
  check("matches the same case-insensitive rows for reads, counts, updates and deletes", async (db) => {
    await db.createMany({
      model,
      data: [
        { ...comment("a"), authorName: "AdA" },
        { ...comment("b"), authorName: "Adam" }
      ]
    })
    const where = [{ field: "authorName", value: "ada", mode: "insensitive" }] as const
    assert.deepEqual(await db.findOne({ model, where, select: ["id", "authorName"] }), { id: "a", authorName: "AdA" })
    assert.equal(await db.count({ model, where }), 1)
    const updated = await db.update({ model, where, update: { body: "edited" } })
    assert.deepEqual([updated?.id, updated?.body], ["a", "edited"])
    assert.equal(await db.deleteMany({ model, where }), 1)
    assert.deepEqual(await ids(db), ["b"])
  })
  check("uses an exact sensitive equality lookup", async (db) => {
    await db.create({ model, data: { ...comment("a"), authorName: "AdA" } })
    assert.equal(await db.findOne({ model, where: [{ field: "authorName", mode: "sensitive", value: "ada" }] }), null)
  })
  check("matches and returns exact instants a millisecond apart", async (db) => {
    const createdAt = new Date("2025-01-02T03:04:05.123Z")
    await db.createMany({
      model,
      data: [
        { ...comment("a"), createdAt },
        { ...comment("b"), createdAt: new Date(createdAt.getTime() + 1) }
      ]
    })
    const query = { model, where: [{ field: "createdAt", value: createdAt }], select: ["id", "createdAt"] }
    assert.deepEqual(await db.findOne(query), { id: "a", createdAt })
    assert.deepEqual(await db.findMany(query), [{ id: "a", createdAt }])
  })
  check("finds a child by its reference alone", async (db) => {
    await db.create({ model, data: comment("a") })
    const data = { id: "r", commentId: "a", emoji: "yes", place: 1 }
    await db.create({ model: "reaction", data })
    assert.deepEqual(await db.findOne({ model: "reaction", where: [{ field: "commentId", value: "a" }] }), data)
  })
  check("preserves numeric boundaries and counts a pure disjunction", async (db) => {
    await db.createMany({ model, data: [comment("a", -1), comment("b"), comment("c", 1)] })
    for (const [operator, expected] of [
      ["lt", ["a"]],
      ["lte", ["a", "b"]],
      ["gt", ["c"]],
      ["gte", ["b", "c"]]
    ] as const) {
      assert.deepEqual(await ids(db, [{ field: "score", operator, value: 0 }]), expected)
    }
    assert.equal(
      await db.count({ model, where: ["a", "c"].map((value) => ({ field: "id", connector: "OR", value })) }),
      2
    )
  })
  check("treats missing and explicit null alike in AND and OR groups", async (db) => {
    await db.createMany({
      model,
      data: [
        comment("a"),
        { ...comment("b", 1), authorName: null },
        { ...comment("c"), authorName: "Ada" },
        { ...comment("d", 1), authorName: "Ben" }
      ]
    })
    for (const [operator, andIds, orIds] of [
      ["eq", ["a"], ["a", "b", "c"]],
      ["ne", ["c"], ["a", "c", "d"]]
    ] as const) {
      const filter = { field: "authorName", operator, value: null }
      assert.deepEqual(await ids(db, [filter, { field: "score", value: 0 }]), andIds)
      assert.deepEqual(
        await ids(db, [
          { ...filter, connector: "OR" },
          { field: "score", value: 0, connector: "OR" }
        ]),
        orIds
      )
    }
  })
  check("round-trips a top-level JSON array through create and replacement", async (db) => {
    const metadata = [{ tag: "one" }, 2, false, null]
    const created = await db.create({ model, data: { ...comment("a"), metadata } })
    const query = { model, where: byId("a") }
    assert.deepEqual(created.metadata, metadata)
    assert.deepEqual((await db.findOne(query))?.metadata, metadata)
    const next = ["x", { other: [1, 2] }]
    assert.deepEqual((await db.update({ ...query, update: { metadata: next } }))?.metadata, next)
    assert.deepEqual((await db.findOne(query))?.metadata, next)
  })
  check("matches each member of a typed JSON path list independently", async (db) => {
    await db.createMany({
      model,
      data: [1, 2, "2", 3].map((level, i) => ({ ...comment(String(i)), metadata: { level } }))
    })
    assert.deepEqual(await ids(db, [{ field: "metadata", path: "level", operator: "in", value: [1, 2] }]), ["0", "1"])
  })
  check("applies both filter groups before paging joined parents", async (db) => {
    await db.createMany({ model, data: [comment("a"), comment("b", 1), comment("c", 1), comment("d", 1)] })
    await db.createMany({
      model: "reaction",
      data: ["a", "b", "c", "d"].map((commentId) => ({ id: commentId, commentId, emoji: "yes", place: 1 }))
    })
    const where: Where[] = [
      { field: "score", value: 1 },
      ...["a", "b", "d"].map((value) => ({ field: "id", value, connector: "OR" as const }))
    ]
    const query = { model, where, select: ["id"], join: { reaction: true } } as const
    const rows = await db.findMany({ ...query, sortBy: order, offset: 1, limit: 1 })
    assert.deepEqual(rows, [{ id: "d", reaction: [{ id: "d", commentId: "d", emoji: "yes", place: 1 }] }])
    const miss = { ...query, where: [...where, { field: "id", value: "c" }] }
    assert.equal(await db.findOne(miss), null)
    assert.deepEqual(await db.findMany(miss), [])
    assert.deepEqual(await db.findOne({ ...query, where: [...where, ...byId("d")] }), rows[0])
  })
  check("keeps each parent’s child limit and inverse object when keys are hidden", async (db) => {
    await db.createMany({ model, data: [comment("a", 1), comment("b", 1)] })
    await db.createMany({
      model: "reaction",
      data: ["a", "b"].flatMap((commentId) =>
        [1, 2, 3].map((place) => ({ id: commentId + place, commentId, place, emoji: commentId }))
      )
    })
    const query = { model, select: ["score"], join: { reaction: { limit: 2 } } } as const
    const rows = await db.findMany<{ score: number; reaction: { commentId: string; id: string }[] }>({
      ...query,
      sortBy: order
    })
    assert.equal(rows.length, 2)
    for (const [index, row] of rows.entries()) {
      assert.equal("id" in row, false)
      assert.equal(row.reaction.length, 2)
      assert.equal(new Set(row.reaction.map((r) => r.id)).size, 2)
      assert.ok(row.reaction.every((r) => r.commentId === ["a", "b"][index]))
    }
    const one = await db.findOne<{ reaction: { commentId: string }[] }>({ ...query, where: byId("b") })
    assert.deepEqual(
      one?.reaction.map((r) => r.commentId),
      ["b", "b"]
    )
    const reverse = await db.findMany<{ emoji: string; comment: { id: string } }>({
      model: "reaction",
      select: ["emoji"],
      join: { comment: true },
      sortBy: order
    })
    assert.deepEqual(
      reverse.map((r) => [r.emoji, r.comment.id, "commentId" in r]),
      ["a", "a", "a", "b", "b", "b"].map((id) => [id, id, false])
    )
  })
}
