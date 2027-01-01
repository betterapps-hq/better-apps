import { rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { DatabaseAdapter, DatabaseAdapterFactory } from "@better-apps/core"
import { transactionWrite, type SqlProvider } from "@better-apps/core/db/sql"
import mssql from "mssql"
import { createConnection } from "mysql2/promise"
import pg from "pg"
import { it, expect } from "vite-plus/test"
import { measureAdapter } from "./performance.js"
import { connectionString, fixture } from "./postgres.js"
import { registerCases, registerBenchmark } from "./selection.js"

export const providers = ["sqlite", "mysql", "pg", "mssql", "cockroachdb"] as const
export const enabled = (provider: SqlProvider) =>
  provider === "mssql" || provider === "cockroachdb"
    ? process.env.BETTER_APPS_TEST_EXTENDED === "1"
    : provider === "sqlite" || process.env.BETTER_APPS_TEST_SERVERS === "1"

/** Give each suite its own database or PostgreSQL schema. Only apply DDL from the generator under test. */
export function sqlFixture(provider: SqlProvider) {
  const f = fixture()
  const options = provider === "pg" ? { provider, schemaName: f.schemaName } : { provider }
  const file = join(tmpdir(), f.schemaName + ".sqlite")
  const mysql = { host: "127.0.0.1", port: 13306, user: "root", password: "mysql", database: f.schemaName }
  const sqlServer = {
    server: "127.0.0.1",
    port: 14339,
    requestTimeout: process.env.BETTER_APPS_PERF === "1" ? 90000 : 15000,
    user: "sa",
    password: process.env.MSSQL_SA_PASSWORD!,
    database: f.schemaName,
    options: { trustServerCertificate: true }
  }
  const crdb = "postgresql://root@127.0.0.1:26259/"
  const url = provider === "cockroachdb" ? crdb + f.schemaName + "?sslmode=disable" : connectionString
  const clear = "DELETE FROM reaction; DELETE FROM comment;"
  let close: (() => Promise<void>) | undefined
  let reset: () => Promise<void>
  async function setup(ddl: string) {
    if (provider === "pg") {
      const tables = ddl.match(/^CREATE TABLE .+$/gm) ?? []
      if (!tables.length || !tables.every((table) => table.startsWith(`CREATE TABLE "${f.schemaName}".`))) {
        throw new Error("Expected a private PostgreSQL schema.")
      }
      const pool = new pg.Pool({ connectionString })
      close = async () => {
        try {
          await pool.query(f.drop)
        } finally {
          await pool.end()
        }
      }
      reset = async () => {
        await pool.query(f.clear + " CASCADE")
      }
      await pool.query(ddl)
    } else if (provider === "mssql") {
      const admin = await new mssql.ConnectionPool({ ...sqlServer, database: "master" }).connect()
      const pool = new mssql.ConnectionPool(sqlServer)
      close = async () => {
        try {
          await pool.close()
          await admin.request().batch("DROP DATABASE IF EXISTS " + f.schemaName)
        } finally {
          await admin.close()
        }
      }
      await admin.request().batch("CREATE DATABASE " + f.schemaName + " COLLATE Latin1_General_100_BIN2")
      await pool.connect()
      reset = async () => {
        await pool.request().batch(clear)
      }
      await pool.request().batch(ddl)
    } else if (provider === "cockroachdb") {
      const admin = new pg.Pool({ connectionString: crdb + "defaultdb?sslmode=disable" })
      const pool = new pg.Pool({ connectionString: url })
      close = async () => {
        try {
          await pool.end()
          await admin.query("DROP DATABASE IF EXISTS " + f.schemaName + " CASCADE")
        } finally {
          await admin.end()
        }
      }
      await admin.query("CREATE DATABASE " + f.schemaName)
      reset = async () => {
        await pool.query(clear)
      }
      await pool.query(ddl)
    } else if (provider === "mysql") {
      const { database, ...connection } = mysql
      const client = await createConnection({ ...connection, multipleStatements: true })
      let created = false
      close = async () => {
        try {
          if (created) {
            await client.query("DROP DATABASE " + database)
          }
        } finally {
          await client.end()
        }
      }
      await client.query("CREATE DATABASE " + database + " CHARACTER SET utf8mb4 COLLATE utf8mb4_bin")
      created = true
      await client.query("USE " + database)
      reset = async () => {
        await client.query(clear)
      }
      await client.query(ddl)
    } else {
      const sqlite = new DatabaseSync(file)
      close = async () => {
        sqlite.close()
        rmSync(file, { force: true })
      }
      reset = async () => sqlite.exec(clear)
      sqlite.exec(ddl)
    }
  }
  return {
    provider,
    options,
    file,
    mysql,
    sqlServer,
    connectionString: url,
    setup,
    clear: () => reset(),
    drop: () => {
      const dispose = close
      close = undefined
      return dispose?.()
    }
  }
}

// Adapted from Better Auth's schema-diff and Kysely PostgreSQL JSON array regressions.
export function sqlSchemaTests(factory: () => DatabaseAdapterFactory) {
  it("reports an unmodeled required column using its physical name", async () => {
    const { adapterTestSchema } = await import("../src/schema.js")
    const comment = adapterTestSchema.comment!
    const fields = { ...comment.fields }
    delete fields.subjectId
    const db = factory()({ schema: { comment: { ...comment, fields } } })
    expect(await db.verifySchema!()).toEqual(["Unexpected required column comment.subject_id."])
  })
}

export function sqlTests(
  name: string,
  open: () => DatabaseAdapter,
  transaction: (run: (tx: object) => Promise<void>) => Promise<void>
) {
  registerCases(name.endsWith("-mssql"), () => {
    it("returns typed bulk rows and rolls back a later chunk on a duplicate", async () => {
      const db = open(),
        model = "comment"
      const createdAt = new Date("2026-02-14T11:34:01.123Z")
      const data = Array.from({ length: 1001 }, (_, i) => ({
        id: String(2000 - i),
        subjectId: "s",
        authorName: i % 2 ? "Alice" : null,
        score: i,
        views: Number.MAX_SAFE_INTEGER,
        pinned: i % 2 === 1,
        metadata: { i, text: "🚀" },
        tags: ["null", "x"],
        createdAt,
        updatedAt: null,
        body: i === 1 ? "日本語".repeat(3000) : "hello"
      }))
      await expect(db.createMany({ model, data: [...data.slice(0, -1), data[0]!] })).rejects.toThrow(
        /unique|duplicate|2601|2627/i
      )
      expect(await db.count({ model })).toBe(0)
      const saved = await db.createMany({ model, data })
      expect(saved.map((row) => row.id)).toEqual(data.map((row) => row.id))
      expect(saved.slice(0, 2)).toEqual(data.slice(0, 2))
    })
  })
  it("verifies the live schema created from the CLI", async () => {
    expect(await open().verifySchema!()).toEqual([])
  })
  it("round-trips the same seeded comments and reactions across providers", async () => {
    const { createDataset } = await import("./dataset.js")
    const db = open()
    const { comments, reactions } = createDataset({
      seed: 42,
      subjects: 5,
      authors: 8,
      comments: 20,
      reactions: 80,
      distribution: "skewed"
    })
    await db.createMany({ model: "comment", data: comments })
    await db.createMany({ model: "reaction", data: reactions })
    const rows = await db.findMany<{ reaction: typeof reactions }>({
      model: "comment",
      sortBy: { field: "id", direction: "asc" },
      join: { reaction: true }
    })
    expect(
      rows.map(({ reaction, ...row }) => ({ ...row, reaction: reaction.sort((a, b) => a.place - b.place) }))
    ).toEqual(
      comments.map((comment) => ({ ...comment, reaction: reactions.filter((row) => row.commentId === comment.id) }))
    )
  })
  it("returns rows in input order with exact timestamps, optional values and typed JSON", async () => {
    const db = open()
    const createdAt = new Date("2026-02-14T11:34:01.123Z")
    const model = "comment"
    const entry = { body: "a%b_C", subjectId: "s", createdAt }
    const rows = await db.createMany({
      model,
      data: [
        { ...entry, id: "b", metadata: { "a.b": true }, tags: ["one"], pinned: true },
        { ...entry, id: "a", body: "AXBYC" }
      ]
    })
    expect(rows.map((r) => r.id)).toEqual(["b", "a"])
    expect(rows[0]).toMatchObject({ createdAt, pinned: true, tags: ["one"] })
    expect(rows[1]).toMatchObject({ pinned: false, tags: null })
    for (const value of [true, 1, "true"]) {
      expect(await db.count({ model, where: [{ field: "metadata", path: "a.b", value }] })).toBe(value === true ? 1 : 0)
    }
    expect(await db.count({ model, where: [{ field: "body", operator: "contains", value: "A%b" }] })).toBe(0)
    expect(await db.count({ model, where: [{ field: "body", operator: "ends_with", value: "_C" }] })).toBe(1)
    expect(await db.count({ model, where: [{ field: "createdAt", value: createdAt }] })).toBe(2)
    expect(await db.findMany({ model, select: ["id"], offset: 1, sortBy: { field: "id", direction: "asc" } })).toEqual([
      { id: "b" }
    ])
  })
  it("keeps brackets literal and clears optional values", async () => {
    const db = open(),
      model = "comment"
    await db.createMany({
      model,
      data: [
        { id: "1", subjectId: "s", body: "abc" },
        { id: "2", subjectId: "s", body: "a[b]c", authorName: "someone" }
      ]
    })
    const where = [{ field: "body", operator: "contains", value: "[b]" }] as const
    expect(await db.count({ model, where })).toBe(1)
    expect(await db.update({ model, where, update: { authorName: null } })).toMatchObject({ id: "2", authorName: null })
  })
  it("binds OR groups in SQL order and counts no-op writes as matches", async () => {
    const db = open()
    const model = "comment"
    const data = { id: "b", body: "hello", subjectId: "s" }
    await db.create({ model, data })
    const where = [
      { field: "id", value: "b", connector: "OR" },
      { field: "subjectId", value: "s" },
      { field: "id", value: "a", connector: "OR" }
    ] as const
    expect(await db.updateMany({ model, where, update: { body: "hello" } })).toBe(1)
    expect((await db.update({ model, where, update: { id: "new" } }))?.id).toBe("new")
    expect(await db.deleteMany({ model, where })).toBe(0)
  })

  it("rolls back a guarded decrement and consumption with the caller transaction", async () => {
    const db = open()
    const model = "comment"
    await db.createMany({ model, data: ["a", "b"].map((id) => ({ id, subjectId: "s", body: "open", score: 1 })) })
    const where = (value: string) => [
      { field: "id", value },
      { field: "score", value: 1 }
    ]
    const abort = new Error("abort after both writes")
    await expect(
      transaction(async (tx) => {
        const bound = db.withTransaction(tx)
        expect(await bound.incrementOne({ model, where: where("a"), increment: { score: -1 } })).toMatchObject({
          id: "a",
          score: 0
        })
        expect(await bound.consumeOne({ model, where: where("b") })).toMatchObject({ id: "b", score: 1 })
        expect(await bound.count({ model })).toBe(1)
        throw abort
      })
    ).rejects.toThrow(abort)
    expect(await db.findMany({ model, select: ["id", "score"], sortBy: { field: "id", direction: "asc" } })).toEqual([
      { id: "a", score: 1 },
      { id: "b", score: 1 }
    ])
  })
  it("guards a concurrent update without a primary key and only returns the winning row", async () => {
    const db = open()
    const model = "comment"
    await db.create({ model, data: { id: "one", subjectId: "s", body: "open" } })
    const attempts = await Promise.all(
      ["a", "b"].map((body) => db.update({ model, where: [{ field: "body", value: "open" }], update: { body } }))
    )
    expect(attempts.filter(Boolean)).toHaveLength(1)
    expect(await db.findOne({ model, where: [{ field: "id", value: "one" }] })).toEqual(attempts.find(Boolean))
  })
  it("rolls back a losing batch without losing the outer transaction", async () => {
    const db = open()
    await transaction(async (tx) => {
      const inside = db.withTransaction(tx)
      const model = "comment"
      await inside.create({ model, data: { id: "kept", body: "hello", subjectId: "s" } })
      const lose = transactionWrite(async (current) => {
        await db.withTransaction(current).create({ model, data: { id: "lost", body: "hello", subjectId: "s" } })
        return 0
      })
      expect(await inside.batchWith({ queries: [lose], operations: [] })).toBe(false)
    })
    expect(await db.findMany({ model: "comment", select: ["id"] })).toEqual([{ id: "kept" }])
  })
  registerBenchmark(() => {
    it("measures the shared workload", async () => {
      expect(await measureAdapter(open(), name)).toEqual({ parents: 2000, children: 8000 })
    }, 180000)
  })
  it("binds changes to an external transaction and rolls back losing batches", async () => {
    const db = open()
    await expect(
      transaction(async (tx) => {
        await db.withTransaction(tx).create({ model: "comment", data: { id: "x", body: "hello", subjectId: "y" } })
        throw new Error("undo")
      })
    ).rejects.toThrow(/undo/)
    expect(await db.count({ model: "comment" })).toBe(0)
    expect(
      await db.batchWith({
        queries: [
          transactionWrite(async (tx) => {
            await db.withTransaction(tx).create({ model: "comment", data: { id: "x", body: "hello", subjectId: "y" } })
            return 0
          })
        ],
        operations: []
      })
    ).toBe(false)
    expect(await db.count({ model: "comment" })).toBe(0)
  })
}
