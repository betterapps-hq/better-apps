import { runAdapterTests, adapterTestSchema as schema } from "@better-apps/adapter-test"
import { it, describe, beforeAll, beforeEach, afterAll, expect } from "vite-plus/test"
import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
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
describe.runIf(process.env.BETTER_APPS_TEST_EXTENDED === "1")("MongoDB with ObjectId", () => {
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
describe.runIf(!fullRun && process.env.BETTER_APPS_TEST_EXTENDED === "1")("MongoDB with mixed ID types", () => {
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
    expect(await db.consumeOne({ model: "reaction", where: [{ field: "commentId", value: commentId }] })).toMatchObject(
      { id: "one", commentId }
    )
  })
})
describe.runIf(process.env.BETTER_APPS_TEST_EXTENDED === "1")("Prisma on MongoDB", () => {
  const { open } = mongoFixture(false)
  if (fullRun) {
    return featureCase("prisma-mongodb", open)
  }
  runAdapterTests(it, open)
  outputTransformTests(it, open)
  relationTests(open)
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
  it.runIf(process.env.BETTER_APPS_BENCH === "1")(
    "measures the shared workload",
    async () => {
      expect(await measureAdapter(open(), "prisma-mongodb")).toEqual({ parents: 2000, children: 8000 })
    },
    180000
  )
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
