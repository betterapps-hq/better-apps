// Makes scheduling's tables for the database that the tests run on, the way an app does: `better-apps generate` writes
// the Drizzle schema, and drizzle-kit turns it into SQL. It runs once, before the tests of `vp test --mode <database>`.
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { generateSchema } from "@better-apps/cli"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import {
  generateDrizzleJson,
  generateMigration,
  generateMySQLDrizzleJson,
  generateMySQLMigration,
  generateSQLiteDrizzleJson,
  generateSQLiteMigration
} from "drizzle-kit/api"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql-proxy"
import { drizzle as drizzlePg } from "drizzle-orm/pg-proxy"
import { drizzle as drizzleSqlite } from "drizzle-orm/sqlite-proxy"
import { scheduling } from "../src/index.js"

type Schema = Record<string, unknown>

const nothing = async () => ({ rows: [] })

const kinds = {
  sqlite: {
    db: () => drizzleSqlite(nothing),
    migrate: async (schema: Schema) =>
      generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema))
  },
  pg: {
    db: () => drizzlePg(nothing),
    migrate: async (schema: Schema) => generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema))
  },
  mysql: {
    db: () => drizzleMysql(nothing),
    migrate: async (schema: Schema) =>
      generateMySQLMigration(await generateMySQLDrizzleJson({}), await generateMySQLDrizzleJson(schema))
  }
}

export default async function prepare() {
  const provider = process.env["BETTER_APPS_TEST_PROVIDER"] as keyof typeof kinds
  const { db, migrate } = kinds[provider]
  const folder = join(import.meta.dirname, "../.generated")
  mkdirSync(folder, { recursive: true })
  const { code = "" } = await generateSchema({
    database: drizzleAdapter(db(), { provider }),
    features: [scheduling()]
  })
  const file = join(folder, `${provider}.ts`)
  writeFileSync(file, code)
  const statements = await migrate((await import(pathToFileURL(file).href)) as Schema)
  writeFileSync(join(folder, `${provider}.json`), JSON.stringify(statements))
}
