// Stands in for `better-auth/types` and `@better-auth/core` in vendored code: the options the generators read.
import type { DatabaseSchema } from "better-apps"

export interface BetterAuthOptions {
  /** The tables to generate, which src/replacements/db.ts gives the generators in place of Better Auth's own. */
  tables: DatabaseSchema
  /** Better Auth's id option. Better Apps never sets it, so generated ids are text columns. */
  advanced?:
    | { database?: { generateId?: "serial" | "uuid" | false | (() => string) | undefined } | undefined }
    | undefined
}
