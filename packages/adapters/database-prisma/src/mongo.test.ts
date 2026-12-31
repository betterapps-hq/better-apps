import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, dirname } from "node:path"
import { runAdapterTests, adapterTestSchema as schema } from "@better-apps/adapter-test"
import { generateTables } from "@better-apps/cli"
import { it, describe, beforeAll, beforeEach, afterAll, expect } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { prismaAdapter, transactionWrite, type MongoDatabase } from "./index.js"
const require = createRequire(import.meta.url)

interface Client extends MongoDatabase {
  $disconnect(): Promise<void>
  $runCommandRaw(command: object): Promise<unknown>
  comment: { deleteMany(): Promise<unknown> }
  reaction: { deleteMany(): Promise<unknown> }
}
function mongoFixture(objectId: boolean | readonly string[]) {
  const schemaForRun = fullRun ? featureSchema : schema
  const options = { provider: "mongodb", objectId } as const
  let db: Client
  const open = () => prismaAdapter(db, options)({ schema: schemaForRun })
  beforeAll(async () => {
    const { code } = await generateTables({
      database: prismaAdapter(
        {
          async $transaction() {
            throw new Error("schema only")
          }
        },
        options
      ),
      tables: schemaForRun
    })
    const folder = ".generated/mongodb-" + String(objectId) + (fullRun ? "-features" : "")
    mkdirSync(folder, { recursive: true })
    const file = join(folder, "schema.prisma")
    const provider =
      "node " + JSON.stringify(require.resolve("prisma-mongo-client/generator-build").replaceAll("\\", "/"))
    writeFileSync(
      file,
      `generator client {
  provider = ${JSON.stringify(provider)}
  output = "./client"
}
datasource db {
  provider = "mongodb"
  url = env("DATABASE_URL")
}
${code}`
    )
    const bin = join(dirname(require.resolve("prisma-mongo-cli/package.json")), "build", "index.js")
    const url =
      "mongodb://127.0.0.1:27019/adapter_" +
      crypto.randomUUID().replaceAll("-", "") +
      "?directConnection=true&replicaSet=rs0"
    for (const args of [["generate"], ["db", "push", "--skip-generate"]]) {
      execFileSync(process.execPath, [bin, ...args, "--schema", file], {
        env: { ...process.env, DATABASE_URL: url },
        stdio: "pipe"
      })
    }

    const { PrismaClient } = require("../" + folder + "/client") as {
      PrismaClient: new (config: { datasourceUrl: string; transactionOptions?: { timeout: number } }) => Client
    }
    db = new PrismaClient({ datasourceUrl: url, ...(fullRun ? { transactionOptions: { timeout: 120000 } } : {}) })
    const { mongoUniqueIndexes } = await import("../../../tooling/cli/src/prisma.js")
    const { sqlTables } = await import("../../../tooling/cli/src/sql-schema.js")
    const ids = objectId === true ? Object.keys(schemaForRun) : objectId || []
    for (const commands of mongoUniqueIndexes(sqlTables(schemaForRun, "mongodb"), ids)) {
      for (const command of commands) {
        await db.$runCommandRaw(command)
      }
    }
  }, 90000)
  if (!fullRun) {
    beforeEach(async () => {
      await db.reaction.deleteMany()
      await db.comment.deleteMany()
    })
  }
  afterAll(async () => {
    if (db) {
      try {
        await db.$runCommandRaw({ dropDatabase: 1 })
      } finally {
        await db.$disconnect()
      }
    }
  })

  it("verifies the live schema created from the CLI", async () => {
    expect(await open().verifySchema!()).toEqual([])
  })

  return { open, client: () => db }
}
describe.runIf(process.env.BETTER_APPS_TEST_EXTENDED === "1")("MongoDB with ObjectId", () => {
  const { client, open } = mongoFixture(true)
  if (fullRun) {
    return featureCase("prisma-objectid", open)
  }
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
