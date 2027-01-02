// Which database the tests run on. It's SQLite in memory, unless `vp test run --mode <database>` names another one.

/** The queries that D1 allows a request on its free plan. A batch counts as one. */
export const mostD1Queries = 1000

/** The databases that tests can run on. */
export const databaseKinds = ["sqlite", "d1", "postgres", "neon", "mysql"] as const

/**
 * A database that tests can run on. `sqlite` is in memory, and `d1` is Cloudflare's own runtime on this computer. `neon`
 * is PostgreSQL through Neon's driver for HTTP, where a transaction can't stay open between queries.
 */
export type DatabaseKind = (typeof databaseKinds)[number]

/** A database that isn't SQLite in memory, so its tables take a moment to be there. */
export type ServerKind = Exclude<DatabaseKind, "sqlite">

/** Tells the tests what `databaseTests` was asked for. */
export const kindVariable = "BETTER_APPS_TEST_DATABASE"

/** A browser has no `process`, and stories run there. */
const environment = typeof process === "undefined" ? {} : process.env

/** The database that the tests run on. */
export const databaseKind: DatabaseKind = databaseKinds.find((kind) => kind === environment[kindVariable]) ?? "sqlite"

/** For tests of how SQLite finds rows, or that write to it directly: `it.skipIf(!isSqlite)`. */
export const isSqlite = databaseKind === "sqlite"

/** Drizzle's names for them. */
export const providers = {
  sqlite: "sqlite",
  d1: "sqlite",
  postgres: "pg",
  neon: "pg",
  mysql: "mysql"
} as const satisfies Record<DatabaseKind, "sqlite" | "pg" | "mysql">
