import { DatabaseSync } from "node:sqlite"
import { inspect } from "node:util"
import { runAdapterTests } from "@better-apps/adapter-test"
import type { DatabaseAdapter, DatabaseLimits, JsonWhere, Row, Where, WriteOperation } from "better-apps"
import { sql, type SQL } from "drizzle-orm"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"
import { index, mysqlTable, varchar } from "drizzle-orm/mysql-core"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql-proxy"
import { customType, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { guardedWriteTests } from "../../../tooling/adapter-test/test/guarded-writes.js"
import { jsonMembershipTests, jsonStringFilterTests } from "../../../tooling/adapter-test/test/json-membership.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { databases, schema, tablesOf, type TestDatabase } from "../test/databases.js"
import { drizzleAdapter, type DrizzleAdapterConfig } from "./index.js"

// Batches report the database's error as is. Drizzle wraps the error of a single query and names the query.
const duplicateId =
  /UNIQUE constraint failed: comment\.id|duplicate key value violates unique constraint "comment_pkey"|Duplicate entry .+ for key 'comment\.PRIMARY'|Failed query: insert into/
/** An id that's text in the app and a number in the database. */
const ownId = customType<{ data: string; driverData: number }>({
  dataType: () => "integer",
  toDriver: Number,
  fromDriver: String
})
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe.each(databases)("drizzleAdapter on $name", ({ name, connect, dispose, unavailable }) => {
  let database: TestDatabase
  let adapter: DatabaseAdapter

  const createAdapter = (config: Partial<DrizzleAdapterConfig> = {}) =>
    drizzleAdapter(database.db, { provider: database.provider, ...database.config, ...config })({ schema })
  const addComment = (data: Row) =>
    adapter.create({ model: "comment", data: { subjectId: "post", body: "Hi", ...data } })
  const ids = (rows: Row[]) => rows.map((row) => row.id)

  beforeEach(async ({ skip }) => {
    skip(unavailable !== undefined, unavailable)
    database = await connect()
    adapter = createAdapter()
  })
  afterEach(async () => {
    if (unavailable === undefined) {
      await database.close?.()
    }
  })
  afterAll(async () => dispose?.())

  runAdapterTests(it, () => adapter)
  outputTransformTests(it, (tables) =>
    drizzleAdapter(database.db, { provider: database.provider, ...database.config })({ schema: tables })
  )
  jsonStringFilterTests(() => adapter, name === "PostgreSQL" ? "public" : undefined)
  if (name === "MySQL" || name === "PostgreSQL") {
    jsonMembershipTests(() => adapter, name === "PostgreSQL" ? "public" : undefined)
  }
  if (name === "PostgreSQL") {
    guardedWriteTests(() => adapter, "public")
  }
  it.skipIf(name === "MySQL dialect on SQLite")("verifies the live schema", async () => {
    expect(await adapter.verifySchema!()).toEqual([])
  })
  it.runIf(process.env.BETTER_APPS_BENCH === "1")(
    "measures the shared workload",
    async () => {
      expect(await measureAdapter(adapter, name)).toEqual({ parents: 2000, children: 8000 })
    },
    180000
  )

  describe("create", () => {
    it("generates an id, applies defaults and reads values back as their field types", async () => {
      const created = await addComment({ tags: ["a", "b"], metadata: { edited: false }, authorName: "Ada" })
      expect(created).toMatchObject({
        subjectId: "post",
        body: "Hi",
        authorName: "Ada",
        score: 0,
        pinned: false,
        tags: ["a", "b"],
        metadata: { edited: false },
        updatedAt: null
      })
      expect(created.id).toMatch(uuid)
      expect(created.createdAt).toBeInstanceOf(Date)
      expect(
        await adapter.findOne({ model: "comment", where: [{ field: "id", value: created.id as string }] })
      ).toEqual(created)
    })

    it("keeps an optional onUpdate column null when the input transform returns undefined", async () => {
      const comment = schema.comment!
      const updatedAt = { ...comment.fields.updatedAt!, transform: { input: () => undefined } }
      const db = drizzleAdapter(database.db, { provider: database.provider, ...database.config })({
        schema: { ...schema, comment: { ...comment, fields: { ...comment.fields, updatedAt } } }
      })
      const data = { id: "unmodified", subjectId: "post", body: "Hi" }
      await db.create({ model: "comment", data })
      expect(await db.findOne({ model: "comment", where: [{ field: "id", value: data.id }] })).toMatchObject({
        updatedAt: null
      })
    })

    it("stores JSON and lists as JSON, not as a JSON string of it", async () => {
      await addComment({ tags: ["a", "b"], metadata: { edited: false } })
      // Drizzle's own reads return the value for a column that parses JSON, and the JSON text for one that doesn't.
      const { comment } = database.schema as Record<string, { tags: unknown; metadata: unknown }>
      const select = database.db.select as (fields: object) => { from(table: unknown): Promise<Row[]> }
      const [row] = await select.call(database.db, { tags: comment!.tags, metadata: comment!.metadata }).from(comment)
      const decode = (value: unknown) => (typeof value === "string" ? (JSON.parse(value) as unknown) : value)
      expect(decode(row!.tags)).toEqual(["a", "b"])
      expect(decode(row!.metadata)).toEqual({ edited: false })
    })

    it("reads back a JSON string that looks like another JSON value", async () => {
      const created = await addComment({ metadata: "123", tags: ["true"] })
      const found = await adapter.findOne({ model: "comment", where: [{ field: "id", value: created.id as string }] })
      // Drizzle's json and jsonb columns parse a string the Postgres driver already decoded, so "123" becomes 123.
      expect(found).toMatchObject({ metadata: database.provider === "pg" ? 123 : "123", tags: ["true"] })
    })

    it("reads a bigint field back as a number, past what 32 bits hold", async () => {
      const views = 3_000_000_000
      expect(await addComment({ id: "c1", views })).toMatchObject({ views })
      const [batched] = await adapter.batch([
        { type: "create", model: "comment", data: { id: "c2", subjectId: "post", body: "Hi", views: views + 1 } }
      ])
      expect(batched).toMatchObject({ views: views + 1 })
      const found = await adapter.findMany({
        model: "comment",
        where: [{ field: "views", operator: "gt", value: views }]
      })
      expect(found).toMatchObject([{ id: "c2", views: views + 1 }])
    })

    it("keeps a given id and accepts dates sent as strings", async () => {
      const created = await addComment({ id: "c1", createdAt: "2026-01-02T03:04:05.678Z" })
      expect(created.id).toBe("c1")
      expect(created.createdAt).toEqual(new Date("2026-01-02T03:04:05.678Z"))
    })

    it("uses a custom id generator", async () => {
      adapter = createAdapter({ generateId: () => "custom" })
      expect((await addComment({})).id).toBe("custom")
    })

    it("rejects unknown models and fields", async () => {
      await expect(adapter.create({ model: "post", data: {} })).rejects.toThrow('There\'s no "post" table.')
      await expect(addComment({ title: "Hi" })).rejects.toThrow('The "comment" model has no "title" field')
    })

    it("names a table missing from the Drizzle schema", async () => {
      adapter = createAdapter({ schema: {} })
      await expect(addComment({})).rejects.toThrow('The Drizzle schema has no "comment" table')
    })
  })

  describe("createMany", () => {
    it.runIf(["PostgreSQL", "Neon over HTTP", "Neon over WebSockets"].includes(name))(
      "rolls back a duplicate after a JSON payload boundary",
      async () => {
        const rows = Array.from({ length: 80 }, (_, i) => ({
          id: String(i),
          subjectId: "s",
          body: "a".repeat(8000),
          updatedAt: null,
          createdAt: new Date(0),
          pinned: false,
          score: 0
        }))
        await expect(adapter.createMany({ model: "comment", data: [...rows, rows[0]!] })).rejects.toThrow(duplicateId)
        expect(await adapter.count({ model: "comment" })).toBe(0)
        expect(ids(await adapter.createMany({ model: "comment", data: rows }))).toEqual(ids(rows))
      }
    )
    it("creates rows in order across several statements", async () => {
      const data = Array.from({ length: 25 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: `${index}` }))
      const created = await adapter.createMany({ model: "comment", data })
      expect(ids(created)).toEqual(data.map((row) => row.id))
      expect(await adapter.count({ model: "comment" })).toBe(25)
    })

    it("creates none when one row fails", async () => {
      await addComment({ id: "c24" })
      const data = Array.from({ length: 25 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: `${index}` }))
      await expect(adapter.createMany({ model: "comment", data })).rejects.toThrow(duplicateId)
      expect(await adapter.count({ model: "comment" })).toBe(1)
    })

    it("says what went wrong without what was being saved", async () => {
      await addComment({ id: "a" })
      const data = { id: "a", subjectId: "post", body: "Robin's own words", authorName: "Robin" }

      const error = await adapter.create({ model: "comment", data }).then(
        () => null,
        (thrown: unknown) => thrown
      )

      const said = inspect(error, { depth: 10, showHidden: true })
      // Drizzle only adds the query to it for a driver that answers with promises.
      expect(said).toMatch(/insert into|UNIQUE constraint failed: comment\.id/)
      expect(said).not.toContain("Robin")
    })

    it("keeps what's empty apart from what has a default", async () => {
      const row = { subjectId: "post", body: "Hi" }
      const created = await adapter.createMany({
        model: "comment",
        data: [
          { id: "a", ...row, authorName: null, metadata: null },
          { id: "b", ...row, authorName: "Ada", metadata: { edited: true } },
          { id: "c", ...row }
        ]
      })
      expect(created).toMatchObject([
        { id: "a", authorName: null, metadata: null, score: 0 },
        { id: "b", authorName: "Ada", metadata: { edited: true }, score: 0 },
        { id: "c", authorName: null, metadata: null, score: 0 }
      ])
    })

    it("returns nothing for no rows", async () => {
      expect(await adapter.createMany({ model: "comment", data: [] })).toEqual([])
    })

    it("keeps every kind of value in many rows at once", async () => {
      const values: Row[] = [
        { authorName: `it's "quoted" \\ and\nnew`, score: -5, views: Number.MAX_SAFE_INTEGER },
        { body: "🏺 é 日本", pinned: true, tags: ["a,b", 'c"d'], metadata: { level: 1, list: [null, "x"] } },
        { body: "", tags: [], metadata: "123", createdAt: new Date("2001-07-20T20:17:40.123Z") },
        { updatedAt: new Date("2027-03-28T01:30:00.000Z"), metadata: null }
      ]
      const data = Array.from({ length: 200 }, (_, index) => ({
        id: `c${index}`,
        subjectId: "post",
        body: "Hi",
        createdAt: new Date(Date.UTC(2027, 0, 1) + index),
        updatedAt: null,
        ...values[index % values.length]
      }))
      const many = await adapter.createMany({ model: "comment", data })
      const one: Row[] = []
      for (const row of data.slice(0, values.length)) {
        one.push(await addComment({ ...row, id: `one of ${row.id}` }))
      }
      expect(many.slice(0, values.length)).toEqual(one.map((row, index) => ({ ...row, id: `c${index}` })))
      expect(await adapter.findMany({ model: "comment", where: [{ field: "id", value: "c199" }] })).toEqual([many[199]])
      expect(ids(many)).toEqual(ids(data))
    })
  })

  describe("many rows on SQLite", () => {
    const countInserts = async (data: readonly Row[]) => {
      const insert = vi.spyOn(database.db as { insert: (table: unknown) => unknown }, "insert")
      await adapter.createMany({ model: "comment", data })
      return insert.mock.calls.length
    }
    const rows = (body: string, length = 500) =>
      Array.from({ length }, (_, index) => ({ id: `c${index}`, subjectId: "post", body, metadata: { index } }))

    it("go in one statement, however many there are", async ({ skip }) => {
      skip(database.provider !== "sqlite", "Only SQLite limits the values in a statement")
      expect(await countInserts(rows("it's 🏺"))).toBe(1)
      expect(await adapter.count({ model: "comment" })).toBe(500)
    })

    it("go in several when their text is too large for one value", async ({ skip }) => {
      skip(database.provider !== "sqlite", "Only SQLite limits the size of a value")
      const large = rows("日".repeat(50_000), 30)
      expect(await countInserts(large)).toBe(3)
      const found = await adapter.findMany({ model: "comment", select: ["body"] })
      expect(found.every(({ body }) => body === large[0]!.body)).toBe(true)
    })

    it("change in one statement by their ids, and in several when the text is too large", async ({ skip }) => {
      skip(database.provider !== "sqlite", "Only SQLite takes several updates as one")
      const data = Array.from({ length: 200 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: "Hi" }))
      await adapter.createMany({ model: "comment", data })
      const change = async (bodyOf: (index: number) => string) => {
        const update = vi.spyOn(database.db as { update: (table: unknown) => unknown }, "update")
        await adapter.batch(
          data.map(({ id }, index) => ({
            type: "updateMany",
            model: "comment",
            where: [{ field: "id", value: id }],
            update: { body: bodyOf(index) }
          }))
        )
        const statements = update.mock.calls.length
        update.mockRestore()
        return statements
      }
      expect(await change((index) => `${index}`)).toBe(1)
      expect(await change((index) => `${index}`.repeat(4000))).toBeGreaterThan(1)
      const found = await adapter.findOne({ model: "comment", where: [{ field: "id", value: "c199" }] })
      expect(found?.body).toBe("199".repeat(4000))
    })

    it("change in one statement when each update has the same other conditions", async ({ skip }) => {
      skip(database.provider !== "sqlite", "Only SQLite takes several updates as one")
      const data = Array.from({ length: 200 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: "Hi" }))
      await adapter.createMany({ model: "comment", data })
      const update = vi.spyOn(database.db as { update: (table: unknown) => unknown }, "update")
      await adapter.batch(
        data.map(({ id }, index) => ({
          type: "updateMany",
          model: "comment",
          where: [
            { field: "id", value: id },
            { field: "body", operator: "in", value: ["Hi", "Hello"] },
            { field: "authorName", value: null, connector: "OR" },
            { field: "authorName", value: "Ada", connector: "OR" }
          ],
          update: { score: index }
        }))
      )
      expect(update.mock.calls.length).toBe(1)
      update.mockRestore()
      const found = await adapter.findOne({ model: "comment", where: [{ field: "id", value: "c199" }] })
      expect(found?.score).toBe(199)
    })

    it("keep text that JSON can't hold", async ({ skip }) => {
      skip(database.provider !== "sqlite", "PostgreSQL takes no zero bytes")
      await countInserts(rows("before\0after"))
      const found = await adapter.findMany({ model: "comment", select: ["body"] })
      expect(new Set(found.map(({ body }) => body))).toEqual(new Set(["before\0after"]))
    })
  })

  describe("findOne and findMany", () => {
    beforeEach(async () => {
      await addComment({ id: "a", subjectId: "x", score: 1, body: "100% sure", authorName: "Ada" })
      await addComment({ id: "b", subjectId: "x", score: 1, body: "1000 sure" })
      await addComment({ id: "c", subjectId: "y", score: 2, body: "a_b", pinned: true })
      await addComment({ id: "d", subjectId: "y", score: 2, body: "axb" })
      await addComment({ id: "e", subjectId: "z", score: 2, body: "Hello" })
    })

    it("selects only the requested fields", async () => {
      expect(
        await adapter.findOne({
          model: "comment",
          where: [{ field: "id", value: "a" }],
          select: ["body", "authorName"]
        })
      ).toEqual({ body: "100% sure", authorName: "Ada" })
    })

    it("returns null when no row matches", async () => {
      expect(await adapter.findOne({ model: "comment", where: [{ field: "id", value: "nope" }] })).toBeNull()
    })

    it.each([
      [[{ field: "score", operator: "gt", value: 1 }], ["c", "d", "e"]],
      [[{ field: "score", operator: "gte", value: "2" }], ["c", "d", "e"]],
      [[{ field: "score", operator: "lt", value: 2 }], ["a", "b"]],
      [[{ field: "score", operator: "lte", value: 1 }], ["a", "b"]],
      [[{ field: "subjectId", operator: "ne", value: "y" }], ["a", "b", "e"]],
      [[{ field: "subjectId", operator: "in", value: ["x", "z"] }], ["a", "b", "e"]],
      [[{ field: "subjectId", operator: "not_in", value: ["x", "z"] }], ["c", "d"]],
      [[{ field: "authorName", value: null }], ["b", "c", "d", "e"]],
      [[{ field: "author", operator: "ne", value: null }], ["a"]],
      [[{ field: "pinned", value: "true" }], ["c"]],
      [[{ field: "body", operator: "contains", value: "0%" }], ["a"]],
      [[{ field: "body", operator: "contains", value: "a_b" }], ["c"]],
      [[{ field: "body", operator: "starts_with", value: "a_" }], ["c"]],
      [[{ field: "body", operator: "ends_with", value: "% sure" }], ["a"]],
      [[{ field: "body", value: "HELLO", mode: "insensitive" }], ["e"]],
      [[{ field: "body", operator: "ne", value: "HELLO", mode: "insensitive" }], ["a", "b", "c", "d"]],
      [[{ field: "body", operator: "in", value: ["HELLO", "AXB"], mode: "insensitive" }], ["d", "e"]],
      [[{ field: "body", operator: "not_in", value: ["HELLO", "AXB"], mode: "insensitive" }], ["a", "b", "c"]],
      [[{ field: "body", operator: "in", value: [], mode: "insensitive" }], []],
      [[{ field: "body", operator: "not_in", value: [], mode: "insensitive" }], ["a", "b", "c", "d", "e"]],
      [[{ field: "body", operator: "starts_with", value: "HE", mode: "insensitive" }], ["e"]],
      [
        [
          { field: "score", value: 2 },
          { field: "subjectId", value: "x", connector: "OR" },
          { field: "subjectId", value: "z", connector: "OR" }
        ],
        ["e"]
      ]
    ] as const)("filters with %j", async (where, expected) => {
      const rows = await adapter.findMany({ model: "comment", where, sortBy: { field: "id", direction: "asc" } })
      expect(ids(rows)).toEqual(expected)
    })

    const findText = async (operator: "contains" | "starts_with" | "ends_with", value: string, mode?: "insensitive") =>
      ids(await adapter.findMany({ model: "comment", where: [{ field: "body", operator, value, mode }] }))

    it("ignores capitals in text when it's told to", async () => {
      expect(await findText("contains", "ELL", "insensitive")).toEqual(["e"])
      expect(await findText("ends_with", "LLO", "insensitive")).toEqual(["e"])
    })

    it("counts capitals in text otherwise", async ({ skip }) => {
      skip(database.provider === "mysql", "In MySQL, the column's collation decides.")
      expect(await findText("contains", "ELL")).toEqual([])
      expect(await findText("contains", "ell")).toEqual(["e"])
      expect(await findText("starts_with", "he")).toEqual([])
      expect(await findText("ends_with", "LLO")).toEqual([])
    })

    it("searches for text longer than D1 allows in a LIKE pattern", async () => {
      const address = `${"long".repeat(20)}@client.example`
      await addComment({ id: "f", body: `From ${address} today` })
      expect(await findText("contains", address)).toEqual(["f"])
      expect(await findText("starts_with", `From ${address}`)).toEqual(["f"])
      expect(await findText("ends_with", `${address} today`)).toEqual(["f"])
      expect(await findText("ends_with", `Much more before it. From ${address} today`)).toEqual([])
    })

    it("finds the same with a long list of values", async () => {
      const find = async (field: string, operator: "in" | "not_in", value: (string | number | Date)[]) => {
        const where: Where[] = [{ field, operator, value }]
        return ids(await adapter.findMany({ model: "comment", where, sortBy: { field: "id", direction: "asc" } }))
      }
      const others = Array.from({ length: 150 }, (_, index) => `it's "${index}"`)
      expect(await find("subjectId", "in", ["x", ...others, "z"])).toEqual(["a", "b", "e"])
      expect(await find("subjectId", "not_in", ["x", ...others, "z"])).toEqual(["c", "d"])
      expect(await find("score", "in", [2, 3, 4, 5, 6, 7])).toEqual(["c", "d", "e"])
      const { createdAt } = (await adapter.findOne({ model: "comment", where: [{ field: "id", value: "a" }] })) as {
        createdAt: Date
      }
      const times = [1, 2, 3, 4, 5].map((hours) => new Date(createdAt.getTime() + hours * 3_600_000))
      expect(await find("createdAt", "in", times)).toEqual([])
      expect(await find("createdAt", "in", [...times, createdAt])).toContain("a")
    })

    it("needs a list for in and not_in", async () => {
      await expect(
        adapter.findMany({ model: "comment", where: [{ field: "subjectId", operator: "in", value: "x" }] })
      ).rejects.toThrow('The "in" operator on "subjectId" needs a list of values')
    })

    it("pages through ties with a cursor on several fields", async () => {
      const sortBy = [
        { field: "score", direction: "desc" },
        { field: "id", direction: "asc" }
      ] as const
      const pages: unknown[][] = []
      let after: Row | undefined
      for (;;) {
        const page = await adapter.findMany({ model: "comment", sortBy, after, limit: 2 })
        if (!page.length) {
          break
        }
        pages.push(ids(page))
        after = page.at(-1)
      }
      expect(pages).toEqual([["c", "d"], ["e", "a"], ["b"]])
    })

    it("pages with a cursor on a date", async () => {
      const base = new Date("2026-01-01T00:00:00.000Z").getTime()
      await adapter.deleteMany({ model: "comment", where: [] })
      for (const [index, id] of ["p", "q", "r"].entries()) {
        await addComment({ id, createdAt: new Date(base + index * 1000) })
      }
      const [first] = await adapter.findMany({
        model: "comment",
        sortBy: { field: "createdAt", direction: "desc" },
        limit: 1
      })
      const rest = await adapter.findMany({
        model: "comment",
        sortBy: { field: "createdAt", direction: "desc" },
        after: first
      })
      expect([first?.id, ...ids(rest)]).toEqual(["r", "q", "p"])
    })

    it("applies limit and offset", async () => {
      const rows = await adapter.findMany({
        model: "comment",
        sortBy: { field: "id", direction: "asc" },
        limit: 2,
        offset: 1
      })
      expect(ids(rows)).toEqual(["b", "c"])
    })

    it("applies an offset without a limit", async () => {
      const rows = await adapter.findMany({ model: "comment", sortBy: { field: "id", direction: "asc" }, offset: 1 })
      expect(ids(rows)[0]).toBe("b")
      expect(rows).toHaveLength((await adapter.count({ model: "comment" })) - 1)
    })

    it("needs a sort order and every sort key's value for a cursor", async () => {
      await expect(adapter.findMany({ model: "comment", after: { id: "a" } })).rejects.toThrow(
        "A cursor needs a sort order"
      )
      await expect(
        adapter.findMany({ model: "comment", sortBy: { field: "score", direction: "asc" }, after: { id: "a" } })
      ).rejects.toThrow('The cursor needs a value for "score"')
    })

    it("counts rows", async () => {
      expect(await adapter.count({ model: "comment" })).toBe(5)
      expect(await adapter.count({ model: "comment", where: [{ field: "subjectId", value: "y" }] })).toBe(2)
    })

    it("counts rows per group", async () => {
      const groups = await adapter.countGroups({
        model: "comment",
        where: [{ field: "score", operator: "gte", value: 1 }],
        groupBy: ["subjectId", "pinned"]
      })
      const key = ({ group }: { group: Row }) => `${String(group.subjectId)}:${String(group.pinned)}`
      expect(groups.sort((a, b) => key(a).localeCompare(key(b)))).toEqual([
        { group: { subjectId: "x", pinned: false }, count: 2 },
        { group: { subjectId: "y", pinned: false }, count: 1 },
        { group: { subjectId: "y", pinned: true }, count: 1 },
        { group: { subjectId: "z", pinned: false }, count: 1 }
      ])
    })

    it("reads the smallest value of fields in each group", async () => {
      await addComment({ id: "m1", subjectId: "m", createdAt: "2026-01-02T00:00:00.000Z" })
      await addComment({ id: "m2", subjectId: "m", createdAt: "2026-01-01T00:00:00.000Z" })
      const groups = await adapter.countGroups({
        model: "comment",
        where: [{ field: "subjectId", value: "m" }],
        groupBy: ["subjectId"],
        min: ["createdAt"]
      })
      expect(groups).toEqual([
        { group: { subjectId: "m" }, count: 2, min: { createdAt: new Date("2026-01-01T00:00:00.000Z") } }
      ])
    })
  })

  describe("conditions on a value inside a json field", () => {
    beforeEach(async () => {
      await addComment({ id: "a", metadata: { level: "beginner", seats: 1, open: true, "skill level": "low" } })
      await addComment({ id: "b", metadata: { level: "Beginner", seats: 2.5, open: false } })
      await addComment({ id: "c", metadata: { level: 'it\'s "new" ü', seats: "1", nested: { level: "beginner" } } })
      await addComment({ id: "d", metadata: { level: null, open: 1 } })
      await addComment({ id: "e", metadata: ["level", "beginner"] })
      await addComment({ id: "f" })
    })

    it.each([
      ["text, with its capitals", { path: "level", value: "beginner" }, ["a"]],
      ["text with quotes and accents", { path: "level", value: 'it\'s "new" ü' }, ["c"]],
      ["a number, not the text or true", { path: "seats", value: 1 }, ["a"]],
      ["a decimal", { path: "seats", value: 2.5 }, ["b"]],
      ["the text of a number", { path: "seats", value: "1" }, ["c"]],
      ["true, not 1", { path: "open", value: true }, ["a"]],
      ["false", { path: "open", value: false }, ["b"]],
      ["1, not true", { path: "open", value: 1 }, ["d"]],
      ["any of several values", { path: "level", operator: "in", value: ["beginner", "Beginner", 7] }, ["a", "b"]],
      ["none of no values", { path: "level", operator: "in", value: [] }, []],
      ["a key with a space", { path: "skill level", value: "low" }, ["a"]],
      ["a key that isn't there", { path: "studio", value: "downtown" }, []]
    ] as const)("finds %s", async (_, condition, expected) => {
      const rows = await adapter.findMany({
        model: "comment",
        where: [{ field: "metadata", ...condition }],
        sortBy: { field: "id", direction: "asc" }
      })
      expect(ids(rows)).toEqual(expected)
    })

    it("finds a value however its JSON was written", async ({ skip }) => {
      skip(name === "MySQL dialect on SQLite", "MySQL reads JSON when it's stored, and here it's stored as text")
      const written = String.raw`{ "level": "\u0062eginner", "seats": 1.0, "open" : true }`
      const text = database.provider === "mysql" ? written.replaceAll("\\", "\\\\") : written
      const { comment } = database.schema as Record<string, unknown>
      const update = database.db.update as (table: unknown) => { set(values: Record<string, SQL>): Promise<unknown> }
      await update.call(database.db, comment).set({ metadata: sql`${sql.raw(`'${text}'`)}` })
      const count = async (path: string, value: string | number | boolean) =>
        adapter.count({ model: "comment", where: [{ field: "metadata", path, value }] })
      expect([await count("level", "beginner"), await count("seats", 1), await count("open", true)]).toEqual([6, 6, 6])
      expect([await count("level", "Beginner"), await count("seats", "1"), await count("open", 1)]).toEqual([0, 0, 0])
    })

    it("finds any of several values of different types", async () => {
      const find = async (path: string, value: (string | number | boolean)[]) =>
        ids(
          await adapter.findMany({
            model: "comment",
            where: [{ field: "metadata", path, operator: "in", value }],
            sortBy: { field: "id", direction: "asc" }
          })
        )
      expect(await find("seats", ["1", 2.5])).toEqual(["b", "c"])
      expect(await find("open", [false, 1])).toEqual(["b", "d"])
      expect(await find("open", ["true", 0])).toEqual([])
      // More than Cloudflare D1 binds in one statement.
      const many = Array.from({ length: 150 }, (_, index) => (index % 2 === 0 ? `level ${index}` : index + 100))
      expect(await find("level", [...many, "beginner"])).toEqual(["a"])
      expect(await find("seats", [...many, 2.5, true])).toEqual(["b"])
    })

    it("joins them with other conditions, also in writes", async () => {
      expect(
        await adapter.updateMany({
          model: "comment",
          where: [
            { field: "subjectId", value: "post" },
            { field: "metadata", path: "level", value: "Beginner", connector: "OR" },
            { field: "metadata", path: "open", value: 1, connector: "OR" }
          ],
          update: { score: 9 }
        })
      ).toBe(2)
      expect(await adapter.count({ model: "comment", where: [{ field: "score", value: 9 }] })).toBe(2)
    })

    it("refuses what it can't compare", async () => {
      const find = async (condition: object) =>
        adapter.findMany({ model: "comment", where: [{ field: "metadata", ...condition } as JsonWhere] })
      await expect(find({ field: "body", path: "level", value: "x" })).rejects.toThrow("Only json fields")
      await expect(find({ path: 'a"b', value: "x" })).rejects.toThrow("has a quote or a backslash")
      await expect(find({ path: "level", value: ["x"] })).rejects.toThrow('needs the "in" operator')
      await expect(find({ path: "level", operator: "in", value: "x" })).rejects.toThrow("needs a list of values")
      await expect(find({ path: "level", value: null })).rejects.toThrow("only be compared with text")
      await expect(find({ path: "level", operator: "in", value: [undefined] })).rejects.toThrow("only be compared")
    })
  })

  describe("conditions on another row", () => {
    beforeEach(async () => {
      await addComment({ id: "a", subjectId: "x", metadata: { level: "beginner" }, authorName: "Ada" })
      await addComment({ id: "b", subjectId: "x" })
      await addComment({ id: "c", subjectId: "y" })
      await adapter.createMany({
        model: "reaction",
        data: [
          { id: "r1", commentId: "a", emoji: "+1" },
          { id: "r2", commentId: "a", emoji: "eyes" },
          { id: "r3", commentId: "b", emoji: "+1" }
        ]
      })
    })

    it("finds rows by the one they point to", async () => {
      const find = async (matches: readonly Where[]) =>
        ids(
          await adapter.findMany({
            model: "reaction",
            where: [{ field: "commentId", matches }],
            sortBy: { field: "id", direction: "asc" }
          })
        )
      expect(await find([{ field: "author", value: "Ada" }])).toEqual(["r1", "r2"])
      expect(await find([{ field: "metadata", path: "level", value: "beginner" }])).toEqual(["r1", "r2"])
      expect(await find([{ field: "subjectId", value: "y" }])).toEqual([])
    })

    it("finds rows by those that point to them, each once", async () => {
      const find = async (matches: readonly Where[]) =>
        ids(
          await adapter.findMany({
            model: "comment",
            where: [
              { field: "subjectId", value: "x" },
              { from: "reaction", field: "commentId", matches }
            ],
            sortBy: { field: "id", direction: "asc" }
          })
        )
      expect(await find([])).toEqual(["a", "b"])
      expect(await find([{ field: "emoji", value: "eyes" }])).toEqual(["a"])
      expect(await find([{ field: "emoji", operator: "in", value: ["+1", "eyes"] }])).toEqual(["a", "b"])
    })

    it("finds the same rows when very many can point to them", async () => {
      const eyes: Where = { field: "emoji", operator: "in", value: ["eyes"] }
      const looked: Where = { from: "reaction", field: "commentId", isMany: true, matches: [eyes] }
      const sortBy = { field: "id", direction: "asc" } as const
      expect(ids(await adapter.findMany({ model: "comment", where: [looked], sortBy }))).toEqual(["a"])
      expect(await adapter.count({ model: "comment", where: [{ ...looked, matches: [] }] })).toBe(2)
      const onLooked: Where = { field: "commentId", matches: [looked] }
      expect(ids(await adapter.findMany({ model: "reaction", where: [onLooked], sortBy }))).toEqual(["r1", "r2"])
      expect(await adapter.updateMany({ model: "comment", where: [looked], update: { pinned: true } })).toBe(1)
      expect(await adapter.deleteMany({ model: "reaction", where: [eyes, onLooked] })).toBe(1)
    })

    it("follows rows through others, also back to the same table", async () => {
      // Reactions to comments that someone also looked at.
      const looked: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      const where: Where[] = [
        { field: "emoji", value: "+1" },
        { field: "commentId", matches: [looked] }
      ]
      expect(ids(await adapter.findMany({ model: "reaction", where }))).toEqual(["r1"])
      expect(await adapter.count({ model: "reaction", where })).toBe(1)
    })

    it("follows them as one of several conditions", async () => {
      const looked: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      const find = async (...where: Where[]) =>
        ids(await adapter.findMany({ model: "reaction", where, sortBy: { field: "id", direction: "asc" } }))
      const onLooked: Where = { field: "commentId", matches: [looked] }
      expect(await find({ field: "id", value: "r3", connector: "OR" }, { ...onLooked, connector: "OR" })).toEqual([
        "r1",
        "r2",
        "r3"
      ])
      expect(await find({ field: "commentId", matches: [looked, { field: "subjectId", value: "y" }] })).toEqual([])
      const either: Where[] = [
        { ...looked, connector: "OR" },
        { field: "id", value: "b", connector: "OR" }
      ]
      expect(await find({ field: "commentId", matches: either })).toEqual(["r1", "r2", "r3"])
    })

    it("works in writes", async () => {
      const reacted: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      const [updated, changed] = await adapter.batch([
        { type: "update", model: "comment", where: [reacted], update: { body: "Seen" } },
        {
          type: "updateMany",
          model: "comment",
          where: [{ from: "reaction", field: "commentId", matches: [] }],
          update: { pinned: true }
        }
      ])
      expect(updated).toMatchObject({ id: "a", body: "Seen" })
      expect(changed).toBe(2)
      expect(
        await adapter.deleteMany({
          model: "reaction",
          where: [{ field: "commentId", matches: [{ field: "subjectId", value: "x" }] }]
        })
      ).toBe(3)
    })

    it("changes and deletes by conditions that lead back to the same table", async () => {
      const looked: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      const where: Where[] = [
        { field: "emoji", value: "+1" },
        { field: "commentId", matches: [looked] }
      ]
      expect(await adapter.updateMany({ model: "reaction", where, update: { emoji: "heart" } })).toBe(1)
      expect(ids(await adapter.findMany({ model: "reaction", where: [{ field: "emoji", value: "heart" }] }))).toEqual([
        "r1"
      ])
      const [deleted] = await adapter.batch([
        { type: "deleteMany", model: "reaction", where: [{ field: "commentId", matches: [looked] }] }
      ])
      expect(deleted).toBe(2)
      expect(ids(await adapter.findMany({ model: "reaction" }))).toEqual(["r3"])
    })

    it("needs a reference between the two", async () => {
      await expect(
        adapter.findMany({ model: "comment", where: [{ field: "subjectId", matches: [] }] })
      ).rejects.toThrow('The "subjectId" field of the "comment" model doesn\'t reference another row')
      await expect(
        adapter.findMany({ model: "reaction", where: [{ from: "reaction", field: "commentId", matches: [] }] })
      ).rejects.toThrow('The "commentId" field of the "reaction" model doesn\'t reference the "reaction" model')
    })
  })

  describe("anyOf", () => {
    const mine: Where[] = [{ field: "authorName", value: "Ada" }]
    const pinned: Where[] = [{ field: "pinned", value: true }]
    const find = async (...where: Where[]) =>
      ids(await adapter.findMany({ model: "comment", where, sortBy: { field: "id", direction: "asc" } }))

    beforeEach(async () => {
      await adapter.createMany({
        model: "comment",
        data: [
          { id: "a", subjectId: "x", body: "1", authorName: "Ada" },
          { id: "b", subjectId: "x", body: "2", pinned: true },
          { id: "c", subjectId: "x", body: "3" },
          { id: "d", subjectId: "y", body: "4", authorName: "Ada", pinned: true }
        ]
      })
      await adapter.createMany({
        model: "reaction",
        data: [
          { id: "r1", commentId: "a", emoji: "+1" },
          { id: "r2", commentId: "c", emoji: "eyes" }
        ]
      })
    })

    it("matches when any of its lists does, and every condition next to it", async () => {
      const onX: Where = { field: "subjectId", value: "x" }
      expect(await find({ anyOf: [mine, pinned] })).toEqual(["a", "b", "d"])
      expect(await find(onX, { anyOf: [mine, pinned] })).toEqual(["a", "b"])
      expect(await find({ anyOf: [[...mine, ...pinned], [{ field: "body", value: "3" }]] })).toEqual(["c", "d"])
      expect(await find({ anyOf: [mine, pinned] }, { anyOf: [[onX], [{ field: "id", value: "c" }]] })).toEqual([
        "a",
        "b"
      ])
    })

    it("can be inside another, and next to conditions joined with OR", async () => {
      const either: Where[] = [
        { field: "body", value: "1", connector: "OR" },
        { field: "body", value: "2", connector: "OR" }
      ]
      expect(await find({ anyOf: [either, [{ field: "id", value: "d" }]] })).toEqual(["a", "b", "d"])
      expect(await find(...either, { anyOf: [pinned, [{ field: "id", value: "c" }]] })).toEqual(["b"])
      expect(await find(either[0]!, { anyOf: [[...mine, ...pinned]], connector: "OR" })).toEqual(["a", "d"])
      expect(await find({ anyOf: [[{ anyOf: [mine, pinned] }, { field: "subjectId", value: "y" }]] })).toEqual(["d"])
    })

    it("matches everything with an empty list, and nothing without lists", async () => {
      expect(await find({ anyOf: [mine, []] })).toHaveLength(4)
      expect(await find({ anyOf: [] })).toEqual([])
    })

    it("takes far more lists and conditions than D1 has levels for", async () => {
      const many = (where: Where) => Array.from({ length: 250 }, () => where)
      const isNothing: Where = { field: "id", value: null }
      const isAnything: Where = { field: "id", operator: "ne", value: null }
      expect(await find({ anyOf: [...many(isNothing).map((one) => [one]), mine] })).toEqual(["a", "d"])
      expect(await find(...many(isAnything), ...mine)).toEqual(["a", "d"])
      expect(await find(...many({ ...isNothing, connector: "OR" }), { ...mine[0]!, connector: "OR" })).toEqual([
        "a",
        "d"
      ])
    })

    it("works on other rows, with matchAny and with distinct", async () => {
      const withEyes: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      expect(await find({ anyOf: [[withEyes], pinned] })).toEqual(["b", "c", "d"])
      const reactions = await adapter.findMany({
        model: "reaction",
        where: [{ field: "commentId", matches: [{ anyOf: [mine, pinned] }] }]
      })
      expect(ids(reactions)).toEqual(["r1"])
      const first = await adapter.findMany({
        model: "comment",
        where: [{ anyOf: [[withEyes], pinned] }],
        matchAny: [[{ field: "subjectId", value: "x" }], mine],
        distinct: "subjectId",
        sortBy: { field: "id", direction: "asc" }
      })
      expect(ids(first)).toEqual(["b", "d"])
    })

    it("works in writes, also when it leads back to the same table", async () => {
      const looked: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "eyes" }] }
      const where: Where[] = [
        { anyOf: [[{ field: "commentId", matches: [looked] }], [{ field: "emoji", value: "-1" }]] }
      ]
      expect(await adapter.updateMany({ model: "reaction", where, update: { emoji: "heart" } })).toBe(1)
      expect(await adapter.deleteMany({ model: "comment", where: [{ anyOf: [mine, pinned] }] })).toBe(3)
      expect(await find()).toEqual(["c"])
    })

    it("sees what the write before it in a batch did", async () => {
      const seen: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "seen" }] }
      await adapter.batch([
        { type: "updateMany", model: "reaction", where: [{ field: "id", value: "r1" }], update: { emoji: "seen" } },
        {
          type: "updateMany",
          model: "comment",
          where: [{ field: "id", value: "a" }, { anyOf: [[seen]] }],
          update: { body: "read" }
        },
        {
          type: "updateMany",
          model: "comment",
          where: [{ field: "id", value: "b" }, { anyOf: [[seen]] }],
          update: { body: "read" }
        }
      ])
      expect(await find({ field: "body", value: "read" })).toEqual(["a"])
    })
  })

  describe("matchAny", () => {
    const at = (day: number) => new Date(Date.UTC(2026, 0, day))
    const mine: Where[] = [{ field: "authorName", value: "Ada" }]
    const pinned: Where[] = [{ field: "pinned", value: true }]

    it("takes a long list for every way, within what D1 binds", async () => {
      const subjects = ["y", ...Array.from({ length: 60 }, (_, index) => `subject${index}`)]
      const rows = await adapter.findMany({
        model: "comment",
        where: [{ field: "subjectId", operator: "in", value: subjects }],
        matchAny: [mine, pinned, [{ field: "body", value: "6" }]]
      })
      expect(ids(rows)).toEqual(["f"])
    })

    beforeEach(async () => {
      await adapter.createMany({
        model: "comment",
        data: [
          { id: "a", subjectId: "x", body: "1", authorName: "Ada", createdAt: at(1) },
          { id: "b", subjectId: "x", body: "2", pinned: true, createdAt: at(2) },
          { id: "c", subjectId: "x", body: "3", createdAt: at(3) },
          { id: "d", subjectId: "x", body: "4", authorName: "Ada", pinned: true, createdAt: at(4) },
          { id: "e", subjectId: "x", body: "5", pinned: true, createdAt: at(4) },
          { id: "f", subjectId: "y", body: "6", authorName: "Ada", createdAt: at(5) }
        ]
      })
    })

    it("finds what matches any of the lists once, in order", async () => {
      const rows = await adapter.findMany({
        model: "comment",
        where: [{ field: "subjectId", value: "x" }],
        matchAny: [mine, pinned],
        sortBy: { field: "createdAt", direction: "desc" }
      })
      expect(ids(rows).sort()).toEqual(["a", "b", "d", "e"])
      expect(rows.map(({ createdAt }) => (createdAt as Date).getTime())).toEqual(
        [4, 4, 2, 1].map((n) => at(n).getTime())
      )
      expect(rows.find(({ id }) => id === "d")).toMatchObject({ body: "4", pinned: true, authorName: "Ada" })
    })

    it.each(["asc", "desc"] as const)("pages through all of it, %s", async (direction) => {
      const sortBy = [
        { field: "createdAt", direction },
        { field: "id", direction }
      ] as const
      const found: unknown[] = []
      let after: Row | undefined
      for (;;) {
        const page = await adapter.findMany({
          model: "comment",
          matchAny: [mine, pinned, [{ field: "id", value: "a" }]],
          sortBy,
          after,
          limit: 2,
          select: ["id", "createdAt"]
        })
        found.push(...ids(page))
        after = page.at(-1)
        if (page.length < 2) {
          break
        }
      }
      const all = ["a", "b", "d", "e", "f"]
      expect(found).toEqual(direction === "asc" ? all : all.reverse())
    })

    it("takes a limit with an offset, or either alone", async () => {
      const matchAny = [mine, pinned]
      const sortBy = { field: "id", direction: "asc" } as const
      expect(ids(await adapter.findMany({ model: "comment", matchAny, sortBy, limit: 2, offset: 1 }))).toEqual([
        "b",
        "d"
      ])
      expect(ids(await adapter.findMany({ model: "comment", matchAny, sortBy, offset: 2 }))).toEqual(["d", "e", "f"])
      expect(await adapter.findMany({ model: "comment", matchAny, limit: 3 })).toHaveLength(3)
    })

    it("takes one list, a list that matches everything, and none", async () => {
      const sortBy = { field: "id", direction: "asc" } as const
      expect(ids(await adapter.findMany({ model: "comment", matchAny: [pinned], sortBy }))).toEqual(["b", "d", "e"])
      expect(await adapter.findMany({ model: "comment", matchAny: [pinned, []] })).toHaveLength(6)
      expect(await adapter.findMany({ model: "comment", matchAny: [] })).toEqual([])
    })
  })

  describe("distinct", () => {
    const add = async (id: string, subjectId: string, score: number, more: Row = {}) =>
      addComment({ id, subjectId, score, ...more })
    const byScore = [
      { field: "score", direction: "asc" },
      { field: "id", direction: "asc" }
    ] as const

    it("keeps the first row for each value, over every page", async () => {
      await add("a1", "a", 1)
      await add("b1", "b", 2)
      await add("a2", "a", 3)
      await add("c1", "c", 4)
      await add("b2", "b", 5)
      const find = async (more: object = {}) =>
        adapter.findMany({ model: "comment", distinct: "subjectId", sortBy: byScore, ...more })
      expect(ids(await find())).toEqual(["a1", "b1", "c1"])
      const first = await find({ limit: 2 })
      expect(ids(first)).toEqual(["a1", "b1"])
      // Not `a2`, whose first row was on the page before.
      expect(ids(await find({ limit: 2, after: { score: first[1]!.score, id: first[1]!.id } }))).toEqual(["c1"])
      const latest = byScore.map(({ field }) => ({ field, direction: "desc" as const }))
      expect(ids(await find({ sortBy: latest }))).toEqual(["b2", "c1", "a2"])
      expect(ids(await find({ sortBy: undefined }))).toHaveLength(3)
    })

    it("goes by the rows that match", async () => {
      await add("a1", "a", 1, { body: "No" })
      await add("a2", "a", 2, { authorName: "Ada" })
      await add("b1", "b", 3, { body: "No" })
      await add("b2", "b", 4)
      await add("c1", "c", 5, { body: "No" })
      const where: Where[] = [{ field: "body", value: "Hi" }]
      const matchAny: Where[][] = [
        [{ field: "authorName", value: "Ada" }],
        [{ field: "score", operator: "gt", value: 3 }]
      ]
      const find = async (more: object) =>
        ids(await adapter.findMany({ model: "comment", distinct: "subjectId", sortBy: byScore, ...more }))
      expect(await find({ where })).toEqual(["a2", "b2"])
      expect(await find({ matchAny })).toEqual(["a2", "b2", "c1"])
      expect(await find({ where, matchAny, limit: 1 })).toEqual(["a2"])
      expect(await find({ matchAny: [...matchAny, []] })).toEqual(["a1", "b1", "c1"])
    })

    it("takes many conditions for every way, within what D1 binds", async () => {
      await add("a1", "a", 1, { authorName: "Ada" })
      await add("a2", "a", 2, { authorName: "Lin", pinned: true })
      await add("b1", "b", 3, { authorName: "Lin", body: "100%_" })
      await add("c1", "c", 4, { authorName: "Ada", body: "Old", metadata: { edited: false } })
      const where: Where[] = [
        ...Array.from({ length: 8 }, (_, index) => ({ field: "score", operator: "gt" as const, value: -index })),
        { field: "body", operator: "in", value: ["Hi", "100%_"] },
        { field: "createdAt", operator: "gt", value: new Date(0) }
      ]
      const matchAny: Where[][] = [
        [{ field: "authorName", value: "Ada" }],
        [
          { field: "authorName", value: "Lin" },
          { field: "pinned", value: true }
        ],
        [{ field: "body", operator: "contains", value: "%_" }],
        [{ field: "id", operator: "in", value: ["1", "2", "3", "4", "a1"] }],
        [{ field: "metadata", path: "edited", value: false }]
      ]
      const find = async (more: object = {}) =>
        ids(
          await adapter.findMany({ model: "comment", distinct: "subjectId", sortBy: byScore, where, matchAny, ...more })
        )
      expect(await find()).toEqual(["a1", "b1"])
      expect(await find({ limit: 1 })).toEqual(["a1"])
      expect(await find({ limit: 1, offset: 1 })).toEqual(["b1"])
      expect(await find({ limit: 5, after: { score: 1, id: "a1" } })).toEqual(["b1"])
    })

    it("takes any text in far more ways than fit in one statement on D1", async () => {
      const texts = ["it's", 'a "b"', "x'); drop table comment; --", "100%", "\\", "élan", "line\nbreak", "a:b.c-d", ""]
      for (const [index, body] of texts.entries()) {
        await add(`a${index}`, `s${index % 4}`, index, { body })
      }
      const others = Array.from({ length: 21 }, (_, index) => `other ${index}`)
      const matchAny = [...texts, ...others].map((body): Where[] => [
        { field: "body", value: body },
        { field: "score", operator: "gte", value: -1 },
        { field: "subjectId", operator: "in", value: ["s0", "s1", "s2", "s3"] }
      ])
      const find = async (more: object) =>
        ids(await adapter.findMany({ model: "comment", matchAny, sortBy: byScore, ...more }))
      expect(await find({})).toEqual(texts.map((_, index) => `a${index}`))
      expect(await find({ limit: 3, offset: 2 })).toEqual(["a2", "a3", "a4"])
      expect(await find({ distinct: "subjectId" })).toEqual(["a0", "a1", "a2", "a3"])
      expect(await find({ distinct: "subjectId", limit: 2, after: { score: 1, id: "a1" } })).toEqual(["a2", "a3"])
      const latest = byScore.map(({ field }) => ({ field, direction: "desc" as const }))
      expect(await find({ distinct: "subjectId", sortBy: latest })).toEqual(["a8", "a7", "a6", "a5"])
    })

    it("takes any number of values, whatever is in them", async () => {
      await add("a1", "a", 1, { body: "É'1" })
      await add("a2", "a", 2, { body: "É'1", authorName: "Ada" })
      await add("b1", "b", 3, { body: "é'2" })
      const bodies = (count: number) => Array.from({ length: count }, (_, index) => `é'${index}`)
      const page = { model: "comment", sortBy: byScore, limit: 2, offset: 0 }
      for (const count of [12, 47, 48, 49, 50, 51]) {
        const matchAny = bodies(count).map((value): Where[] => [{ field: "body", value: value.replace("é", "É") }])
        expect(ids(await adapter.findMany({ ...page, matchAny }))).toEqual(["a1", "a2"])
        // Each of the two ways has all of these twice. A list of four is still four values.
        const other = bodies(count).flatMap((_, index, all): Where[] =>
          index % 4 === 0
            ? [{ field: "body", operator: "not_in", value: all.slice(index, index + 4).map((value) => `${value}!`) }]
            : []
        )
        const either: Where[][] = [
          [{ field: "authorName", value: "Ada" }],
          [{ field: "score", operator: "gt", value: 0 }]
        ]
        const found = await adapter.findMany({ ...page, where: other, matchAny: either, distinct: "subjectId" })
        expect(ids(found)).toEqual(["a1", "b1"])
      }
    })

    it("takes more conditions than D1 has values for, to read and to write", async () => {
      await add("a1", "a", 1)
      await add("a2", "a", 2)
      await add("b1", "b", 3)
      const where = Array.from({ length: 101 }, (_, index): Where => ({
        field: "body",
        operator: "ne",
        value: `it's ${index}`
      }))
      const [first, inB]: Where[] = [
        { field: "id", value: "a1" },
        { field: "subjectId", value: "b" }
      ]
      const found = await adapter.findMany({ model: "comment", where, distinct: "subjectId", sortBy: byScore })
      expect(ids(found)).toEqual(["a1", "b1"])
      expect(ids(await adapter.findMany({ model: "comment", where, matchAny: [[inB!]] }))).toEqual(["b1"])
      expect(await adapter.findOne({ model: "comment", where: [...where, first!] })).toMatchObject({ score: 1 })
      expect(await adapter.count({ model: "comment", where })).toBe(3)
      const changed = await adapter.update({ model: "comment", where: [...where, first!], update: { score: 5 } })
      expect(changed).toMatchObject({ id: "a1", score: 5 })
      expect(await adapter.updateMany({ model: "comment", where, update: { score: 7 } })).toBe(3)
      expect(await adapter.deleteMany({ model: "comment", where: [...where, inB!] })).toBe(1)
    })

    it("takes a long list of long texts in any case", async () => {
      await add("a1", "a", 1, { body: "HELLO" })
      await add("a2", "a", 2, { body: "hello", authorName: "Ada" })
      await add("b1", "b", 3, { body: "axb" })
      const long = Array.from({ length: 51 }, (_, index) => `${index}${"x".repeat(30_000)}`)
      const either: Where[][] = [[{ field: "authorName", value: "Ada" }], [{ field: "authorName", value: null }]]
      const find = async (operator: "in" | "not_in", value: string[]) =>
        ids(
          await adapter.findMany({
            model: "comment",
            where: [{ field: "body", operator, value, mode: "insensitive" }],
            matchAny: either,
            sortBy: byScore,
            distinct: "subjectId"
          })
        )
      expect(await find("in", ["Hello", ...long])).toEqual(["a1"])
      expect(await find("not_in", ["Hello", ...long])).toEqual(["b1"])
    })

    // Only SQLite keeps a fraction in a column of whole numbers, and only its queries get values written into them.
    it("takes a long list of fractions, and finds each of them exactly", async ({ skip }) => {
      skip(database.provider !== "sqlite", "other databases round a fraction in such a column")
      const others = Array.from({ length: 44 }, (_, index) => Math.sqrt(index + 2.5) * 10 ** (index - 36))
      const fractions = [
        0.1,
        -1 / 3,
        1e-7,
        4.35,
        123_456.789,
        1.7976931348623155,
        5e-324,
        3.452810679842608e-227,
        ...others
      ]
      for (const [index, score] of fractions.entries()) {
        await add(`a${index}`, `${index}`, score, index % 2 === 0 ? { authorName: "Ada" } : {})
      }
      const either: Where[][] = [[{ field: "authorName", value: "Ada" }], [{ field: "authorName", value: null }]]
      const find = { model: "comment", matchAny: either, sortBy: byScore, distinct: "subjectId" }
      const found = await adapter.findMany({ ...find, where: [{ field: "score", operator: "in", value: fractions }] })
      expect(found.map(({ score }) => score)).toEqual([...fractions].sort((a, b) => a - b))
      const rest = [{ field: "score", operator: "not_in" as const, value: fractions }]
      expect(await adapter.findMany({ ...find, where: rest })).toEqual([])
    })

    it("sorts by a field that some rows leave empty", async () => {
      await add("a1", "a", 1)
      await add("a2", "a", 2)
      await add("a3", "a", 3, { authorName: "Ada" })
      await add("b1", "b", 4, { authorName: "Lin" })
      await add("b2", "b", 5, { authorName: "Eve" })
      for (const direction of ["asc", "desc"] as const) {
        const sortBy = [
          { field: "authorName", direction },
          { field: "id", direction: "asc" as const }
        ]
        const all = await adapter.findMany({ model: "comment", sortBy })
        // The first of each in the order that the database itself gives.
        const firstOf = (rows: Row[]) =>
          rows.filter((row, index) => rows.findIndex((one) => one.subjectId === row.subjectId) === index)
        const find = async (where: Where[]) =>
          ids(await adapter.findMany({ model: "comment", distinct: "subjectId", sortBy, where }))
        expect(firstOf(all)).toHaveLength(2)
        expect(await find([])).toEqual(ids(firstOf(all)))
        // With a condition on it, only rows that have it are left.
        const named = firstOf(all.filter(({ authorName }) => authorName !== null))
        expect(named).toHaveLength(2)
        expect(await find([{ field: "authorName", operator: "gte", value: "A" }])).toEqual(ids(named))
      }
      const byName = { field: "authorName", direction: "asc" } as const
      expect(await adapter.findMany({ model: "comment", distinct: "subjectId", sortBy: byName })).toHaveLength(2)
    })

    it("keeps every row without a value", async () => {
      await add("a1", "a", 1)
      await add("a2", "a", 2)
      await add("a3", "a", 3, { authorName: "Ada" })
      await add("a4", "a", 4, { authorName: "Ada" })
      expect(ids(await adapter.findMany({ model: "comment", distinct: "authorName", sortBy: byScore }))).toEqual([
        "a1",
        "a2",
        "a3"
      ])
    })
  })

  it("compares both operands without case in a text range", async () => {
    await addComment({ id: "a", body: "Ada" })
    await addComment({ id: "b", body: "Bob" })
    await addComment({ id: "c", body: "alice" })
    for (const [operator, expected] of [
      ["gt", ["b", "c"]],
      ["gte", ["a", "b", "c"]],
      ["lt", []],
      ["lte", ["a"]]
    ] as const) {
      const rows = await adapter.findMany({
        model: "comment",
        where: [{ field: "body", operator, value: "aDa", mode: "insensitive" }],
        sortBy: { field: "id", direction: "asc" }
      })
      expect(ids(rows)).toEqual(expected)
    }
  })

  it("keeps text comparisons case-sensitive by default across database collations", async () => {
    await addComment({ id: "a", body: "Ada" })
    for (const operator of ["eq", "ne", "in", "not_in", "contains", "starts_with", "ends_with"] as const) {
      const value = operator === "in" || operator === "not_in" ? ["ada", "other"] : "ada"
      const count = await adapter.count({ model: "comment", where: [{ field: "body", operator, value }] })
      expect(count).toBe(operator === "ne" || operator === "not_in" ? 1 : 0)
    }
  })

  describe("update, updateMany and deleteMany", () => {
    beforeEach(async () => {
      await addComment({ id: "a", subjectId: "x" })
      await addComment({ id: "b", subjectId: "x" })
      await addComment({ id: "c", subjectId: "y" })
    })

    it.each(["update", "incrementOne"])("returns the stored row when %s changes its id", async (operation) => {
      const model = "comment"
      const where = [{ field: "id", value: "a" }]
      const edit = { id: "moved", body: "Edited" }
      const updated =
        operation === "update"
          ? await adapter.update({ model, where, update: edit })
          : await adapter.incrementOne({ model, where, increment: { score: 1 }, set: edit })
      const saved = await adapter.findOne({ model, where: [{ field: "id", value: "moved" }] })
      expect(saved).toMatchObject({ ...edit, score: operation === "update" ? 0 : 1 })
      expect(await adapter.findOne({ model, where })).toBeNull()
      expect(updated).toEqual(saved)
    })

    it("updates the first matching row and sets onUpdate fields", async () => {
      const updated = await adapter.update({
        model: "comment",
        where: [{ field: "subjectId", value: "x" }],
        update: { body: "Edited" }
      })
      expect(updated).toMatchObject({ body: "Edited", subjectId: "x" })
      expect(updated?.updatedAt).toBeInstanceOf(Date)
      expect(await adapter.count({ model: "comment", where: [{ field: "body", value: "Edited" }] })).toBe(1)
    })

    it("returns null when no row matches", async () => {
      expect(
        await adapter.update({ model: "comment", where: [{ field: "id", value: "nope" }], update: { body: "Edited" } })
      ).toBeNull()
    })

    it("needs a condition", async () => {
      await expect(adapter.update({ model: "comment", where: [], update: { body: "Edited" } })).rejects.toThrow(
        "update changes a single row, so it needs at least one condition"
      )
    })

    it("counts the rows it changes", async () => {
      expect(
        await adapter.updateMany({
          model: "comment",
          where: [{ field: "subjectId", value: "x" }],
          update: { pinned: true }
        })
      ).toBe(2)
      expect(await adapter.count({ model: "comment", where: [{ field: "pinned", value: true }] })).toBe(2)
      expect(await adapter.deleteMany({ model: "comment", where: [{ field: "subjectId", value: "x" }] })).toBe(2)
      expect(await adapter.deleteMany({ model: "comment", where: [{ field: "subjectId", value: "x" }] })).toBe(0)
    })
  })

  describe("incrementOne", () => {
    it("increments a row while its guard holds", async () => {
      await addComment({ id: "a" })
      const increment = () =>
        adapter.incrementOne({
          model: "comment",
          where: [
            { field: "id", value: "a" },
            { field: "score", operator: "lt", value: 1 }
          ],
          increment: { score: 1 },
          set: { pinned: true }
        })
      expect(await increment()).toMatchObject({ id: "a", score: 1, pinned: true })
      expect(await increment()).toBeNull()
      expect(await adapter.findOne({ model: "comment", where: [{ field: "id", value: "a" }] })).toMatchObject({
        score: 1
      })
    })

    it("only increments number fields and needs a condition", async () => {
      await expect(
        adapter.incrementOne({ model: "comment", where: [{ field: "id", value: "a" }], increment: { body: 1 } })
      ).rejects.toThrow('Only number fields can be incremented, and "body" is a string field')
      await expect(adapter.incrementOne({ model: "comment", where: [], increment: { score: 1 } })).rejects.toThrow(
        "incrementOne changes a single row"
      )
    })
  })

  describe("batchWith without the app's own queries", () => {
    const pin = (id: string): WriteOperation => ({
      type: "updateMany",
      model: "comment",
      where: [
        { field: "id", value: id },
        { field: "pinned", value: false }
      ],
      update: { pinned: true }
    })
    const rate = (id: string): WriteOperation => ({
      type: "updateMany",
      model: "comment",
      where: [{ field: "id", value: id }],
      update: { score: 5 }
    })
    const add = (id: string): WriteOperation => ({
      type: "create",
      model: "comment",
      data: { id, subjectId: "post", body: "Hi" }
    })
    const save = async (...operations: WriteOperation[]) => adapter.batchWith({ queries: [], operations })
    const all = async () =>
      (await adapter.findMany({ model: "comment", sortBy: { field: "id", direction: "asc" } })).map(
        ({ id, pinned, score }) => ({ id, pinned, score })
      )

    beforeEach(async () => {
      await addComment({ id: "a" })
      await addComment({ id: "b" })
    })

    it("saves all of them when the first changes a row, whatever the others do", async () => {
      expect(await save(pin("a"), rate("nobody"), rate("a"), add("c"))).toBe(true)
      expect(await save(add("d"), rate("b"))).toBe(true)
      expect(await all()).toEqual([
        { id: "a", pinned: true, score: 5 },
        { id: "b", pinned: false, score: 5 },
        { id: "c", pinned: false, score: 0 },
        { id: "d", pinned: false, score: 0 }
      ])
    })

    it("saves nothing when the first changes no row", async () => {
      const untouched = await all()
      const none: WriteOperation[] = [
        pin("nobody"),
        { type: "update", model: "comment", where: [{ field: "id", value: "nobody" }], update: { score: 1 } },
        { type: "incrementOne", model: "comment", where: [{ field: "id", value: "nobody" }], increment: { score: 1 } },
        { type: "deleteMany", model: "comment", where: [{ field: "id", value: "nobody" }] }
      ]
      for (const first of none) {
        // The next one is the same kind of write, which SQLite would otherwise do in one statement with the first.
        expect(await save(first, pin("a"), add("c"))).toBe(false)
      }
      expect(await all()).toEqual(untouched)
    })

    it("saves nothing and throws the database's error when one of them fails", async () => {
      await expect(save(pin("a"), add("b"))).rejects.toThrow(duplicateId)
      expect(await all()).toMatchObject([{ pinned: false }, { pinned: false }])
      await expect(save()).rejects.toThrow("needs at least one write")
    })

    it("lets one of ten through at once", async ({ skip }) => {
      skip(database.isSingleConnection === true, "It has one connection")
      const answers = await Promise.all(
        Array.from({ length: 10 }, async (_, index) => save(pin("a"), add(`c${index}`)))
      )
      expect(answers.filter(Boolean)).toHaveLength(1)
      expect(await all()).toHaveLength(3)
    })
  })

  describe("batch", () => {
    it("runs writes in order and returns each result", async () => {
      await addComment({ id: "old" })
      const results = await adapter.batch([
        { type: "create", model: "comment", data: { id: "a", subjectId: "post", body: "Hi" } },
        { type: "create", model: "reaction", data: { id: "r", commentId: "a", emoji: "+1" } },
        { type: "incrementOne", model: "comment", where: [{ field: "id", value: "a" }], increment: { score: 2 } },
        { type: "update", model: "comment", where: [{ field: "id", value: "a" }], update: { body: "Edited" } },
        { type: "update", model: "comment", where: [{ field: "id", value: "nope" }], update: { body: "Edited" } },
        { type: "updateMany", model: "comment", where: [], update: { pinned: true } },
        { type: "deleteMany", model: "comment", where: [{ field: "id", value: "old" }] }
      ])
      expect(results).toEqual([
        expect.objectContaining({ id: "a", score: 0 }),
        { id: "r", commentId: "a", emoji: "+1", place: null },
        expect.objectContaining({ id: "a", score: 2 }),
        expect.objectContaining({ id: "a", body: "Edited", score: 2 }),
        null,
        2,
        1
      ])
    })

    it("applies none of its writes when one fails", async () => {
      await addComment({ id: "a" })
      await expect(
        adapter.batch([
          { type: "create", model: "comment", data: { id: "b", subjectId: "post", body: "Hi" } },
          { type: "updateMany", model: "comment", where: [], update: { body: "Edited" } },
          { type: "create", model: "comment", data: { id: "a", subjectId: "post", body: "Duplicate" } }
        ])
      ).rejects.toThrow(duplicateId)
      expect(ids(await adapter.findMany({ model: "comment" }))).toEqual(["a"])
      expect(await adapter.findOne({ model: "comment", where: [{ field: "id", value: "a" }] })).toMatchObject({
        body: "Hi"
      })
    })

    it("saves all that change the same rows at once, each in an order of its own", async ({ skip }) => {
      skip(/SQLite|D1/.test(name), "SQLite has one writer at a time, so none waits for another")
      const all = ["a", "b", "c", "d"]
      await Promise.all(all.map(async (id) => addComment({ id })))
      const add = (id: string) => ({
        type: "incrementOne" as const,
        model: "comment",
        where: [{ field: "id", value: id }],
        increment: { score: 1 }
      })
      for (let round = 0; round < 10; round += 1) {
        await Promise.all([
          adapter.batch(all.map(add)),
          adapter.batch([...all].reverse().map(add)),
          adapter.batch(["c", "a"].map(add)),
          adapter.incrementOne(add("b"))
        ])
      }
      const scores = (await adapter.findMany({ model: "comment" })).map(({ id, score }) => [id, score])
      expect(Object.fromEntries(scores)).toEqual({ a: 30, b: 30, c: 30, d: 20 })
    })

    it("creates many rows across several statements, atomically with the rest", async () => {
      const data = Array.from({ length: 25 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: `${index}` }))
      const results = await adapter.batch([
        { type: "createMany", model: "comment", data },
        { type: "createMany", model: "comment", data: [] },
        { type: "deleteMany", model: "comment", where: [{ field: "id", value: "c0" }] }
      ])
      expect(results).toEqual([25, 0, 1])
      expect(await adapter.count({ model: "comment" })).toBe(24)
      await expect(
        adapter.batch([
          { type: "createMany", model: "comment", data: [{ id: "new", subjectId: "post", body: "Hi" }] },
          { type: "createMany", model: "comment", data: [{ id: "c1", subjectId: "post", body: "Duplicate" }] }
        ])
      ).rejects.toThrow(duplicateId)
      expect(await adapter.count({ model: "comment" })).toBe(24)
    })

    it("makes many different updates in order, and counts each", async () => {
      const data = Array.from({ length: 30 }, (_, index) => ({ id: `c${index}`, subjectId: "post", body: `${index}` }))
      await adapter.createMany({ model: "comment", data })
      const day = (index: number) => new Date(Date.UTC(2027, 0, index + 1))
      const byIds = (value: string[]): Where[] => [{ field: "id", operator: "in", value }]
      // JSON can't hold a zero byte for SQLite, and PostgreSQL can't store one.
      const odd = database.provider === "sqlite" ? "A \0 zero" : "A zero"
      const results = await adapter.batch([
        ...data.map(({ id }, index): WriteOperation => ({
          type: "updateMany",
          model: "comment",
          where: [{ field: "id", value: id }],
          update: {
            score: index,
            pinned: index % 2 === 0,
            createdAt: day(index),
            metadata: { index },
            authorName: null
          }
        })),
        { type: "updateMany", model: "comment", where: byIds(["c1", "c2", "nope"]), update: { body: "Two" } },
        { type: "updateMany", model: "comment", where: byIds(["c3"]), update: { body: odd } },
        { type: "updateMany", model: "comment", where: byIds(["c4"]), update: { body: "Four" } },
        { type: "updateMany", model: "comment", where: byIds(["c4"]), update: { body: "Four again" } },
        { type: "updateMany", model: "comment", where: byIds([]), update: { body: "None" } },
        { type: "updateMany", model: "comment", where: [{ field: "score", value: 5 }], update: { body: "Five" } }
      ])
      expect(results).toEqual([...data.map(() => 1), 2, 1, 1, 1, 0, 1])
      const rows = await adapter.findMany({ model: "comment", sortBy: { field: "score", direction: "asc" } })
      expect(rows).toHaveLength(30)
      expect(rows.map(({ score, pinned, createdAt, metadata }) => ({ score, pinned, createdAt, metadata }))).toEqual(
        data.map((_, index) => ({ score: index, pinned: index % 2 === 0, createdAt: day(index), metadata: { index } }))
      )
      expect(rows.slice(0, 7).map(({ body }) => body)).toEqual(["0", "Two", "Two", odd, "Four again", "Five", "6"])
    })

    it("changes only the rows by id that match the other conditions too", async () => {
      const data = ["a", "b", "c", "d", "e"].map((id, score) => ({ id, subjectId: "post", body: "Hi", score }))
      await adapter.createMany({ model: "comment", data })
      await adapter.create({ model: "reaction", data: { id: "r", commentId: "a", emoji: "+1" } })
      const set = (id: string, body: string, ...where: Where[]): WriteOperation => ({
        type: "updateMany",
        model: "comment",
        where: [{ field: "id", value: id }, ...where],
        update: { body }
      })
      const isHigh: Where = { field: "score", operator: "gte", value: 2 }
      const hasReaction: Where = { from: "reaction", field: "commentId", matches: [{ field: "emoji", value: "+1" }] }
      const results = await adapter.batch([
        set("a", "First", isHigh),
        set("c", "Second", isHigh),
        set("d", "Third", isHigh),
        set("d", "Fourth", { field: "score", value: 3 }),
        set("e", "Fifth", { field: "score", value: 3 }),
        set("a", "Sixth", hasReaction),
        set("b", "Seventh", hasReaction)
      ])
      expect(results).toEqual([0, 1, 1, 1, 0, 1, 0])
      const rows = await adapter.findMany({ model: "comment", sortBy: { field: "id", direction: "asc" } })
      expect(rows.map(({ body }) => body)).toEqual(["Sixth", "Hi", "Second", "Fourth", "Hi"])
    })

    it("finds rows by id as single updates do", async () => {
      await adapter.createMany({
        model: "comment",
        data: ["abc", "one", "two"].map((id) => ({ id, subjectId: "post", body: "Hi" }))
      })
      const set = (where: Where, update: Row): WriteOperation => ({
        type: "updateMany",
        model: "comment",
        where: [where],
        update
      })
      const results = await adapter.batch([
        set({ field: "id", operator: "in", value: ["ABC"], mode: "insensitive" }, { body: "Any case" }),
        set({ field: "id", value: "ONE", mode: "insensitive" }, { body: "Any case" }),
        set({ field: "id", operator: "in", value: ["two", "two"] }, { body: "Twice" }),
        // The second one is about the id that the first one gave it.
        set({ field: "id", value: "two" }, { id: "three" }),
        set({ field: "id", value: "three" }, { id: "four" })
      ])
      expect(results).toEqual([1, 1, 1, 1, 1])
      const rows = await adapter.findMany({ model: "comment", sortBy: { field: "id", direction: "asc" } })
      expect(rows.map(({ id, body }) => [id, body])).toEqual([
        ["abc", "Any case"],
        ["four", "Twice"],
        ["one", "Any case"]
      ])
    })

    it("lets an update take the unique number that the one before it sets free", async () => {
      await addComment({ id: "a" })
      const places = [
        { id: "r1", place: null },
        { id: "r2", place: 1 }
      ]
      const data = places.map((row) => ({ ...row, commentId: "a", emoji: "+1" }))
      await adapter.createMany({ model: "reaction", data })
      const put = (id: string, place: number | null): WriteOperation => ({
        type: "updateMany",
        model: "reaction",
        where: [{ field: "id", value: id }],
        update: { place }
      })
      expect(await adapter.batch([put("r2", null), put("r1", 1)])).toEqual([1, 1])
      const rows = await adapter.findMany({ model: "reaction", sortBy: { field: "id", direction: "asc" } })
      expect(rows.map(({ place }) => place)).toEqual([1, null])
    })

    it("lets one write take a unique number, and any number leave it empty", async () => {
      await addComment({ id: "a" })
      const react = async (place: number | null) =>
        adapter.batch([
          { type: "create", model: "reaction", data: { commentId: "a", emoji: "+1", place } },
          { type: "incrementOne", model: "comment", where: [{ field: "id", value: "a" }], increment: { score: 1 } }
        ])
      await react(null)
      await react(null)
      const results = await Promise.allSettled([react(1), react(1), react(1)])
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1)
      expect(await adapter.count({ model: "reaction" })).toBe(3)
      expect(await adapter.findOne({ model: "comment", where: [{ field: "id", value: "a" }] })).toMatchObject({
        score: 3
      })
    })

    it("runs a single write and no writes", async () => {
      expect(await adapter.batch([])).toEqual([])
      expect(
        await adapter.batch([{ type: "create", model: "comment", data: { id: "a", subjectId: "post", body: "Hi" } }])
      ).toEqual([expect.objectContaining({ id: "a" })])
    })

    it("checks writes to a single row before running any", async () => {
      await expect(
        adapter.batch([{ type: "update", model: "comment", where: [], update: { body: "Edited" } }])
      ).rejects.toThrow("update changes a single row")
    })
  })

  it("describes its configuration for schema generators", () => {
    expect(adapter.id).toBe("drizzle")
    expect(adapter.options).toMatchObject({ provider: database.provider })
  })
})

describe("drizzleAdapter", () => {
  it.each([Number.NaN, Infinity, "2"])("rejects an invalid MySQL affected count of %s", async (affectedRows) => {
    const item = mysqlTable("item", {
      id: varchar("id", { length: 36 }).primaryKey(),
      name: varchar("name", { length: 64 })
    })
    const db = drizzleMysql(async () => ({ rows: [{ affectedRows }] }), { schema: { item } })
    const adapter = drizzleAdapter(db, { provider: "mysql" })({
      schema: tablesOf({ item: { fields: { name: { type: "string" } } } })
    })
    await expect(
      adapter.updateMany({ model: "item", where: [{ field: "id", value: "a" }], update: { name: "new" } })
    ).rejects.toThrow(/how many rows/)
  })
  it("asks MySQL to find the rows with the same value before anything about their other rows", async () => {
    const database = await databases.find(({ name }) => name === "MySQL dialect on SQLite")!.connect()
    const adapter = drizzleAdapter(database.db, { provider: "mysql", schema: database.schema })({ schema })
    const isOnPost: Where = { field: "commentId", isMany: false, matches: [{ field: "subjectId", value: "post" }] }
    const prepare = vi.spyOn(DatabaseSync.prototype, "prepare")
    await adapter.findMany({ model: "reaction", where: [isOnPost], distinct: "emoji" })
    const [query = ""] = prepare.mock.calls[0]!
    prepare.mockRestore()
    const [ofRow = "", ofFirst = ""] = query.split("not exists")
    expect(ofRow).not.toContain("NO_SEMIJOIN")
    expect(ofFirst.match(/\(select \/\*\+ NO_SEMIJOIN\(\) \*\/ /g)).toHaveLength(1)
  })

  it("tells MySQL which index finds the rows, and to look up the row that each points to", async () => {
    const id = () => varchar("id", { length: 36 }).primaryKey()
    const key = (name: string) => varchar(name, { length: 36 })
    const schema = {
      team: mysqlTable("team", { id: id(), name: key("name") }),
      project: mysqlTable("project", { id: id(), teamId: key("team_id") }, (table) => [
        index("projects_of_team").on(table.teamId)
      ]),
      task: mysqlTable("task", { id: id(), projectId: key("project_id"), title: key("title") }, (table) => [
        index("tasks_of_project").on(table.projectId, table.title),
        index("tasks_by_title").on(table.title, table.projectId)
      ]),
      note: mysqlTable("note", { id: id(), taskId: key("task_id"), by: key("by") }, (table) => [
        index("notes_of_task").on(table.taskId)
      ])
    }
    const text = { type: "string" as const, required: false }
    const of = (model: string) => ({ ...text, index: true, references: { model, field: "id" } })
    const queries: string[] = []
    const db = drizzleMysql(
      async (query) => {
        queries.push(query)
        return { rows: [] }
      },
      { schema }
    )
    const adapter = drizzleAdapter(db, { provider: "mysql" })({
      schema: tablesOf({
        team: { fields: { name: text } },
        project: { fields: { teamId: of("team") } },
        task: { fields: { projectId: of("project"), title: { ...text, index: true } } },
        note: { fields: { taskId: of("task"), by: text } }
      })
    })
    const ofTeam: Where = { field: "projectId", matches: [{ field: "teamId", value: "a" }] }
    const isNamed: Where = { field: "projectId", isMany: true, matches: [{ field: "id", operator: "ne", value: "b" }] }
    const hasNotes: Where = { from: "note", field: "taskId", isMany: true, matches: [{ field: "by", value: "c" }] }
    const findTasks = async (list: Where[]) => {
      queries.length = 0
      await adapter.findMany({ model: "task", matchAny: [list, [{ field: "title", value: "d" }]] })
      return queries[0]!.split(" union ")[0]!
    }
    const found = await findTasks([ofTeam, isNamed, hasNotes])
    expect(found).toContain("(select /*+ INDEX(`task` `tasks_of_project`) */ `id` as `id` from `task`")
    expect(found).toContain("`task`.`project_id` in (select `id` from `project`")
    expect(found).toContain("exists (select /*+ NO_SEMIJOIN() */ 1 from `project`")
    expect(found).toContain("exists (select 1 from `note`")
    expect(await findTasks([ofTeam, { field: "title", value: "e" }])).not.toContain("INDEX(")
  })

  it("starts from the few rows that a condition on another row is about on SQLite", async () => {
    const node = { id: text("id").primaryKey(), parentId: text("parent_id"), size: integer("size") }
    const fields = (model: string) => ({
      parentId: { type: "string" as const, required: false, index: true, references: { model, field: "id" } },
      size: { type: "number" as const, required: false }
    })
    const schema = {
      team: sqliteTable("team", node),
      member: sqliteTable("member", node),
      project: sqliteTable("project", node),
      task: sqliteTable("task", node)
    }
    const database = await databases[0]!.connect()
    const db = database.db as unknown as { run: (query: SQL) => Promise<unknown> }
    await Promise.all(
      Object.keys(schema).map(async (name) => {
        await db.run(sql`create table ${sql.identifier(name)} (id text primary key, parent_id text, size integer)`)
        await db.run(sql`create index ${sql.identifier(`${name}_parent`)} on ${sql.identifier(name)} (parent_id)`)
      })
    )
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", schema })({
      schema: tablesOf({
        team: { fields: fields("team") },
        member: { fields: fields("team") },
        project: { fields: fields("team") },
        task: { fields: fields("project") }
      })
    })
    const add = async (model: string, rows: Row[]) => adapter.createMany({ model, data: rows })
    await add("team", [{ id: "red" }, { id: "blue" }])
    await add("member", [{ id: "ada", parentId: "red" }])
    await add("project", [{ id: "roof", parentId: "red", size: 9 }, { id: "floor", parentId: "blue" }, { id: "wall" }])
    await add("task", [
      { id: "tiles", parentId: "roof" },
      { id: "wood", parentId: "floor" },
      { id: "bricks", parentId: "wall" },
      { id: "none" }
    ])

    /** The rows that match, and the steps of how they're found that read a whole table or join one. */
    const read = async (model: string, where: Where, distinct?: string) => {
      const prepare = vi.spyOn(DatabaseSync.prototype, "prepare")
      const rows = await adapter.findMany({ model, where: [where], distinct })
      const [query] = prepare.mock.calls[0]!
      const [sqlite] = prepare.mock.contexts as DatabaseSync[]
      prepare.mockRestore()
      const values = Array.from(query.matchAll(/\?/g), () => "any")
      const plan = sqlite!
        .prepare(`explain query plan ${query}`)
        .all(...values)
        .map(({ detail }) => String(detail))
      return { ids: rows.map(({ id }) => id), scans: plan.filter((step) => /^SCAN|EXISTS/.test(step)) }
    }
    /** Does that for the tasks of the projects that match. */
    const find = async (project: Where, distinct?: string) =>
      read("task", { field: "parentId", matches: [project] }, distinct)
    // Of the teams that someone is in.
    const inTeam: Where = { from: "member", field: "parentId", matches: [{ field: "id", value: "ada" }] }
    expect(await find({ field: "parentId", matches: [inTeam] })).toEqual({ ids: ["tiles"], scans: [] })
    // Of a team that's named.
    expect(await find({ field: "parentId", value: "blue" })).toEqual({ ids: ["wood"], scans: [] })
    expect(await find({ field: "parentId", operator: "in", value: ["red"] })).toEqual({ ids: ["tiles"], scans: [] })
    // Many projects can be of no team, so each task's own project is looked up.
    expect(await find({ field: "parentId", value: null })).toEqual({ ids: ["bricks"], scans: ["SCAN task"] })
    // Rows that point to a team are found first, unless very many can match. Then each team is checked for one.
    const ofRoof: Where = { from: "project", field: "parentId", matches: [{ field: "id", value: "roof" }] }
    expect(await read("team", ofRoof)).toEqual({ ids: ["red"], scans: [] })
    expect(await read("team", { ...ofRoof, isMany: true })).toEqual({ ids: ["red"], scans: ["SCAN team"] })
    // Nor when no index finds them, since that reads every project there is. An index has the ones of each team.
    const isBig: Where = { field: "size", value: 9 }
    const withBig: Where = { from: "project", field: "parentId", matches: [isBig] }
    expect(await read("team", withBig)).toEqual({ ids: ["red"], scans: ["SCAN team"] })
    // Whoever asks can say that it's few of them.
    expect(await read("team", { ...withBig, isMany: false })).toEqual({ ids: ["red"], scans: ["SCAN related0"] })
    expect(await find(isBig)).toEqual({ ids: ["tiles"], scans: ["SCAN task"] })
    const ofBig: Where = { field: "parentId", matches: [isBig], isMany: false }
    expect(await read("task", ofBig)).toEqual({ ids: ["tiles"], scans: ["SCAN related0"] })
    // That comes before looking for an earlier task of the same project, and isn't joined after it.
    expect(await find({ field: "parentId", value: null }, "parentId")).toEqual({
      ids: ["bricks"],
      scans: ["SCAN task"]
    })
    await database.close?.()
  })

  it("goes straight to a later page, however many rows come before it", async () => {
    const database = await databases[0]!.connect()
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", schema: database.schema })({ schema })
    const sqlite = vi.spyOn(DatabaseSync.prototype, "prepare")
    /** How a page after the first is found by the index on a comment's id. */
    const planOf = async (direction: "asc" | "desc") => {
      sqlite.mockClear()
      await adapter.findMany({
        model: "comment",
        sortBy: [
          { field: "id", direction },
          { field: "score", direction }
        ],
        after: { id: "m", score: 1 },
        limit: 2
      })
      const [query] = sqlite.mock.calls[0]!
      const plan = (sqlite.mock.contexts[0] as DatabaseSync)
        .prepare(`explain query plan ${query}`)
        .all(...Array.from(query.matchAll(/\?/g), () => "any"))
      return plan.map(({ detail }) => String(detail))
    }
    expect(await planOf("asc")).toContainEqual(expect.stringMatching(/^SEARCH comment USING INDEX \S+ \(id>\?\)$/))
    expect(await planOf("desc")).toContainEqual(expect.stringMatching(/^SEARCH comment USING INDEX \S+ \(id<\?\)$/))
    sqlite.mockRestore()
    await database.close?.()
  })

  it("keeps SQLite from an index that finds far more, also without statistics", async () => {
    const order = sqliteTable("order", {
      id: text("id").primaryKey(),
      shopId: text("shop_id").notNull(),
      couponId: text("coupon_id"),
      at: integer("at").notNull()
    })
    const shop = sqliteTable("shop", { id: text("id").primaryKey(), city: text("city").notNull() })
    const database = await databases[0]!.connect()
    const db = database.db as unknown as { run: (query: SQL) => Promise<unknown> }
    await db.run(sql`create table shop (id text primary key, city text not null)`)
    await db.run(sql`create table "order" (id text primary key, shop_id text not null, coupon_id text, at integer)`)
    // SQLite takes the last of two that look as good.
    await db.run(sql`create index order_shop on "order" (shop_id, at)`)
    await db.run(sql`create index order_coupon on "order" (coupon_id, at)`)
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", schema: { order, shop } })({
      schema: tablesOf({
        shop: { fields: { city: { type: "string" } } },
        order: {
          fields: {
            shopId: { type: "string", references: { model: "shop", field: "id" } },
            couponId: { type: "string", required: false },
            at: { type: "number" }
          },
          indexes: [{ fields: ["shopId", "at"] }, { fields: ["couponId", "at"] }]
        }
      })
    })
    await adapter.create({ model: "shop", data: { id: "north", city: "Oslo" } })
    await adapter.createMany({
      model: "order",
      data: [
        { id: "plain", shopId: "north", at: 1 },
        { id: "cheap", shopId: "north", couponId: "half", at: 2 }
      ]
    })
    const read = async (query: Parameters<typeof adapter.findMany>[0]) => {
      const prepare = vi.spyOn(DatabaseSync.prototype, "prepare")
      const rows = await adapter.findMany(query)
      const [[text]] = prepare.mock.calls as [[string]]
      const [sqlite] = prepare.mock.contexts as DatabaseSync[]
      prepare.mockRestore()
      const values = Array.from(text.matchAll(/\?/g), () => 1)
      const plan = sqlite!.prepare(`explain query plan ${text}`).all(...values)
      const used = plan.flatMap(({ detail }) => /INDEX (order_\w+)/.exec(String(detail))?.[1] ?? [])
      return { ids: rows.map(({ id }) => id), used }
    }
    const inNorth: Where = { field: "shopId", value: "north" }
    const isSince: Where = { field: "at", operator: "gt", value: 0 }
    const hasNone: Where = { field: "couponId", value: null }
    const isHalf: Where = { field: "couponId", value: "half" }
    // Most orders have no coupon, so that isn't what finds a shop's.
    expect(await read({ model: "order", where: [inNorth, isSince, hasNone] })).toEqual({
      ids: ["plain"],
      used: ["order_shop"]
    })
    const mine = await read({ model: "order", where: [isSince, hasNone], matchAny: [[inNorth], [inNorth, isSince]] })
    expect(mine).toEqual({ ids: ["plain"], used: ["order_shop", "order_shop"] })
    // It still can be when nothing else is.
    expect((await read({ model: "order", where: [isSince, hasNone] })).used).toEqual(["order_coupon"])
    // A shop's own orders are looked through for the coupon, and not everyone's with that coupon for the shop.
    const withHalf: Where = { from: "order", field: "shopId", matches: [isHalf, isSince], isMany: true }
    expect(await read({ model: "shop", where: [withHalf] })).toEqual({ ids: ["north"], used: ["order_shop"] })
    await database.close?.()
  })

  it("looks for an earlier row by an index on SQLite", async () => {
    const visit = sqliteTable("visit", {
      id: text("id").primaryKey(),
      person: text("person").notNull(),
      at: integer("at", { mode: "timestamp_ms" })
    })
    const database = await databases[0]!.connect()
    const db = database.db as unknown as { run: (query: SQL) => Promise<unknown> }
    await db.run(sql`create table visit (id text primary key, person text not null, at integer)`)
    await db.run(sql`create index visit_person_at on visit (person, at)`)
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", schema: { visit } })({
      schema: tablesOf({ visit: { fields: { person: { type: "string" }, at: { type: "date", required: false } } } })
    })
    await adapter.createMany({
      model: "visit",
      data: [1, 2, 3].flatMap((day) => ["ada", "lin"].map((person) => ({ person, at: new Date(day * 1000) })))
    })
    const prepare = vi.spyOn(DatabaseSync.prototype, "prepare")
    const find = async (direction: "asc" | "desc") => {
      const visits = await adapter.findMany({
        model: "visit",
        where: [{ field: "at", operator: "gte", value: new Date(2000) }],
        distinct: "person",
        sortBy: [{ field: "at", direction }]
      })
      return visits.map(({ at }) => at)
    }
    expect(await find("asc")).toEqual([new Date(2000), new Date(2000)])
    expect(await find("desc")).toEqual([new Date(3000), new Date(3000)])
    const [sqlite] = prepare.mock.contexts as DatabaseSync[]
    const plans = prepare.mock.calls.map(([query]) =>
      sqlite!
        .prepare(`explain query plan ${query}`)
        .all(...Array.from(query.matchAll(/\?/g), () => 0))
        .map(({ detail }) => String(detail))
        .find((step) => step.startsWith("SEARCH earlier"))
    )
    prepare.mockRestore()
    // It stops at the row itself, and doesn't go through everything the same person has later.
    expect(plans[0]).toContain("(person=? AND at>? AND at<?)")
    expect(plans[1]).toContain("(person=? AND at>?)")
    await database.close?.()
  })

  it("needs generated ids on MySQL", () => {
    expect(() =>
      drizzleAdapter({ select: {}, insert: {}, update: {}, delete: {} }, { provider: "mysql", generateId: false })
    ).toThrow("MySQL can't return a created row without its id")
  })

  it("leaves ids to the schema when generateId is false", async () => {
    const comment = sqliteTable("comment", {
      id: text("id")
        .primaryKey()
        .$defaultFn(() => "from-schema"),
      subjectId: text("subject_id").notNull(),
      body: text("body").notNull(),
      score: integer("score").notNull(),
      pinned: integer("pinned", { mode: "boolean" }).notNull(),
      createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
    })
    const database = await databases[0]!.connect()
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", generateId: false, schema: { comment } })({
      schema
    })
    expect(await adapter.create({ model: "comment", data: { subjectId: "post", body: "Hi" } })).toMatchObject({
      id: "from-schema"
    })
    await database.close?.()
  })

  describe("the queries that a request can make", () => {
    const limitsOf = (db: TestDatabase["db"], limits?: DatabaseLimits) =>
      drizzleAdapter(db, { provider: "sqlite", schema: {}, limits })({ schema: {} }).limits
    // What D1 is isn't asked of it, so there's no database behind it.
    const d1 = drizzleD1({} as Parameters<typeof drizzleD1>[0])

    it("are 1,000 on D1, unless the app says otherwise", () => {
      expect(limitsOf(d1)).toEqual({ queriesPerRequest: 1000 })
      expect(limitsOf(d1, { queriesPerRequest: 10_000 })).toEqual({ queriesPerRequest: 10_000 })
      expect(limitsOf(d1, {})).toEqual({ queriesPerRequest: 1000 })
    })

    it("have no limit on another database, unless the app says so", async () => {
      const { db } = await databases.find(({ name }) => name === "SQLite with batch()")!.connect()
      expect(limitsOf(db)).toEqual({ queriesPerRequest: undefined })
      expect(limitsOf(db, { queriesPerRequest: 20 })).toEqual({ queriesPerRequest: 20 })
    })

    it("are known of a D1 that's only there once a request has started", () => {
      const request: { db?: object } = {}
      const db = new Proxy({} as TestDatabase["db"], {
        get: (_none, key) => {
          if (!request.db) {
            throw new Error("There's no request yet.")
          }
          return Reflect.get(request.db, key) as unknown
        }
      })
      const adapter = drizzleAdapter(db, { provider: "sqlite", schema: {} })({ schema: {} })
      request.db = d1
      expect(adapter.limits).toEqual({ queriesPerRequest: 1000 })
    })

    it.each([0, -1, Number.NaN])("can't be %s", (queriesPerRequest) => {
      expect(() => limitsOf(d1, { queriesPerRequest })).toThrow("at least 1")
    })
  })

  describe("a write that the database ends so another can go on", () => {
    const deadlock = (more: object) => Object.assign(new Error("Failed query"), more)
    const causes = [
      ["PostgreSQL", deadlock({ cause: deadlock({ code: "40P01" }) })],
      ["PostgreSQL, when both changed the same rows", deadlock({ cause: deadlock({ code: "40001" }) })],
      ["MySQL", deadlock({ cause: deadlock({ code: "ER_LOCK_DEADLOCK" }) })],
      ["PlanetScale", deadlock({ cause: new Error("Deadlock found (errno 1213) (sqlstate 40001)") })]
    ] as const

    /** Fails the first few times that something is inserted. */
    async function failing(times: number, error: Error, more: object = {}) {
      const { db, close } = await databases[0]!.connect()
      let tries = 0
      const insert = (...given: unknown[]) => {
        tries += 1
        if (tries <= times) {
          throw error
        }
        return (db as unknown as { insert: (...args: unknown[]) => unknown }).insert(...given)
      }
      const adapter = drizzleAdapter(Object.assign(Object.create(db) as typeof db, { insert, ...more }), {
        provider: "sqlite"
      })({ schema })
      const add = async () => adapter.create({ model: "comment", data: { id: "a", subjectId: "post", body: "Hi" } })
      return { add, close, tries: () => tries }
    }

    it.each(causes)("runs again on %s", async (_, error) => {
      const { add, close, tries } = await failing(2, error)
      expect(await add()).toMatchObject({ id: "a" })
      expect(tries()).toBe(3)
      await close?.()
    })

    it("fails when it keeps happening, for any other reason, and in a transaction of the app's own", async () => {
      const error = causes[0][1]
      const cases = [
        [await failing(100, error), 10],
        [await failing(1, new Error("The disk is full")), 1],
        [await failing(1, error, { rollback: () => undefined }), 1]
      ] as const
      for (const [{ add, close, tries }, expected] of cases) {
        await expect(add()).rejects.toThrow(/Failed query|The disk is full/)
        expect(tries()).toBe(expected)
        await close?.()
      }
    })
  })

  it("keeps the order of updates when the schema fills in a unique field", async () => {
    const database = await databases[0]!.connect()
    const db = database.db as unknown as { run: (query: SQL) => Promise<unknown> }
    await db.run(sql`create table versioned (id text primary key, body text not null, version text unique)`)
    const versioned = sqliteTable("versioned", {
      id: text("id").primaryKey(),
      body: text("body").notNull(),
      version: text("version").unique()
    })
    const versions = ["third", "second"]
    const fields = {
      body: { type: "string", required: true },
      version: { type: "string", required: false, unique: true, onUpdate: () => versions.shift() ?? null }
    } as const
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", schema: { versioned } })({
      schema: tablesOf({ versioned: { fields } })
    })
    const rows = [
      { id: "a", body: "Hi", version: "first" },
      { id: "b", body: "Hi", version: "second" }
    ]
    await adapter.batch([{ type: "createMany", model: "versioned", data: rows }])
    // The first of them gives up the version that the second one gets.
    const change = (id: string) => ({
      type: "updateMany" as const,
      model: "versioned",
      where: [{ field: "id", value: id }],
      update: { body: "Hello" }
    })
    expect(await adapter.batch([change("b"), change("a")])).toEqual([1, 1])
    await database.close?.()
  })

  it.each([
    ["numbers", integer("id").primaryKey()],
    ["a type of the app's own", ownId("id").primaryKey()]
  ])("counts what each update in a batch changed when ids are %s", async (_, id) => {
    const database = await databases[0]!.connect()
    const db = database.db as unknown as { run: (query: SQL) => Promise<unknown> }
    await db.run(sql`create table numbered (id integer primary key, body text not null)`)
    const numbered = sqliteTable("numbered", { id, body: text("body").notNull() })
    const adapter = drizzleAdapter(database.db, { provider: "sqlite", generateId: false, schema: { numbered } })({
      schema: tablesOf({ numbered: { fields: { body: { type: "string", required: true } } } })
    })
    const made = await Promise.all(
      ["one", "two"].map(async (body) => adapter.create<{ id: string }>({ model: "numbered", data: { body } }))
    )
    const change = (ids: string[], body: string) => ({
      type: "updateMany" as const,
      model: "numbered",
      where: [{ field: "id", operator: "in" as const, value: ids }],
      update: { body }
    })
    const [first, second] = made.map((row) => row.id)
    expect(await adapter.batch([change([first!], "three"), change([second!, "9"], "four")])).toEqual([1, 1])
    await database.close?.()
  })
})
