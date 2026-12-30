// Stands in for `better-auth/db` and Better Auth's db/type.ts in vendored code, with Better Apps' schema types. Only
// `getAuthTables` behaves differently from upstream: it returns feature tables only.
import type { DatabaseSchema, FieldAttribute, TableIndex } from "better-apps"
import type { BetterAuthOptions } from "./core.js"

export type BetterAuthDBSchema = DatabaseSchema
export type DBFieldAttribute = FieldAttribute

/** An index, which can have a name of its own upstream. Ours are all named after their table. */
export type DBTableIndex = TableIndex & { name?: string | undefined }

export function getAuthTables(options: BetterAuthOptions): BetterAuthDBSchema {
  return options.tables
}
