# @better-apps/database-drizzle

The [Drizzle](https://orm.drizzle.team) database adapter for [Better Apps](../../core/better-apps/README.md). Features
read and write their tables through it on PostgreSQL, MySQL, SQLite and Cloudflare D1.

## Usage

Generate the feature tables with `better-apps generate` from [`@better-apps/cli`](../../tooling/cli/README.md), then
pass them to the adapter.

```ts
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { createDatabaseAdapter } from "better-apps"
import { drizzle } from "drizzle-orm/d1"
import * as schema from "./better-apps-schema"

const db = drizzle(env.DB)
const adapter = createDatabaseAdapter({
  database: drizzleAdapter(db, { schema, provider: "sqlite" }),
  features: [comments]
})
```

Use `pg`, `mysql` or `sqlite` as the provider. D1 and libSQL use `sqlite`. If you omit `schema`, the adapter looks for
tables in the schema passed to `drizzle()`.

Cloudflare D1 limits how many queries a request can make: 1,000 on the free plan and 10,000 on a paid one, where a batch
is one query. The adapter recognizes D1 and tells the core that it's 1,000, so long jobs stop in time and go on in the
next run. On a paid plan, say so, and each run gets more done:

```ts
drizzleAdapter(db, { schema, provider: "sqlite", limits: { queriesPerRequest: 10_000 } })
```

Other databases have no such limit.

## Behavior

- `findMany` sorts on one or more fields. `after` takes the previous page's last row and returns the rows that follow
  it. End the sort with a unique field, such as `id`, so rows with equal values aren't skipped.
- A `where` can also compare a value inside a `json` field, and another row that a reference joins to this one:

  ```ts
  await db.findMany({
    model: "tasks.task",
    where: [
      { field: "settings", path: "level", operator: "in", value: ["beginner", "open"] },
      // Tasks whose project is active.
      { field: "projectId", matches: [{ field: "status", value: "active" }] },
      // Tasks with a comment by Ada.
      { from: "tasks.comment", field: "taskId", matches: [{ field: "authorId", value: "ada" }] }
    ]
  })
  ```

  `path` is a key at the top of the JSON, and its text, numbers and booleans are compared with `eq` or `in`. They keep
  their types, so `1` isn't `"1"` or `true`. However many other rows match, each row is returned once.

  Rows that point here, with `from`, are found first when an index of the feature's schema has them by one of the
  conditions. So is the row that this one points to when it's asked for by what it belongs to, such as the tasks of a
  project. Otherwise each row that the other conditions find is checked. Say so when you know better. With
  `isMany: true` each row is checked, for when very many match, such as every task a busy person ever had. With
  `isMany: false` they're found first, for when there are only a few. MySQL gets hints to keep to this, which name the
  indexes of your Drizzle tables, so keep those in the tables that you pass.

- `anyOf` is a condition with several lists, of which at least one has to match, such as
  `{ anyOf: [[isOpen], [isClosed, isMine]] }`. It works in every `where`, also in a write or on another row. Use
  `matchAny` instead when the rows are found by it, since one query with `OR` often can't use the indexes.
- `matchAny` finds rows that match `where` and any of several lists, such as what someone made or was asked to do. Each
  list is a query of its own in a `UNION`, so it can use its own index. A sort and a `limit` let each stop early. On
  SQLite, a query that's longer than D1 takes, which is 100 KB, is split into several. One with more values than D1's
  100 has the shortest of them written into it. Lists of conditions can be of any length, though D1 only takes 100
  levels of them.
- `distinct` keeps the first row for each value of a field, in the order of `sortBy`, such as the newest comment of each
  thread. It leaves out a row when one before it has the same value and matches too, so give that field an index. On
  MySQL, a hint keeps it from starting with the conditions on other rows, which can match far more.
- `countGroups` counts rows for each combination of the `groupBy` fields in one query, with the smallest value of each
  field in `min`, such as when each group began.
- `join` on `findOne` and `findMany` loads related rows in the parent query. Each relation gets its own limit per
  parent.
- `consumeOne` deletes and returns one matching row. It uses `RETURNING` on PostgreSQL and SQLite. On MySQL it locks the
  row and checks the filter again on deletion in the same transaction.
- `batch` runs its writes atomically. D1, libSQL, Neon's HTTP driver and `sqlite-proxy` with a batch callback send them
  in one `batch()` call. Other drivers run them in a transaction. sqlite-proxy without a batch callback still has a
  `batch()` that fails, so pass `batch: false` to use transactions there. SQLite drivers that answer at once, such as
  better-sqlite3's, Bun's and the one for Durable Objects, run them in one of their own transactions.
- `batchWith` runs the app's own Drizzle inserts, updates and deletes and then other writes, the same way. When the
  first of them all changes no row, nothing is saved. A `batch()` can't stop halfway, so there a check after the first
  write makes it fail. `withTransaction` takes the `tx` of your own `db.transaction`. On a driver that answers at once,
  a transaction ends before an event could be saved in it, so it refuses. Use `batch` there.
- When PostgreSQL or MySQL ends a write because it and another waited for each other, nothing of it was saved, so it
  runs again after a short wait, up to ten times. A write in a transaction of your own doesn't, since your whole
  transaction is over then. Run that again yourself.
- On SQLite, an `in` or `not_in` with more than 4 values is one bound parameter, as JSON, so a long list fits D1's limit
  of 100, also when `matchAny` repeats it.
- `createMany` inserts rows with as few statements as it can, atomically like `batch`. On SQLite, rows that don't fit in
  D1's 100 bound parameters go in as one JSON value, split when it's larger than D1 takes. Other databases take up to
  1,000 rows per statement. A `createMany` inside a `batch` works the same way, and returns how many rows it made.
- On SQLite, the `updateMany`s in a `batch` that follow each other become one statement when each finds its rows by
  `id`, given first, and they set the same fields. Any other conditions have to be the same in each, and not about other
  rows. Each still returns how many rows it changed. One that sets a field of a unique key runs on its own, since the
  next one can need the value it frees.
- `update` and `incrementOne` change the first matching row only. `incrementOne` checks its `where` again as it writes,
  so a guard such as `score < 10` holds when several requests write at once.
- `contains`, `starts_with` and `ends_with` match the value literally. `%`, `_` and `\` aren't wildcards. SQLite does
  without `LIKE`, whose patterns are at most 50 bytes on D1, so there capitals count unless `mode` is `insensitive`. On
  MySQL, the column's collation decides.
- Created rows get `crypto.randomUUID()` ids unless `generateId` says otherwise. MySQL needs generated ids, because it
  can't return a created row any other way. With `generateId: false`, give the generated `id` column a default, such as
  Drizzle's `$defaultFn()` or a database default: `better-apps generate` writes a text primary key without one.
- JSON and list fields are stored as JSON. Columns that hold JSON, such as `jsonb`, Postgres arrays and SQLite text in
  JSON mode, get the value, and plain text columns get its JSON text, so SQL JSON functions can read either. MySQL's
  `json` column relies on the driver to parse it, as mysql2 does. On PostgreSQL, Drizzle's `json` and `jsonb` columns
  read a JSON string that looks like another value, such as `"123"`, as that value.
- When a query fails, the error says which query and why, without the values it had. So logging it never logs what
  people saved, such as their email addresses.
- An optional field set on update, with no default, is empty when the row is created. Drizzle's `$onUpdate()` would
  otherwise fill it on insert too.

The adapter is forked from Better Auth's. See the [package docs](docs/README.md).
