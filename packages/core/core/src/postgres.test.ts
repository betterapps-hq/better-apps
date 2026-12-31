import { PGlite, type Transaction } from "@electric-sql/pglite"
import { expect, it, beforeAll, beforeEach, afterAll } from "vite-plus/test"
import { adapterTestSchema as schema, runAdapterTests } from "../../../tooling/adapter-test/src/index.js"
import { fixture } from "../../../tooling/adapter-test/test/postgres.js"
import type { Row } from "./index.js"
import { sqlAdapter, transactionWrite, type SqlConnection } from "./sql.js"

const f = fixture()
const pg = new PGlite()
function bind(client: object): SqlConnection {
  const database = client as PGlite | Transaction
  const connection: SqlConnection = {
    client,
    query: async (sql, params) => (await database.query<Row>(sql, params)).rows,
    execute: async (sql, params) => (await database.query(sql, params)).affectedRows ?? 0,
    transaction: (run) => (client === pg ? pg.transaction((tx) => run(bind(tx))) : run(connection)),
    bind
  }
  return connection
}
beforeAll(async () => {
  await pg.exec(f.setup)
}, 30000)
beforeEach(async () => {
  await pg.exec(f.clear)
})
afterAll(async () => pg.close())
const open = () => sqlAdapter("pglite", bind(pg), { schemaName: f.schemaName })({ schema })
runAdapterTests(it, open)

const model = "comment"
const data = { id: "a", subjectId: "general", body: "50%_!" }
it("binds literal text, preserves omitted optional fields and compares case-insensitively", async () => {
  const db = open()
  const secret = "O'Connor"
  const rows = await db.createMany({
    model,
    data: [
      { ...data, authorName: secret, tags: ["one"] },
      { ...data, id: "b", body: "50xy!" }
    ]
  })
  expect(rows.map((row) => row.authorName)).toEqual([secret, null])
  const where = [
    { field: "body", operator: "starts_with", value: "50%_" },
    { field: "authorName", value: "o'connor", mode: "insensitive" }
  ] as const
  expect(await db.findMany({ model, where, select: ["id"] })).toEqual([{ id: "a" }])
  expect(await db.count({ model, where: [{ field: "authorName", value: null }] })).toBe(1)
  expect(await db.count({ model, where: [{ field: "id", operator: "not_in", value: [] }] })).toBe(2)
  expect(await db.count({ model, where: [{ field: "id", operator: "in", value: [] }] })).toBe(0)
  expect(
    await db.findMany({ model, sortBy: { field: "id", direction: "asc" }, offset: 1, limit: 1, select: ["id"] })
  ).toEqual([{ id: "b" }])
})
it("runs an application write and all dependent operations in the same transaction", async () => {
  const db = open()
  const where = [{ field: "id", value: "a" }]
  const insert = transactionWrite<Transaction>(async (tx) => {
    await db.withTransaction(tx).create({ model, data })
    return 1
  })
  await expect(
    db.batchWith({ queries: [insert], operations: [{ type: "create", model, data }] })
  ).rejects.toMatchObject({ code: "23505" })
  expect(await db.count({ model })).toBe(0)
  expect(
    await db.batchWith({ queries: [transactionWrite(async () => 0)], operations: [{ type: "create", model, data }] })
  ).toBe(false)
  expect(await db.count({ model })).toBe(0)
  await expect(db.batchWith({ queries: [insert, {}], operations: [] })).rejects.toThrow(/transactionWrite/)
  expect(
    await db.batchWith({
      queries: [insert],
      operations: [{ type: "incrementOne", model, where, increment: { score: 1 } }]
    })
  ).toBe(true)
  expect((await db.update({ model, where, update: { body: "b" } }))?.score).toBe(1)
  expect(await db.deleteMany({ model, where })).toBe(1)
  expect(
    await db.batch([
      { type: "createMany", model, data: [data, { ...data, id: "b" }] },
      { type: "deleteMany", model, where }
    ])
  ).toEqual([2, 1])
})

it("checks catalog drift without modifying the database", async () => {
  const factory = sqlAdapter("pglite", bind(pg), { schemaName: f.schemaName })
  const changed = factory({
    schema: {
      comment: {
        modelName: "comment",
        fields: {
          authorName: { type: "number", fieldName: "author" },
          body: { type: "string", required: false },
          extra: { type: "string" }
        },
        indexes: [{ fields: ["body"], unique: true }]
      },
      missing: { modelName: "missing", fields: {} }
    }
  })
  expect(await changed.verifySchema!()).toEqual([
    "Incompatible column comment.author. Expected number, found text.",
    "Column comment.author allows null.",
    "Column comment.body must accept null.",
    "Missing column comment.extra.",
    "Missing unique index on comment (body).",
    "Missing table missing."
  ])
  expect(await open().verifySchema!()).toEqual([])
})
it("fetches a page and its children in one query", async () => {
  await open().create({ model, data })
  const connection = bind(pg)
  const statements: string[] = []
  const db = sqlAdapter(
    "pglite",
    {
      ...connection,
      query: (sql, params) => {
        statements.push(sql)
        return connection.query(sql, params)
      }
    },
    { schemaName: f.schemaName }
  )({ schema })
  expect(await db.findMany({ model, select: ["id"], join: { reaction: true } })).toEqual([{ id: "a", reaction: [] }])
  expect(statements).toHaveLength(1)
})

it("limits CockroachDB child groups to the current cursor page", async () => {
  await open().createMany({ model, data: ["a", "b", "c"].map((id) => ({ ...data, id })) })
  await open().createMany({
    model: "reaction",
    data: ["a", "b", "b", "c"].map((commentId, i) => ({ id: String(i), commentId, emoji: "ok", place: i }))
  })
  await pg.transaction(async (tx) => {
    await tx.exec('SET LOCAL search_path TO "' + f.schemaName + '"')
    const connection = bind(tx)
    const statements: string[] = []
    const db = sqlAdapter(
      "cockroach",
      {
        ...connection,
        query: (sql, params) => {
          statements.push(sql)
          return connection.query(sql, params)
        }
      },
      { provider: "cockroachdb" }
    )({ schema })
    const result = await db.findMany({
      model,
      select: ["id"],
      sortBy: { field: "id", direction: "desc" },
      after: { id: "c" },
      limit: 1,
      join: { reaction: { limit: 1 } }
    })
    expect(result).toMatchObject([{ id: "b", reaction: [{ commentId: "b" }] }])
    expect(statements).toHaveLength(1)
    expect(statements[0]).toContain("AS MATERIALIZED")
  })
})
