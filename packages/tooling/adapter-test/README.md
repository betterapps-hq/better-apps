# @better-apps/adapter-test

Register the same tests for each driver. Supply a test function and an opener that returns a fresh adapter per test. The
suite uses Node assertions and can run independently of the application.

```ts
import { test } from "node:test"
import { adapterTestSchema, runAdapterTests } from "@better-apps/adapter-test"
import { memoryAdapter } from "@better-apps/database-memory"

runAdapterTests(test, () => memoryAdapter()({ schema: adapterTestSchema }))
```

For a persistent database, provision [the two fixture tables](src/schema.ts) with their foreign key and unique index,
isolate each test and close connections in your runner's teardown hooks. The suite covers projections, conversions,
literal matching, joins, pagination, grouping, guarded writes, rollback and cascades. Add driver-specific tests for
transactions opened by the caller.

The [shared regressions](src/regressions.ts) adapt Better Auth's
[basic and case-insensitive suites](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/test-utils/src/adapter/suites),
[factory](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/core/src/db/adapter/factory.test.ts)
and [adapter tests](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages).
The [multi-relation cases](test/relations.ts) use extra tables in our integration suites. The
[PostgreSQL lock tests](test/guarded-writes.ts) adapt the
[Kysely](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/e2e/adapter/test/kysely-adapter/adapter.kysely.guarded-write.pg.test.ts)
and
[Drizzle](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/e2e/adapter/test/drizzle-adapter/adapter.drizzle.pg.increment-one-contention.test.ts)
contention tests. They use separate connections to check a guard that changes while a write waits.

## Database tests

The [Better Auth test harness](test/better-auth.ts) runs the published standard, case-insensitive and UUID suites as
part of the normal test run for memory, Drizzle, Kysely and Prisma. SQL adapters run on SQLite by default and on
PostgreSQL and MySQL with `BETTER_APPS_TEST_SERVERS=1`. The extended suites cover SQL Server and CockroachDB for both
Prisma and Kysely, plus Prisma MongoDB with string IDs. Kysely also runs on Node SQLite and D1. The custom ID generator
test runs in every standard suite.

Both Better Auth dependencies are development-only. The harness stays in this repository so community adapters can use
`runAdapterTests` with their own runner. The UUID suite repeats many standard cases under UUID generation. The published
suites include setup checks and headings in their test counts.

`pnpm verify` collects adapter tests for the available local targets and their capabilities. The server suites and
benchmarks join the run only when enabled. Vitest still reports explicit skips in the selected tests.

The CI database matrix runs Drizzle, Prisma and Kysely separately. The Prisma and Kysely suites use generated schemas.
The default tests include SQLite and Kysely on D1 in Miniflare. Run `bun test/bun.mjs` inside the built Kysely package
for Bun SQLite. The CI job runs this separately.

Set `BETTER_APPS_TEST_SERVERS=1` to test PostgreSQL and MySQL using the
[Drizzle test servers](../../adapters/database-drizzle/docs/testing.md). For SQL Server Developer, CockroachDB and
MongoDB, review the SQL Server Developer license before starting [the additional test servers](test/compose.yaml). The
file sets `ACCEPT_EULA=Y`. Set `MSSQL_SA_PASSWORD` to a strong temporary password and `BETTER_APPS_TEST_EXTENDED=1` in
the same shell. From the repository root run

```sh
docker compose -f packages/tooling/adapter-test/test/compose.yaml up -d --wait
pnpm build:packages
pnpm --filter @better-apps/database-prisma --filter @better-apps/database-kysely exec vp test run
docker compose -f packages/tooling/adapter-test/test/compose.yaml down -v
```

## Seeded test data

The workspace [dataset factory](test/dataset.ts) builds rows for `adapterTestSchema`. Faker and fast-check are
development dependencies. The factory stays in the test directory and is outside the published package.

```ts
import { createDataset } from "./test/dataset.js"

const { comments, reactions } = createDataset({
  seed: 42,
  subjects: 100,
  authors: 300,
  comments: 2000,
  reactions: 8000,
  distribution: "skewed"
})
```

The counts for subjects and authors size the available pools. Each comment picks a subject and author. Each reaction
picks a comment and gets a unique position within it. Use `"uniform"` for equal selection probabilities or `"skewed"` to
concentrate activity on a few subjects, authors and comments. The skew is synthetic. Dates use a fixed range and each
call has its own random generator. Reuse the options and pinned Faker version to reproduce a run.

## Feature datasets

Use the [feature runner](test/feature-seeds.ts) on a clean test database with the generated `featureSchema` tables.

```ts
import { createFeatureDataset, seedFeatures } from "../test/feature-seeds.js"

const tenants = await createFeatureDataset()
await seedFeatures(db, tenants)
```

The defaults use seed 42 for 10 organizations with 100 users and 500 threads each. Each feature has its own Faker stream
per organization. Comments share their threads with anchors, mentions, reactions, attachments and approval workflows.
Short links point to threads on the organization's domains. Scheduling adds calendars and bookings. Presence stays in
memory. Webhook records send no requests, and attachments contain metadata only.

The runner writes one batch per organization in dependency order. It skips actions and events. Keep each factory in its
feature's `test/seed.ts` and compose the results in the runner. The factories stay out of published packages.

To insert the full dataset into SQLite and check row counts and a joined page, set `BETTER_APPS_BENCH=1` and run
`pnpm --filter @better-apps/adapter-test exec vp test run -t "loads the full feature dataset"`.

## Benchmarks

The [full workload](test/feature-performance.ts) loads 255,048 rows across 36 models and checks every model's count. It
measures load time, point reads, 50-row cursor pages, joins and counter increments. The `FEATURE_PERF` output reports
milliseconds, with median and p95 times for 40 samples after five warmups.

Run `pnpm build:packages` and set `BETTER_APPS_PERF=1`. To measure the memory adapter, run
`pnpm --filter @better-apps/database-memory exec vp test run -t "full feature workload"`. For other adapters, use the
same test filter with the server setup above. Run `bun test/bun.mjs` in the Kysely package for Bun SQLite.

To compare Prisma's MySQL driver with a 32-entry prepared statement cache, set `BETTER_APPS_TEST_PREPARED=1`. This
setting only affects the test client.

Use the [local test databases](../../adapters/database-drizzle/docs/testing.md) for server-backed runs. The Drizzle
fixtures replace the contents of the test tables. In one adapter package at a time, set `BETTER_APPS_BENCH=1` and
`BETTER_APPS_TEST_SERVERS=1`, then run `pnpm exec vp test run --mode servers -t "measures the shared workload"`.

The [workload](test/performance.ts) generates the skewed dataset above before timing starts and inserts it in batches
of 500. After five warmups, it checks 40 point reads, cursor pages, joined pages and guarded increments each. The
`BENCH` output includes the dataset options and reports total insert time and the median and 95th percentile for each
operation, in milliseconds. Repeat runs on the same host for comparisons. The local D1 and Neon configurations use
emulators or proxies.
