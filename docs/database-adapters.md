# Database adapter support

Choose the client first, then set the provider for the database it connects to. The
[CLI](../packages/tooling/cli/README.md) generates schemas for Drizzle, Prisma and Kysely. Use
[memory](../packages/adapters/database-memory/README.md) for isolated tests that need no database server.

## Tested combinations

The table covers the shared adapter contract. A dash means the repository has no integration test for that combination.
The [CI workflow](../.github/workflows/ci.yml) runs the adapter tests separately from the feature suites. A passing
adapter suite does not establish that every feature has run against that provider.

| Database or driver                             | [Drizzle](../packages/adapters/database-drizzle/README.md) | [Prisma](../packages/adapters/database-prisma/README.md) | [Kysely](../packages/adapters/database-kysely/README.md) |
| ---------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| PostgreSQL                                     | `pg`                                                       | `pg`                                                     | `pg`                                                     |
| Neon HTTP and WebSockets through a local proxy | `pg`                                                       | —                                                        | —                                                        |
| CockroachDB                                    | —                                                          | `cockroachdb`                                            | `cockroachdb` using the PostgreSQL dialect               |
| MySQL                                          | `mysql`                                                    | `mysql`                                                  | `mysql`                                                  |
| SQL Server Developer                           | —                                                          | `mssql` with datasource `sqlserver`                      | `mssql`                                                  |
| SQLite with better-sqlite3                     | —                                                          | `sqlite`                                                 | `sqlite`                                                 |
| Node SQLite                                    | `sqlite`                                                   | —                                                        | `sqlite` with `nativeSqliteDialect`                      |
| Bun SQLite                                     | —                                                          | —                                                        | `sqlite` with `nativeSqliteDialect`                      |
| Cloudflare D1 through Miniflare                | `sqlite`                                                   | —                                                        | `d1Adapter`                                              |
| MongoDB replica set                            | —                                                          | `mongodb` with Prisma 6, string IDs or ObjectId          | —                                                        |

D1 uses atomic batches and does not support interactive transactions. MongoDB needs a replica set for transactions.
[Prisma on MongoDB](../packages/adapters/database-prisma/README.md#mongodb) uses a single atomic command for increments
guarded by fields on the same document. The [test guide](../packages/tooling/adapter-test/README.md) covers server
setup, the full dataset and local benchmarks.

## JSON filters

Use `in` or `not_in` without a `path` to compare the entire JSON value. Each list item is a separate candidate. For
example, `{ field: "metadata", operator: "in", value: [1, 2] }` matches the JSON numbers `1` and `2`. To match the
string `"1"`, pass `["1"]`. To match the array `[1, 2]`, pass `[[1, 2]]`.

For case-insensitive comparisons of top-level JSON strings, set `mode: "insensitive"` with `eq`, `ne`, `in` or `not_in`.
For example, `{ field: "metadata", operator: "in", value: ["ADA", "1"], mode: "insensitive" }` matches `"Ada"` and
`"1"`. It excludes the number `1` and the longer string `"Adams"`. Each database applies its own lowercase rules.

With the default case-sensitive comparison, Drizzle, Prisma and Kysely compare PostgreSQL `json` and `jsonb` columns as
`jsonb`. On MySQL they compare each candidate for equality and group the results under the other filters. For a nonempty
candidate list, neither operator matches a SQL `NULL`. An empty `in` matches no rows and an empty `not_in` leaves the
other filters in effect.

## Bulk inserts

For `createMany` calls with at least 30 rows, these adapters can bind an entire batch as one JSON parameter. They check
the rows before writing and keep all batches in the same atomic operation.

- Drizzle on PostgreSQL uses `json_populate_recordset` for supported built-in column types. It uses ordinary inserts for
  custom types, generated columns, SQL expressions and rows that need a database default.
- Prisma and Kysely on SQL Server use `OPENJSON` at database compatibility level 130 or higher. Older databases and
  batches with missing fields use ordinary inserts. The adapter matches returned rows to input IDs.

Each JSON parameter holds at most 600,000 UTF-16 code units. PostgreSQL batches contain up to 10,000 rows and SQL Server
batches up to 1,000 rows. A single row over the size limit sends the whole call through ordinary inserts. A failed write
propagates to the caller without a retry.

## Comparison with Better Auth

The comparison covers the first-party packages at
[Better Auth revision 4988254](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages).
Community adapters are outside this matrix. Better Apps covers the six
[Prisma providers](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/prisma-adapter/src/prisma-adapter.ts),
the four
[Kysely database types](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/types.ts)
and the
[SQLite driver variants](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/dialect.ts).
The client APIs and execution strategies differ.

| Capability          | Better Auth                                                                                                                                                                              | Better Apps                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| MongoDB             | [Standalone driver](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/mongo-adapter) and Prisma, including ObjectId handling             | Prisma with strings or ObjectId. No standalone MongoDB driver.                                                          |
| Joins               | Prisma relation selection and [Kysely SQL joins](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/kysely-adapter.ts) | Prisma relation selects, Kysely `leftJoin` for single-parent lookups, correlated SQL projections and MongoDB `$lookup`. |
| Schema verification | [Checks expected tables, columns and indexes](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/schema-check.ts)      | [Live database checks](../packages/tooling/cli/README.md#check-a-live-database) with `better-apps check`.               |
| Conditional writes  | [`incrementOne` and `consumeOne`](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/prisma-adapter/src/prisma-adapter.test.ts)           | [`incrementOne`, `consumeOne` and guarded batches](../packages/core/core/src/database.ts).                              |
