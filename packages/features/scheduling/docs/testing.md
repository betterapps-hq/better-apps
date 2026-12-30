# Testing scheduling

Every test runs on five databases, with the tables that `better-apps generate` writes for each and the Drizzle driver an
app would use.

| Database      | Run it with                                           | Needs                          |
| ------------- | ----------------------------------------------------- | ------------------------------ |
| SQLite        | `pnpm --filter @better-apps/scheduling test`          | Nothing. It takes a minute     |
| Cloudflare D1 | `pnpm --filter @better-apps/scheduling test:d1`       | Nothing. It takes five minutes |
| PostgreSQL    | `pnpm --filter @better-apps/scheduling test:postgres` | Docker                         |
| Neon          | `pnpm exec vp test run --mode neon` in its folder     | Docker                         |
| MySQL         | `pnpm --filter @better-apps/scheduling test:mysql`    | Docker                         |

CI runs all five. The servers are those of
[the Drizzle adapter's tests](../../../adapters/database-drizzle/docs/testing.md), which start by themselves and stay up
for the next run.

- **Some tests are only for SQLite**, such as those that read how the database looks something up. They say so with
  `it.skipIf(!isSqlite)`.
- **Tests that count queries do so on SQLite and D1.** Most say how few a call takes, so a slower one is seen. Some give
  the database a small limit, to see a big change stop in time and go on in the next run.
- **Random tests compare what the feature says with a second calculation**, that's written to be simple instead of fast.
  They run a tenth as many rounds on the other databases. `SEEDS=200 FIRST=1000` runs 200 others.
- **Tests of what people do at the same moment** mix up their reads and writes at random. `ROUNDS=50` repeats them.
- **`hostRaces.test.ts` puts one call right before a read or a write of another**, at one in four of them. `STEP=1`
  tries them all, in two minutes.
- **`queries.test.ts` says how many queries and trips each common call takes** before it answers. It fails when one of
  them changes, so what a change adds is seen.
- **`checkEverything(test)` reads all the tables after a test** and looks for anything that can't be, such as a host in
  two places or a series with too many people. It's a promise, so it needs an `await`.
