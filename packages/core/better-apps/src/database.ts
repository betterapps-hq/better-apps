import type { DatabaseAdapter } from "@better-apps/core"
import type { BetterAppsOptions } from "./options.js"
import { getFeatureTables } from "./tables.js"

/** Creates the runtime adapter features use to read and write their tables, whatever the ORM. */
export function createDatabaseAdapter({ database, features }: BetterAppsOptions): DatabaseAdapter {
  return database({ schema: getFeatureTables(features) })
}
