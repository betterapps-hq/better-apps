# @better-apps/core

Define a schema, then pass it to an adapter. This package has no runtime dependencies. Applications can use it
independently of the Better Apps runtime.

```ts
import type { DatabaseSchema } from "@better-apps/core"
import { memoryAdapter } from "@better-apps/database-memory"

const schema = {
  project: { modelName: "project", fields: { title: { type: "string" } } },
  task: {
    modelName: "task",
    fields: {
      projectId: { type: "string", references: { model: "project", field: "id" } },
      title: { type: "string" }
    }
  }
} satisfies DatabaseSchema

const db = memoryAdapter()({ schema })
await db.create({ model: "project", data: { id: "p1", title: "Launch" } })
await db.create({ model: "task", data: { projectId: "p1", title: "Publish" } })

const projects = await db.findMany({
  model: "project",
  select: ["title"],
  join: { task: { limit: 10 } }
})
```

## Related rows

Both `findOne` and `findMany` accept `join`. Each key is a model name, including any namespace in the schema. Use `true`
for the default or `{ limit: n }` for up to n children per parent. A collection defaults to 100 rows. Use `false` to
disable an entry. A reference to a parent or a reverse unique reference returns one object or `null`. A reverse
reference to many children returns an array, empty when nothing matches.

Join limits apply per parent, independently of parent pagination. Child order is unspecified. Use explicit queries for
ambiguous relationships. Drivers can return a `joinedRows` array of row groups in join order. When they omit it, the
factory fetches related rows for up to 500 parent keys at a time. The factory removes keys needed only for matching.

## Consume a row

Use `await db.consumeOne({ model: "task", where: [{ field: "id", value: "t1" }] })` to atomically delete and return a
matching row. A nonempty filter is required. If no row matches, the result is `null`. Concurrent callers cannot consume
the same row twice. Use a unique filter when it matters which row wins.

## Verify a schema

Adapters with a live database expose `await db.verifySchema()`. It returns a list of mismatches, empty on success. See
[what the CLI checks](../../tooling/cli/README.md#check-a-live-database).

## Write an adapter

Import `createAdapterFactory` and `AdapterDriver` from `@better-apps/core/db/adapter`. A driver receives table and
column names, storage values, normalized conditions and sort keys. The factory handles defaults, IDs, field transforms,
storage conversions, joins and the mapping back to logical names.

```ts
import { createAdapterFactory, type AdapterDriver } from "@better-apps/core/db/adapter"

export function myAdapter(driver: AdapterDriver) {
  return createAdapterFactory(
    {
      id: "my-adapter",
      options: {},
      getLimits: () => ({}),
      supportsJSON: true,
      supportsArrays: true,
      generateId: () => crypto.randomUUID()
    },
    driver
  )
}
```

Validate the driver with [the shared contract tests](../../tooling/adapter-test/README.md).
[Memory](../../adapters/database-memory/README.md) and [Drizzle](../../adapters/database-drizzle/README.md) implement
the driver directly. The [Kysely](../../adapters/database-kysely/README.md) and
[Prisma](../../adapters/database-prisma/README.md) integrations use the parameterized SQL queries for SQLite, MySQL and
PostgreSQL in `@better-apps/core/db/sql`. The [Better Apps CLI](../../tooling/cli/README.md) generates schemas for
Drizzle, Kysely and Prisma.

The schema definitions and adapter factory derive from [Better Auth](https://github.com/better-auth/better-auth). See
[upstream sources](../../adapters/database-drizzle/docs/fork.md) and [LICENSE](LICENSE).
