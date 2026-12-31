// Makes an app's tables the way the app does: `better-apps generate` writes the Drizzle schema, and drizzle-kit turns it
// into SQL.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import type { DatabaseSchema } from "better-apps"
import { providers, type ServerKind } from "./kinds.js"

type Provider = (typeof providers)[ServerKind]
type Tables = Record<string, unknown>

/** The tables of an app, for one kind of database. */
export interface TableSet {
  /** The same for apps with the same tables. */
  hash: string
  /** Drizzle's tables. */
  tables: Tables
  /** The SQL that makes them. */
  statements: readonly string[]
  names: readonly string[]
}

const folder = resolve(import.meta.dirname, "../.generated")
const kit = createRequire(import.meta.url).resolve("drizzle-kit/api")
const nothing = async () => ({ rows: [] })

/** Databases that are only there to say which kind of tables to write. */
const placeholders = {
  sqlite: async () => (await import("drizzle-orm/sqlite-proxy")).drizzle(nothing),
  pg: async () => (await import("drizzle-orm/pg-proxy")).drizzle(nothing),
  mysql: async () => (await import("drizzle-orm/mysql-proxy")).drizzle(nothing)
}

async function writeSql(provider: Provider, tables: Tables): Promise<string[]> {
  const {
    generateDrizzleJson,
    generateMigration,
    generateMySQLDrizzleJson,
    generateMySQLMigration,
    generateSQLiteDrizzleJson,
    generateSQLiteMigration
  } = await import("drizzle-kit/api")
  switch (provider) {
    case "sqlite":
      return generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(tables))
    case "pg":
      return generateMigration(generateDrizzleJson({}), generateDrizzleJson(tables))
    case "mysql":
      return generateMySQLMigration(await generateMySQLDrizzleJson({}), await generateMySQLDrizzleJson(tables))
  }
}

/** Writes a file that others can be writing too, so that nobody reads half of one. */
function writeWhole(file: string, text: string): void {
  const mine = `${file}.${process.pid}`
  writeFileSync(mine, text)
  try {
    renameSync(mine, file)
  } catch (error) {
    // Windows refuses this while someone reads the file, and then it's there already.
    if (!existsSync(file)) {
      throw error
    }
  }
}

/** Makes the tables of an app. drizzle-kit takes a second, so what it wrote is kept for the next time. */
export async function makeTables(
  schema: DatabaseSchema,
  kind: ServerKind | "sqlite",
  schemaName?: string
): Promise<TableSet> {
  const provider = providers[kind]
  const { generateTables } = await import("@better-apps/cli")
  const { code = "" } = await generateTables({
    database: drizzleAdapter(await placeholders[provider](), { provider, schemaName }),
    tables: schema
  })
  const hash = createHash("sha256").update(`${kit}\n${code}`).digest("hex").slice(0, 10)
  const file = join(folder, `${provider}-${hash}.ts`)
  const sqlFile = join(folder, `${provider}-${hash}.json`)
  if (!existsSync(file)) {
    mkdirSync(folder, { recursive: true })
    writeWhole(file, code)
  }
  const tables = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as Tables
  if (!existsSync(sqlFile)) {
    writeWhole(sqlFile, JSON.stringify(await writeSql(provider, tables)))
  }
  const statements = JSON.parse(readFileSync(sqlFile, "utf8")) as string[]
  const names = statements.flatMap((sql) => /^CREATE TABLE [`"](\w+)[`"]/.exec(sql)?.[1] ?? [])
  return { hash, tables, statements, names }
}
