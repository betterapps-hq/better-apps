import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { it, expect } from "vite-plus/test"
import { adapterTestSchema as schema } from "../../../tooling/adapter-test/src/index.js"
import { statement } from "./sql-query.js"
import { sqlAdapter, type SqlConnection } from "./sql.js"

it("preserves JSON primitives in SQLite without converting ordinary boolean columns to JSON", async () => {
  const db = new DatabaseSync(":memory:")
  db.exec(
    "CREATE TABLE comment(id TEXT PRIMARY KEY,subject_id,body,author,score,views,pinned,tags,metadata,created_at,updated_at)"
  )
  const conn: SqlConnection = {
    client: db,
    bind: () => conn,
    transaction: (run) => run(conn),
    async query(sql, parameters) {
      return db.prepare(sql).all(...(parameters as SQLInputValue[]))
    },
    async execute(sql, parameters) {
      return Number(db.prepare(sql).run(...(parameters as SQLInputValue[])).changes)
    }
  }
  const adapter = sqlAdapter("sqlite", conn, { provider: "sqlite" })({ schema })
  const model = "comment"
  try {
    const values = ["123", "true", "null", "plain text", "", 123, true, false, null]
    for (const [i, metadata] of values.entries()) {
      const id = String(i)
      const data = { id, subjectId: "s", body: "text", metadata, pinned: true }
      expect(await adapter.create({ model, data })).toMatchObject(data)
      expect(await adapter.findOne({ model, where: [{ field: "id", value: id }] })).toMatchObject(data)
      expect(db.prepare("SELECT metadata, pinned FROM comment WHERE id=?").get(id)).toEqual({
        metadata: metadata === null ? null : JSON.stringify(metadata),
        pinned: 1
      })
    }
  } finally {
    db.close()
  }
})

it("compiles mixed SQLite writes as one request and decodes their results in order", async () => {
  const db = new DatabaseSync(":memory:")
  db.exec(
    "CREATE TABLE comment(id TEXT PRIMARY KEY,subject_id,body,author,score,views,pinned,tags,metadata,created_at,updated_at)"
  )
  const fail = (): never => {
    throw new Error("Extra round trip")
  }
  const conn: SqlConnection = {
    client: db,
    bind: fail,
    query: fail,
    execute: fail,
    transaction: fail,
    async sqliteBatch(_, statements) {
      return statements.map(({ sql, parameters }) => ({
        results: db.prepare(sql).all(...(parameters as SQLInputValue[]))
      }))
    }
  }
  const adapter = sqlAdapter("sqlite", conn, { provider: "sqlite" })({ schema })
  const model = "comment",
    where = [{ field: "id", value: "a" }]
  const data = { id: "a", body: "before", subjectId: "s" }
  try {
    expect(
      await adapter.batch([
        { type: "create", model, data },
        { type: "createMany", model, data: Array.from({ length: 110 }, (_, i) => ({ ...data, id: String(i) })) },
        { type: "update", model, where, update: { body: "after" } },
        { type: "incrementOne", model, where, increment: { score: 3 } },
        { type: "updateMany", model, where, update: { body: "new" } },
        { type: "deleteMany", model, where }
      ])
    ).toEqual([
      expect.objectContaining({ body: "before" }),
      110,
      expect.objectContaining({ body: "after" }),
      expect.objectContaining({ score: 3 }),
      1,
      1
    ])
  } finally {
    db.close()
  }
})

it("binds SQL Server JSON keys, typed values and escaped pattern characters", () => {
  const query = statement("mssql", undefined, "@P")
  const where = query.filter([
    { type: "json", column: "metadata", path: "key.name", values: [1, true, "1"], connector: "AND" },
    { type: "field", column: "body", value: "[x]%", operator: "contains", mode: "sensitive", connector: "AND" }
  ])
  expect(where).toContain("OPENJSON")
  expect(where).not.toContain("key.name")
  expect(where).toContain("@P7")
  expect(query.parameters).toEqual(["key.name", 1, "key.name", "true", "key.name", "1", "%![x]!%%"])
})
