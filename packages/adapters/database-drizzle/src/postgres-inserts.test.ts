import { sql } from "drizzle-orm"
import { customType, jsonb, integer, pgTable, text, PgDialect } from "drizzle-orm/pg-core"
import { expect, it } from "vite-plus/test"
import { postgresInserts } from "./postgres-inserts.js"

const table = pgTable("entries", {
  id: text("id").primaryKey(),
  label: text("visible_label").default("default"),
  score: integer("points")
})
const rows = Array.from({ length: 40 }, (_, i) => ({ id: String(i), label: "private", score: i }))

it("selects the physical columns by name and binds one payload", () => {
  const inserts = postgresInserts(table, rows)!
  expect(inserts).toHaveLength(1)
  const query = new PgDialect().sqlToQuery(inserts[0]!)
  expect(query.sql).toContain('select "id", "visible_label", "points" from json_populate_recordset')
  expect(query.sql).not.toContain("private")
  expect(JSON.parse(String(query.params[0]))[0]).toEqual({ id: "0", visible_label: "private", points: 0 })
})
it("uses Drizzle values for defaults, custom encoders, computed columns and SQL expressions", () => {
  expect(
    postgresInserts(pgTable("payload", { label: jsonb("label") }), [...rows, { label: sql`now()` }])
  ).toBeUndefined()
  const custom = customType<{ data: string }>({ dataType: () => "text", toDriver: (value) => value.toUpperCase() })
  expect(postgresInserts(pgTable("encoded", { id: custom("id") }), rows)).toBeUndefined()
  expect(
    postgresInserts(
      pgTable("generated", { id: text("id"), slug: text("slug").generatedAlwaysAs(sql`lower(id)`) }),
      rows
    )
  ).toBeUndefined()
  expect(postgresInserts(table, [...rows, { id: "new", label: new Date(Number.NaN) }])).toBeUndefined()
  expect(postgresInserts(table, [...rows, { id: "new" }])).toBeUndefined()
  expect(postgresInserts(table, [...rows, { id: "new", label: sql`now()` }])).toBeUndefined()
})
