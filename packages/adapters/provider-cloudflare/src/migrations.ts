import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { FeatureMigration } from "better-apps"
import { migrationNames, pendingMigrations } from "better-apps/deployment"
import type { Command } from "./cli.js"

/** D1 records filenames. Include content hashes so edits and reordered migrations fail closed. */
export async function stageMigrations(
  source: string | undefined,
  directory: string,
  features: readonly FeatureMigration[] = []
) {
  if (features.length) {
    const folder = join(directory, "features")
    await mkdir(folder)
    for (const [index, name] of migrationNames(features).entries()) {
      const sql = features[index]!.sql
      await writeFile(join(folder, name), sql.endsWith(";") ? sql : sql + ";")
    }
  }
  if (!source) {
    if (features.length) {
      return []
    }
    throw new Error("Pass the directory of D1 migrations.")
  }
  const migrations = join(directory, "migrations")
  await mkdir(migrations)
  const entries = new Map(
    (await readdir(source, { withFileTypes: true })).filter((f) => f.name.endsWith(".sql")).map((f) => [f.name, f])
  )
  let previous = -1n
  const names: string[] = []
  for (const file of [...entries.keys()].sort()) {
    const match = /^(\d+)[-_][a-z0-9_-]+\.sql$/.exec(file)
    if (!entries.get(file)?.isFile() || !match || BigInt(match[1]!) <= previous) {
      throw new Error("Use regular, numbered SQL files such as 001_initial.sql in ascending order.")
    }
    previous = BigInt(match[1]!)
    const sql = (await readFile(join(source, file), "utf8")).replaceAll("\r\n", "\n").trim()
    if (!sql) {
      throw new Error(`Add SQL to ${file} before deploying.`)
    }
    const hash = createHash("sha256").update(sql).digest("hex")
    const name = file.slice(0, -4) + "_" + hash + ".sql"
    await writeFile(join(migrations, name), sql.endsWith(";") ? sql : sql + ";")
    names.push(name)
  }
  if (!names.length && !features.length) {
    throw new Error("Add the initial D1 migration before deploying.")
  }
  return names
}

export async function applyMigrations(
  command: Command,
  id: string,
  directory: string,
  names: string[],
  features: readonly FeatureMigration[] = []
) {
  const query = async (sql: string) => {
    const result = (await command(["d1", "query", id, "--sql", sql])) as {
      results: { name: string }[]
      success: boolean
    }[]
    if (!result[0]?.success || !Array.isArray(result[0].results)) {
      throw new Error("Could not check D1 migration history.")
    }
    return result[0].results
  }
  async function history(table: string) {
    const exists = await query(`SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`)
    return exists.length ? query(`SELECT name FROM ${table} ORDER BY id`) : []
  }
  const table = "better_apps_migrations"
  const applied = await history(table)
  if (applied.some((row, i) => row.name !== names[i])) {
    throw new Error("Restore the original D1 migration files and put changes in a new migration.")
  }
  const ledger = "better_apps_feature_migrations"
  const versions = migrationNames(features)
  const previous = features.length ? (await history(ledger)).map((row) => row.name) : []
  const pending = pendingMigrations(versions, previous)
  if (applied.length < names.length) {
    await command(["d1", "migrations", "apply", id, "--dir", "migrations", "--table", table], directory)
    const after = await query(`SELECT name FROM ${table} ORDER BY id`)
    if (after.length !== names.length || after.some((row, i) => row.name !== names[i])) {
      throw new Error("D1 did not apply all of the reviewed migrations.")
    }
  }
  if (pending.length) {
    // App migrations run first and may already have added this column. SQLite has no ADD COLUMN IF NOT EXISTS.
    // Keep the canonical filename so D1 records the same history for adopted and fresh databases.
    const retryColumn = features.findIndex(
      (migration) =>
        migration.feature === "$core" &&
        migration.version === 2 &&
        migration.sql === 'ALTER TABLE "btap_event" ADD COLUMN "retry_for" text;'
    )
    if (retryColumn >= 0 && pending.includes(versions[retryColumn]!)) {
      const existing = await query(
        `SELECT name FROM pragma_table_info('btap_event')
         WHERE name = 'retry_for' AND lower(type) = 'text' AND "notnull" = 0`
      )
      if (existing.length) {
        await writeFile(
          join(directory, "features", versions[retryColumn]!),
          "SELECT retry_for FROM btap_event LIMIT 0;"
        )
      }
    }
    await command(["d1", "migrations", "apply", id, "--dir", "features", "--table", ledger], directory)
    const after = (await history(ledger)).map((row) => row.name)
    if (pendingMigrations(versions, after).length || previous.some((name) => !after.includes(name))) {
      throw new Error("D1 did not apply all feature migrations.")
    }
  }
}
