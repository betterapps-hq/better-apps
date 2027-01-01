# @better-apps/database-prisma

Connect an existing Prisma Client to the [shared adapter factory](../../core/core/README.md).

```ts
import { prismaAdapter } from "@better-apps/database-prisma"

const database = prismaAdapter(client, { provider: "sqlite" })
```

Pass `database` to `createBetterApps` or call `database({ schema })` with your own schema. Choose `"pg"` (default),
`"cockroachdb"`, `"mysql"`, `"sqlite"` or `"mssql"` for SQL Server. Only PostgreSQL accepts `schemaName`. SQL statements
bind values separately and use snake_case table and column names. PostgreSQL and CockroachDB store lists as arrays. The
other SQL databases store them as JSON text. For SQL Server use a case-sensitive database collation such as
`Latin1_General_100_BIN2`.

Use `generateId: (table) => ...` to generate string IDs for rows without an ID. The callback receives the mapped table
name. An explicit ID takes precedence. SQL adapters generate a random UUID by default.

The SQL tests use Prisma 7.10.1 with `@prisma/adapter-better-sqlite3`, `@prisma/adapter-mariadb`,
`@prisma/adapter-mssql` and `@prisma/adapter-pg`. Set the Prisma datasource provider to `sqlserver` for SQL Server or
`cockroachdb` for CockroachDB. Use the PostgreSQL driver adapter for CockroachDB. Use the default ISO timestamps on
SQLite. MySQL needs Prisma's nested transactions for savepoints inside `withTransaction`. Keep matched-row counts
enabled and use `timezone: "Z"` on the MySQL pool.

The [Better Apps CLI](../../tooling/cli/README.md) writes `prisma/better-apps.prisma` alongside your own schema.
Configure Prisma to load the whole folder. Include any explicit `schemaName` in the datasource's `schemas` list. For
required PostgreSQL or CockroachDB list columns, run the SQL printed by the CLI after the migration that creates them
commits. CockroachDB needs a separate statement for the column metadata to reflect the constraint.

Use `db.withTransaction(tx)` inside a Prisma transaction. For application writes in `batchWith`, use the exported
`transactionWrite` helper to wrap an async callback. The callback receives the ORM transaction and must return its
affected row count. A first write that affects zero rows cancels the entire batch.

See [adapter tests](../../tooling/adapter-test/README.md) for local and CI coverage.

## Joined reads

Simple reads with declared relations use Prisma's nested selections. Cursor and distinct queries, complex filters and
reads that must distinguish a nullable PostgreSQL or CockroachDB list from an empty list use SQL. CockroachDB
materializes the parent page before grouping children. Prisma controls how many database statements its relation loader
sends.

## MongoDB

Use `prismaAdapter(client, { provider: "mongodb" })` with Prisma Client 6.19.2 and a MongoDB replica set. Use
`prisma db push` to apply the generated schema. Queries use MongoDB aggregation pipelines with `$lookup` for joins.

For a guard on one document, `incrementOne` uses MongoDB's `findAndModify` to check the guard, apply the changes and
return the updated document in one command. Missing and null counters start at zero. A guard that no longer matches
returns `null`.

Guards that read related documents need `$lookup`, so the adapter checks them and writes inside a transaction. Inside a
caller's transaction, increments use that transaction and roll back with it. The adapter retries conflicts only in
transactions it starts for its own writes. It never replays an application callback. Run batches outside an existing
transaction because MongoDB has no savepoints.

With an existing client the adapter detects `@db.ObjectId` on model IDs. For a new schema, set `objectId: true` to
generate ObjectIds for every model, or pass a list such as `objectId: ["comments.thread"]`. The generator marks the IDs
and references to them with `@db.ObjectId`. Unmarked models use string IDs. Both map to `_id`. Keep IDs immutable and
pass ObjectIds as 24 hexadecimal characters. A custom `generateId` must return that format for ObjectId models. The
adapter stores UUIDs as strings and cannot read native BSON UUID keys.

Case-insensitive range comparisons use
[MongoDB's `$strcasecmp`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/strcasecmp/). MongoDB
defines this ordering for ASCII strings only.

For nullable unique keys, apply the partial indexes printed by the CLI. If Prisma cannot decode the `$type` predicates
from `listIndexes`, schema verification reads the same definitions with
[`$indexStats`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/indexStats/). The account running
verification needs permission for that operation.
