import { drizzle } from "drizzle-orm/sqlite-proxy"
import { betterAuthTests } from "../../../tooling/adapter-test/test/better-auth.js"
import { makeTables } from "../../../tooling/testing/src/tables.js"
import { open } from "../test/databases.js"
import { generatedServer } from "../test/generated.js"
import { drizzleAdapter } from "./index.js"

await betterAuthTests("drizzle-sqlite", async (schema) => {
  const { tables, statements } = await makeTables(schema, "sqlite")
  const { sqlite, query } = open(undefined, statements)
  const db = drizzle(async (sql, params, method) => query(sql, params, method), { schema: tables })
  return {
    open: (generateId) =>
      drizzleAdapter(db, { provider: "sqlite", schema: tables, batch: false, generateId })({ schema }),
    close: () => sqlite.close()
  }
})

if (process.env.BETTER_APPS_TEST_SERVERS === "1") {
  for (const kind of ["pg", "mysql"] as const) {
    await betterAuthTests("drizzle-" + kind, generatedServer(kind))
  }
}
