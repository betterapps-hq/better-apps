import { readFileSync } from "node:fs"
import { drizzle } from "drizzle-orm/node-postgres"
import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

const host = process.env.BETTER_APPS_PG_HOST
if (!host) {
  throw new Error("Set BETTER_APPS_PG_HOST to the PostgreSQL server for Better Invoices.")
}

const pool = new Pool({
  host,
  port: Number(process.env.BETTER_APPS_PG_PORT ?? 5432),
  user: process.env.BETTER_APPS_PG_USER,
  password: process.env.BETTER_APPS_PG_PASSWORD,
  database: "betterapps",
  ssl:
    host === "127.0.0.1"
      ? false
      : {
          rejectUnauthorized: true,
          ca: process.env.BETTER_APPS_PG_CA ? readFileSync(process.env.BETTER_APPS_PG_CA) : undefined
        },
  max: 4,
  connectionTimeoutMillis: 10000,
  allowExitOnIdle: true
})

pool.on("error", () => console.error("Better Invoices lost an idle PostgreSQL connection."))

export const db = drizzle(pool)
export const transactions = new Kysely({ dialect: new PostgresDialect({ pool }) })
