import { readFileSync } from "node:fs"
import type { SQLWrapper } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
export { and, asc, desc, eq, inArray, isNull, lt } from "drizzle-orm"

const host = process.env.BETTER_APPS_PG_HOST
if (!host) {
  throw new Error("Set the PostgreSQL host for Better Pages.")
}
export const pool = new Pool({
  host,
  user: process.env.BETTER_APPS_PG_USER,
  password: process.env.BETTER_APPS_PG_PASSWORD,
  port: Number(process.env.BETTER_APPS_PG_PORT ?? 5432),
  database: "betterapps",
  ssl:
    host === "127.0.0.1"
      ? false
      : {
          rejectUnauthorized: true,
          ca: process.env.BETTER_APPS_PG_CA ? readFileSync(process.env.BETTER_APPS_PG_CA) : undefined
        },
  max: 6,
  connectionTimeoutMillis: 10000,
  allowExitOnIdle: true
})
pool.on("error", () => console.error("Better Pages lost an idle PostgreSQL connection."))
const database = drizzle(pool)
export const db = Object.assign(database, {
  async batch(queries: SQLWrapper[]) {
    await database.transaction(async (tx) => {
      for (const query of queries) {
        await tx.execute(query.getSQL())
      }
    })
  }
})
