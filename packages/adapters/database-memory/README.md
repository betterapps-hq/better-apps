# @better-apps/database-memory

Each call to the factory opens an isolated, process-local store. See
[the standalone example](../../core/core/README.md).

```ts
import { memoryAdapter } from "@better-apps/database-memory"

const database = memoryAdapter({ limits: { queriesPerRequest: 1000 } })
```

Pass `database` to `createBetterApps` or call `database({ schema })` with your own schema. Use `generateId` to supply
deterministic IDs in tests. The default uses random UUIDs. The driver checks keys and references, applies cascades,
copies values and commits a batch only after validating its writes. It accepts adapter operations in `batchWith` and
rejects external transactions and application queries.

`consumeOne` deletes a matching row and applies its cascades before returning it. Related reads use the shared factory's
batched lookup. The first unfiltered page ordered by ID builds a sorted list. Lookups by a list of related IDs build a
separate index for each foreign key in use. These indexes take extra memory and the first read after a committed change
rebuilds the affected index. Other filters can still scan the collection.

Test SQL constraints, collation, concurrency and performance on the database you use in production.

## Adapter tests

The [Better Auth tests](src/better-auth.test.ts) run the published standard, case-insensitive and UUID suites against
the memory adapter. The [shared test harness](../../tooling/adapter-test/test/better-auth.ts) supplies the auth schema,
maps table names and delegates single-row cleanup to `consumeOne`. The shared Better Apps tests cover additional
operations such as batches and cursor pagination.
