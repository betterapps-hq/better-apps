# @better-apps/database-kysely

Connect an existing Kysely instance to the [shared adapter factory](../../core/core/README.md).

```ts
import { kyselyAdapter } from "@better-apps/database-kysely"

const database = kyselyAdapter(client, { provider: "sqlite" })
```

Pass `database` to `createBetterApps` or call `database({ schema })` with your own schema. Choose `"pg"` (default),
`"cockroachdb"`, `"mysql"`, `"sqlite"` or `"mssql"` for SQL Server. Only PostgreSQL accepts `schemaName`. SQL statements
bind values separately and use snake_case table and column names. PostgreSQL and CockroachDB store lists as arrays. The
other SQL databases store them as JSON text. For SQL Server use a case-sensitive database collation such as
`Latin1_General_100_BIN2`.

Use `generateId: (table) => ...` to generate string IDs for rows without an ID. The callback receives the mapped table
name. An explicit ID takes precedence. SQL adapters generate a random UUID by default.

Use `PostgresDialect` for CockroachDB and `MssqlDialect` with `tedious` and `tarn` for SQL Server. For MySQL, keep
`FOUND_ROWS` enabled so an update that sets the same value still counts as a match. Use `timezone: "Z"` on the MySQL
pool to read dates in UTC. For PostgreSQL and CockroachDB, the CLI generates `timestamptz(3)` columns so direct reads
and joins preserve the same instant regardless of the client's time zone.

The [Better Apps CLI](../../tooling/cli/README.md) writes `better-apps-schema.sql` for your initial migration. Review
the SQL before applying it. The CLI generates the full schema each time.

For a lookup by ID with one to-one relation the adapter uses Kysely's `leftJoin`. For other joined reads the database
limits each parent's related rows separately. CockroachDB materializes the parent page before grouping children. Each
path fetches the page and related rows in one statement.

Use `db.withTransaction(tx)` inside a Kysely transaction. For application writes in `batchWith`, use the exported
`transactionWrite` helper to wrap an async callback. The callback receives the ORM transaction and must return its
affected row count. A first write that affects zero rows cancels the entire batch.

See [adapter tests](../../tooling/adapter-test/README.md) for local and CI coverage.

## Built-in SQLite drivers

Use `nativeSqliteDialect` with either a `DatabaseSync` from `node:sqlite` or a `Database` from `bun:sqlite`. Enable
foreign keys on the connection. Kysely closes it when you call `destroy()`.

```ts
import { DatabaseSync } from "node:sqlite"
import { kyselyAdapter, nativeSqliteDialect } from "@better-apps/database-kysely"
import { Kysely } from "kysely"

const dialect = nativeSqliteDialect(new DatabaseSync("app.sqlite"))
const database = kyselyAdapter(new Kysely({ dialect }), { provider: "sqlite" })
```

## Cloudflare D1

Use `d1Adapter(env.DB)` for the Better Apps database. Its optional second argument accepts `{ generateId }`. Use
`d1Dialect(env.DB)` for your own Kysely queries. Pass compiled Kysely writes to `batchWith`. D1 sends all statements in
one atomic batch and rolls them back if the first write matches nothing. D1 has no interactive transactions or streaming
results.
