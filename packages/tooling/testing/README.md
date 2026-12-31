# @better-apps/testing

Test [Better Apps](../../core/better-apps/README.md) features on SQLite, Cloudflare D1, PostgreSQL, Neon and MySQL
through [`@better-apps/database-drizzle`](../../adapters/database-drizzle/README.md) and with the same tables as
`better-apps generate` writes, so they run the queries an app does.

| Import                           | What it provides                                                    |
| -------------------------------- | ------------------------------------------------------------------- |
| `@better-apps/testing`           | `createTestApp` builds an app with a fresh database and test users. |
| `@better-apps/testing/database`  | `testDatabase`, database selection and query limits                 |
| `@better-apps/testing/identity`  | `testIdentity`, test users and request headers                      |
| `@better-apps/testing/telemetry` | `recordTelemetry` captures spans from a test app.                   |
| `@better-apps/testing/vitest`    | `libraryTests` and `databaseTests` configure Vitest.                |

## Usage

```ts
import { createTestApp } from "@better-apps/testing"

const { app, identity, database } = createTestApp({
  features: [notes],
  users: [{ id: "alex", name: "Alex Rivera", orgId: "acme", roles: ["admin"] }]
})

await app.api.notes.add({ text: "Hi" }, { actor: identity.actor("alex") })

const response = await app.handler(
  new Request("https://app.test/api/apps/notes", {
    method: "POST",
    headers: { "content-type": "application/json", ...identity.headers("alex") },
    body: JSON.stringify({ text: "Hi" })
  })
)

expect(await app.db.count({ model: "note" })).toBe(2)
```

For what a feature adds to the app's [telemetry](../../core/better-apps/docs/telemetry.md), pass `recordTelemetry()`'s
`telemetry` to the app and look at its `spans`.

`createTestApp` takes the same options as `createBetterApps`, with `users` in place of `database` and `identity`. Use
`testDatabase()` and `testIdentity(users)` on their own to pass them to `createBetterApps` yourself.

## Vitest configuration

Use `libraryTests()` in a package's `vitest.config.ts` for Node tests. Set `tsx` to include TSX files in test discovery
and coverage. Packages that need a DOM can also set the environment.

```ts
import { libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(libraryTests({ tsx: true, environment: "happy-dom" }))
```

`coverageExclude` adds paths to the test file exclusions. `coverageInclude` replaces the default source patterns.

## Choosing the database

Pass the mode to `databaseTests` for tests that use `createTestApp` or `testDatabase`.

```ts
import { databaseTests, libraryTests } from "@better-apps/testing/vitest"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) => libraryTests({ ...databaseTests(mode) }))
```

Then name a database as the mode. Run these in the package's folder:

| Database      | Command                                 | Needs   |
| ------------- | --------------------------------------- | ------- |
| SQLite        | `pnpm exec vp test run`                 | Nothing |
| Cloudflare D1 | `pnpm exec vp test run --mode d1`       | Nothing |
| PostgreSQL    | `pnpm exec vp test run --mode postgres` | Docker  |
| Neon          | `pnpm exec vp test run --mode neon`     | Docker  |
| MySQL         | `pnpm exec vp test run --mode mysql`    | Docker  |

SQLite runs in memory and is the fastest. The PostgreSQL, Neon and MySQL servers are those of
[the Drizzle adapter's tests](../../adapters/database-drizzle/docs/testing.md). They start by themselves and stay up for
the next run. CI runs every feature that has tables on all five.

Neon is that PostgreSQL through Neon's own driver for HTTP, as an app on a serverless platform uses it, so it needs no
account. There a transaction can't stay open between queries, so what's saved together goes in one batch. The tests
answer the driver themselves, since the proxy that Neon has for local use takes far longer. The adapter's tests do go
through that proxy, also over WebSockets, where Neon works as PostgreSQL does.

## The database

`testDatabase()` gives each app a fresh database, with every feature's tables and indexes, foreign keys enforced and
batches that commit or roll back together. Once the app is there, count, read and change its rows with `app.db`. What an
app can't do by itself is on the database:

- **`onWrite(listener)`** calls a function before each write, once for every part of a batch. When it throws, nothing of
  that write is saved, as when the server stops. It can also save something itself, as someone else who gets there
  first. It returns a function that ends it.
- **`onStatement(listener)`** calls a function with the SQL of each statement before it runs, and returns a function
  that ends it.
- **`readAtOnce(models)`** reads everything in some tables as it was at one moment. The local D1 can't, so there it
  reads them one by one.
- **`sqlite` and `db`** are the `node:sqlite` database and the Drizzle one over it, for the app's own tables and the
  writes it passes to [`app.emit`](../../core/better-apps/docs/app-events.md). Create those tables with `sqlite.exec`
  first. They only exist on SQLite, so skip a test that needs one elsewhere with `it.skipIf(!isSqlite)`.

`databaseKind` says which database the tests run on. A test that passes on SQLite can still fail on another one. These
are the usual reasons:

- **Rows come back in any order** unless the query sorts them.
- **Several calls at once really overlap**, so which one wins can differ each time.
- **Column names have underscores** on PostgreSQL, Neon and MySQL, such as `created_at`.

## Counting queries

`limitQueries(database)` returns a function that runs a request, and says how many queries it took. A batch is one. It
refuses more than the 1,000 that Cloudflare D1 allows a request on its free plan, or than you give it as the second
argument. It counts on SQLite and D1. On the others it counts nothing, and `countsQueries` is `false`.

On SQLite and D1, an app goes by that limit too, so delivery and scheduled work stop halfway and leave the rest for the
next run. Pass `createTestApp` or `testDatabase` other `limits` for a test of what happens then, such as
`{ queriesPerRequest: 20 }`.

## The identity

`testIdentity(users)` acts as the user a request's `x-better-apps-test-user` header names, and as nobody without one.
`identity.headers(userId)` sets it, and `identity.actor(userId)` returns the actor for `app.api` calls. Each user
belongs to at most one organization, and `getActorsFor`, `getUsers`, `searchUsers` and `listMembers` follow it. A user's
`emailVerified` and `anonymous` reach their profile and their actor. It trusts the header, so never use it outside
tests.

Where a test's code is bundled, such as for a Worker, import it from `@better-apps/testing/identity`, which has no
database with it.

Needs Node 26 or later, for `node:sqlite`.
