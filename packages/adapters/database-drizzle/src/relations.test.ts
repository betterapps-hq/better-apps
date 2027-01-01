import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { drizzle } from "drizzle-orm/sqlite-proxy"
import { afterEach, beforeEach } from "vite-plus/test"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
import { open, sqliteSchema } from "../test/databases.js"
import { drizzleAdapter } from "./index.js"

const schema = {
  ...sqliteSchema,
  badge: sqliteTable("badge", {
    id: text("id").primaryKey(),
    commentId: text("comment_id").notNull().unique(),
    label: text("label").notNull()
  }),
  note: sqliteTable("note", {
    id: text("id").primaryKey(),
    commentId: text("comment_id"),
    ratings: text("ratings", { mode: "json" }).notNull()
  })
}
let connection: ReturnType<typeof open>
beforeEach(() => {
  connection = open()
  connection.sqlite.exec(`
    CREATE TABLE badge(id TEXT PRIMARY KEY,comment_id TEXT NOT NULL UNIQUE REFERENCES comment(id),label TEXT NOT NULL);
    CREATE TABLE note(id TEXT PRIMARY KEY,comment_id TEXT REFERENCES comment(id),ratings TEXT NOT NULL);
  `)
})
afterEach(() => connection.sqlite.close())
relationTests(() => {
  const { query, atomic } = connection
  const db = drizzle(
    async (sql, params, method) => query(sql, params, method),
    (queries) => atomic(() => queries.map(({ sql, params, method }) => query(sql, params, method))),
    { schema }
  )
  return drizzleAdapter(db, { provider: "sqlite", schema })({ schema: relationSchema })
})
