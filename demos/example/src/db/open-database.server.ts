import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * Opens the app's SQLite database, and makes the folder it's kept in. Paths are relative to the app folder, where the
 * package scripts run.
 */
export function openDatabase(): DatabaseSync {
  const file = process.env.DATABASE_FILE ?? ".data/example.db"
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true })
  }
  return new DatabaseSync(file)
}
