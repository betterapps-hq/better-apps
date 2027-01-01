import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Command } from "./cli.js"

/** D1 records filenames. Include content hashes so edits and reordered migrations fail closed. */
export async function stageMigrations(source: string | undefined, directory: string) {
  if (!source) {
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
  if (!names.length) {
    throw new Error("Add the initial D1 migration before deploying.")
  }
  return names
}

export async function applyMigrations(command: Command, id: string, directory: string, names: string[]) {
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
  const table = "better_apps_migrations"
  const exists = await query(`SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`)
  const applied = exists.length ? await query(`SELECT name FROM ${table} ORDER BY id`) : []
  if (applied.some((row, i) => row.name !== names[i])) {
    throw new Error("Restore the original D1 migration files and put changes in a new migration.")
  }
  if (applied.length < names.length) {
    await command(["d1", "migrations", "apply", id, "--dir", "migrations", "--table", table], directory)
    const after = await query(`SELECT name FROM ${table} ORDER BY id`)
    if (after.length !== names.length || after.some((row, i) => row.name !== names[i])) {
      throw new Error("D1 did not apply all of the reviewed migrations.")
    }
  }
}
