# @better-apps/testing

A test database and a test identity for testing [Better Apps](../../core/better-apps/README.md) features. The same tests
run on SQLite, Cloudflare D1, PostgreSQL and MySQL, through
[`@better-apps/database-drizzle`](../../adapters/database-drizzle/README.md) and with the same tables as
`better-apps generate` writes, so they run the queries an app does.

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

`createTestApp` takes the same options as `createBetterApps`, with `users` in place of `database` and `identity`. Use
`testDatabase()` and `testIdentity(users)` on their own to pass them to `createBetterApps` yourself.

## Choosing the database

Spread `databaseTests(mode)` into the package's Vitest config:

```ts
import { databaseTests } from "@better-apps/testing/config"
import { defineConfig } from "vite-plus"

export default defineConfig(({ mode }) => ({
  test: {
    ...databaseTests(mode),
    include: ["src/**/*.test.ts"]
  }
}))
```

Then name a database as the mode. Run these in the package's folder:

| Database      | Command                                 | Needs   |
| ------------- | --------------------------------------- | ------- |
| SQLite        | `pnpm exec vp test run`                 | Nothing |
| Cloudflare D1 | `pnpm exec vp test run --mode d1`       | Nothing |
| PostgreSQL    | `pnpm exec vp test run --mode postgres` | Docker  |
| MySQL         | `pnpm exec vp test run --mode mysql`    | Docker  |

SQLite runs in memory and is the fastest. The PostgreSQL and MySQL servers are those of
[the Drizzle adapter's tests](../../adapters/database-drizzle/docs/testing.md). They start by themselves and stay up for
the next run. CI runs every feature that has tables on all four.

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
- **Column names have underscores** on PostgreSQL and MySQL, such as `created_at`.

## Counting queries

`limitQueries(database)` returns a function that runs a request, and says how many queries it took. It refuses more than
the 50 that Cloudflare D1 allows a request on its free plan. On PostgreSQL and MySQL it counts nothing, and
`countsQueries` is `false`.

## The identity

`testIdentity(users)` acts as the user a request's `x-better-apps-test-user` header names, and as nobody without one.
`identity.headers(userId)` sets it, and `identity.actor(userId)` returns the actor for `app.api` calls. Each user
belongs to at most one organization, and `getActorsFor`, `getUsers`, `searchUsers` and `listMembers` follow it. A user's
`emailVerified` and `anonymous` reach their profile and their actor. It trusts the header, so never use it outside
tests.

Where a test's code is bundled, such as for a Worker, import it from `@better-apps/testing/identity`, which has no
database with it.

Needs Node 26 or later, for `node:sqlite`.
