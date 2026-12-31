import { expect, it } from "vite-plus/test"
import { jsonInsertBatches } from "./json-inserts.js"
import { sqlServerInserts } from "./mssql-inserts.js"
import { sqlAdapter, type SqlConnection } from "./sql.js"

const data = Array.from({ length: 40 }, (_, i) => ({ id: String(i), author: "user", amount: i }))
const fields = {
  authorName: { type: "string", fieldName: "author" },
  amount: { type: "number", bigint: true }
} as const
const schema = { note: { modelName: "note", fields } }

it("bounds JSON batches by row count and encoded size before writing", () => {
  expect(jsonInsertBatches(data, (row) => row, 30)?.map((batch) => JSON.parse(batch).length)).toEqual([30, 10])
  expect(jsonInsertBatches(data, (row) => (row.id === "2" ? { s: "a".repeat(599960) } : row), 1000)).toHaveLength(3)
  expect(jsonInsertBatches(data, () => ({ s: "a".repeat(600000) }), 1000)).toBeUndefined()
  expect(jsonInsertBatches([], (row) => row, 10)).toBeUndefined()
})
it("keeps SQL Server values separate from names and falls back on missing or unsafe fields", () => {
  const plan = (last: Record<string, unknown>) =>
    sqlServerInserts(fields, ["id", "author", "amount"], [...data, last], (name) => name)
  const bulk = plan({ id: "new", author: null, amount: 9007199254740993n })!
  expect(bulk.layout).toContain("author nvarchar(max)")
  expect(JSON.parse(bulk.batches[0]!).at(-1)).toEqual(["new", null, "9007199254740993"])
  expect(plan({ id: "new", amount: 1 })).toBeUndefined()
  expect(plan({ id: "new", author: "x", amount: Infinity })).toBeUndefined()
})
it.each([120, 130])("checks SQL Server compatibility %i once per adapter", async (level) => {
  const queries: string[] = []
  const client: SqlConnection = {
    client: {},
    bind: () => client,
    transaction: (run) => run(client),
    async execute() {
      return 0
    },
    async query(sql) {
      queries.push(sql)
      return sql.includes("sys.databases") ? [{ compatibility_level: level }] : [...data].reverse()
    }
  }
  const db = sqlAdapter("test", client, { provider: "mssql" })({ schema })
  for (let i = 0; i < 2; i++) {
    const rows = await db.createMany({
      model: "note",
      data: data.map(({ id, author, amount }) => ({ id, authorName: author, amount }))
    })
    expect(rows.map((row) => row.id)).toEqual(data.map((row) => row.id))
  }
  expect(queries).toHaveLength(3)
  expect(queries[1]).toContain(level === 130 ? "OPENJSON(@1)" : "VALUES")
})
