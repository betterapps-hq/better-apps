import { setTimeout as delay } from "node:timers/promises"
import { runAdapterTests, adapterTestSchema as schema } from "@better-apps/adapter-test"
import { it, describe, beforeAll, beforeEach, afterAll, expect } from "vite-plus/test"
import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
import { registerCases, registerBenchmark } from "../../../tooling/adapter-test/test/selection.js"
import { mongoSetup } from "../test/mongo.js"
import { prismaAdapter, transactionWrite } from "./index.js"

if (process.env.BETTER_APPS_TEST_EXTENDED === "1" && !fullRun) {
  await betterAuthTests("prisma-mongodb", mongoSetup(false, "better-auth-mongodb"))
}

function mongoFixture(objectId: boolean | readonly string[]) {
  const testSchema = objectId === false ? relationSchema : schema
  const schemaForRun = fullRun ? featureSchema : testSchema
  const options = { provider: "mongodb", objectId } as const
  const setup = mongoSetup(objectId, "mongodb-" + String(objectId) + (fullRun ? "-features" : ""), fullRun)
  let fixture: Awaited<ReturnType<typeof setup>>
  const open = (tables = schemaForRun) => prismaAdapter(fixture.client, options)({ schema: tables })
  beforeAll(async () => {
    fixture = await setup(schemaForRun)
  }, 90000)
  if (!fullRun) {
    beforeEach(async () => {
      const db = fixture.client
      if (objectId === false) {
        await db.note.deleteMany()
        await db.badge.deleteMany()
      }
      await db.reaction.deleteMany()
      await db.comment.deleteMany()
    })
  }
  afterAll(async () => fixture?.close())

  it("verifies the live schema created from the CLI", async () => {
    expect(await open().verifySchema!()).toEqual([])
  })

  return { open, client: () => fixture.client }
}
describe("MongoDB with ObjectId", () => {
  const { client, open } = mongoFixture(true)
  if (fullRun) {
    return featureCase("prisma-objectid", open)
  }
  outputTransformTests(it, open)
  it("moves an ObjectId reference and resolves the new parent on both sides", async () => {
    const db = open()
    const ids = ["000000000000000000000001", "000000000000000000000002"]
    await db.createMany({ model: "comment", data: ids.map((id) => ({ id, body: "text", subjectId: "s" })) })
    const id = "0123456789abcdef12345678"
    const model = "reaction"
    await db.create({ model, data: { id, commentId: ids[0], emoji: "x", place: 1 } })
    expect(
      await db.update({ model, where: [{ field: "id", value: id }], update: { commentId: ids[1] } })
    ).toMatchObject({ id, commentId: ids[1] })
    expect(await db.count({ model, where: [{ field: "commentId", value: ids[0] }] })).toBe(0)
    expect(
      await db.findOne({ model, where: [{ field: "commentId", value: ids[1] }], join: { comment: true } })
    ).toMatchObject({ id, comment: { id: ids[1] } })
  })
  it("maps ObjectId references in joins, filters and atomic deletes", async () => {
    const adapter = prismaAdapter(client(), { provider: "mongodb" })({ schema })
    const before = Math.floor(Date.now() / 1000)
    const parent = await adapter.create<{ id: string }>({
      model: "comment",
      data: { body: "item", subjectId: "post" }
    })
    expect(parent.id).toMatch(/^[a-f0-9]{24}$/)
    const created = Number.parseInt(parent.id.slice(0, 8), 16)
    expect(created).toBeGreaterThanOrEqual(before)
    expect(created).toBeLessThanOrEqual(Math.floor(Date.now() / 1000))
    const id = "0123456789abcdef12345678"
    await adapter.create({ model: "reaction", data: { id, commentId: parent.id, emoji: "yes", place: 1 } })
    const where = [{ field: "id", value: id }]
    expect(await adapter.findOne({ model: "reaction", where, join: { comment: true } })).toMatchObject({
      id,
      comment: { id: parent.id }
    })
    expect(
      await adapter.findMany({
        model: "comment",
        where: [{ field: "id", operator: "in", value: [parent.id] }],
        join: { reaction: true }
      })
    ).toMatchObject([{ id: parent.id, reaction: [{ commentId: parent.id }] }])
    expect(await adapter.consumeOne({ model: "reaction", where })).toMatchObject({ id, commentId: parent.id })
    expect(await adapter.consumeOne({ model: "reaction", where })).toBeNull()
  })
})
registerCases(!fullRun, () => {
  describe("MongoDB with mixed ID types", () => {
    const { open } = mongoFixture(["comment"])
    outputTransformTests(it, open)
    it("keeps string child IDs and maps references, cursors and groups to ObjectId", async () => {
      const db = open()
      const ids = ["000000000000000000000001", "000000000000000000000002"]
      await db.createMany({ model: "comment", data: ids.map((id) => ({ id, body: "text", subjectId: "s" })) })
      const commentId = ids[1]!
      await db.create({ model: "reaction", data: { id: "one", commentId, emoji: "heart", place: 1 } })
      expect(
        await db.findMany({
          model: "comment",
          select: ["id"],
          sortBy: { field: "id", direction: "asc" },
          after: { id: ids[0] }
        })
      ).toEqual([{ id: commentId }])
      expect(await db.countGroups({ model: "reaction", groupBy: ["commentId"] })).toEqual([
        { group: { commentId }, count: 1 }
      ])
      expect(
        await db.incrementOne({ model: "comment", where: [{ field: "id", value: commentId }], increment: { score: 1 } })
      ).toMatchObject({ id: commentId, score: 1 })
      expect(
        await db.consumeOne({ model: "reaction", where: [{ field: "commentId", value: commentId }] })
      ).toMatchObject({ id: "one", commentId })
    })
  })
})
describe("Prisma on MongoDB", () => {
  const { open, client } = mongoFixture(false)
  if (fullRun) {
    return featureCase("prisma-mongodb", open)
  }
  runAdapterTests(it, open)
  outputTransformTests(it, open)
  relationTests(open)
  it("waits for a competing write and returns each bounded increment exactly once", async () => {
    const db = open()
    const model = "comment"
    const where = [{ field: "id", value: "a" }]
    await db.create({ model, data: { id: "a", subjectId: "s", body: "before" } })
    const { writes } = await client().$transaction(async (tx) => {
      await db.withTransaction(tx).update({ model, where, update: { body: "committed" } })
      const writes = Promise.allSettled(
        Array.from({ length: 6 }, () =>
          db.incrementOne({
            model,
            where: [...where, { field: "score", operator: "lt", value: 3 }],
            increment: { score: 1 }
          })
        )
      )
      // Keep the document locked long enough for the other writers to contend before commit.
      await delay(200)
      return { writes }
    })
    const results = (await writes).map((result) => {
      if (result.status === "rejected") {
        throw result.reason
      }
      return result.value
    })
    expect(
      results
        .filter((row) => row !== null)
        .map((row) => row.score)
        .sort()
    ).toEqual([1, 2, 3])
    expect(await db.findOne({ model, where })).toMatchObject({ body: "committed", score: 3 })
  })
  it("keeps mapped values literal and initializes nullable BigInt counters with the right BSON type", async () => {
    const db = open()
    const model = "comment"
    const where = [{ field: "id", value: "a" }]
    await db.create({ model, data: { id: "a", subjectId: "s", body: "old", views: null } })
    const set = { authorName: "$body", metadata: { value: "$score" }, createdAt: new Date("2026-07-01") }
    const result = await db.incrementOne({ model, where, increment: { views: 2, score: 1 }, set })
    expect(result).toMatchObject({ ...set, views: 2, score: 1, updatedAt: expect.any(Date) })
    expect(await db.findOne({ model, where })).toEqual(result)
    expect(await client().$runCommandRaw({ count: model, query: { views: { $type: "long" } } })).toMatchObject({ n: 1 })
  })
  it("keeps the full guard when a related row decides whether the counter can change", async () => {
    const db = open()
    const model = "comment"
    await db.create({ model, data: { id: "a", subjectId: "s", body: "text" } })
    const where = [{ from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "yes" }] }]
    const increment = { score: 1 }
    expect(await db.incrementOne({ model, where, increment })).toBeNull()
    await db.create({ model: "reaction", data: { id: "r", commentId: "a", emoji: "yes" } })
    expect(await db.incrementOne({ model, where, increment })).toMatchObject({ id: "a", score: 1 })
  })
  it("rolls back increments with the caller's transaction", async () => {
    const db = open()
    const model = "comment"
    const where = [{ field: "id", value: "a" }]
    await db.create({ model, data: { id: "a", subjectId: "s", body: "text" } })
    const cancel = transactionWrite(async (tx) => {
      expect(await db.withTransaction(tx).incrementOne({ model, where, increment: { score: 1 } })).toMatchObject({
        score: 1
      })
      return 0
    })
    expect(await db.batchWith({ queries: [cancel], operations: [] })).toBe(false)
    expect(await db.findOne({ model, where })).toMatchObject({ score: 0 })
  })
  it("admits one concurrent unique key and multiple omitted keys", async () => {
    const db = open()
    await db.create({ model: "comment", data: { id: "a", subjectId: "s", body: "Hi" } })
    const model = "reaction"
    const create = (id: string, place?: number) => db.create({ model, data: { id, commentId: "a", emoji: "x", place } })
    const attempts = await Promise.allSettled([create("first", 1), create("second", 1)])
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1)
    expect(await db.count({ model, where: [{ field: "place", value: 1 }] })).toBe(1)
    await create("third")
    await create("fourth")
    expect(await db.count({ model })).toBe(3)
  })
  it("uses case-insensitive ranges for reads and writes and excludes nulls", async () => {
    const adapter = open()
    const model = "comment"
    await adapter.createMany({
      model,
      data: ["a", "M", "z", null].map((authorName, i) => ({
        id: String(i),
        subjectId: "s",
        body: "test",
        authorName
      }))
    })
    const where = (operator: "lt" | "lte" | "gt" | "gte") => [
      { field: "authorName", operator, mode: "insensitive" as const, value: "m" }
    ]
    for (const [op, expected] of [
      ["lt", ["0"]],
      ["lte", ["0", "1"]],
      ["gt", ["2"]],
      ["gte", ["1", "2"]]
    ] as const) {
      const rows = await adapter.findMany({ model, where: where(op) })
      expect(rows.map((row) => row.id).sort()).toEqual(expected)
    }
    await adapter.deleteMany({ model, where: where("gt") })
    expect((await adapter.findMany({ model })).map((row) => row.id).sort()).toEqual(["0", "1", "3"])
  })
  registerBenchmark(() => {
    it("measures the shared workload", async () => {
      expect(await measureAdapter(open(), "prisma-mongodb")).toEqual({ parents: 2000, children: 8000 })
    }, 180000)
  })
  it("rolls back application writes on a losing condition", async () => {
    const adapter = open()
    const insert = transactionWrite(async (tx) => {
      await adapter.withTransaction(tx).create({ model: "comment", data: { subjectId: "s", body: "cancelled" } })
      return 0
    })
    expect(await adapter.batchWith({ queries: [insert], operations: [] })).toBe(false)
    expect(await adapter.count({ model: "comment" })).toBe(0)
  })
  it("reads keys with dots, dates and large integers from documents", async () => {
    const adapter = open(),
      createdAt = new Date("2026-01-01T12:30:00.123Z")
    await adapter.createMany({
      model: "comment",
      data: ["123", false, 42, [{ "a.b": true }], null, {}].map((metadata, i) => ({
        id: String(i),
        body: "x",
        subjectId: "s",
        metadata
      }))
    })
    await adapter.create({
      model: "comment",
      data: { id: "one", body: "x", subjectId: "s", createdAt, views: 4000000000, metadata: { "a.b": true } }
    })
    expect(
      await adapter.findOne({
        model: "comment",
        select: ["views", "createdAt"],
        where: [{ field: "metadata", path: "a.b", value: true }]
      })
    ).toEqual({ createdAt, views: 4000000000 })
    expect(await adapter.count({ model: "comment", where: [{ field: "metadata", path: "a.b", value: true }] })).toBe(1)
  })
})
