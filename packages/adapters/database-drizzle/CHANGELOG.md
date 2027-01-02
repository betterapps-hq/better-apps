# Change Log - @better-apps/database-drizzle

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.29.1

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump @better-apps/core to v0.29.1
- Bump better-apps to v0.29.1
- Bump @better-apps/adapter-test to v0.29.1

## 0.29.0

Sat, 02 Jan 2027 08:34:38 GMT

### Minor changes

- Bump @better-apps/core to v0.29.0
- Bump better-apps to v0.29.0
- Bump @better-apps/adapter-test to v0.29.0

## 0.28.0

Sat, 02 Jan 2027 05:59:18 GMT

### Minor changes

- Bump @better-apps/core to v0.28.0
- Bump better-apps to v0.28.0
- Bump @better-apps/adapter-test to v0.28.0

## 0.27.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Bump @better-apps/core to v0.27.0
- Bump better-apps to v0.27.0
- Bump @better-apps/adapter-test to v0.27.0

### Patches

- Bundle public entry points as ES modules with shared chunks and TypeScript declarations. (ajcraswell@gmail.com)

## 0.26.1

Fri, 01 Jan 2027 14:32:21 GMT

### Patches

- Bump @better-apps/core to v0.26.1
- Bump better-apps to v0.26.1
- Bump @better-apps/adapter-test to v0.26.1

## 0.26.0

Fri, 01 Jan 2027 13:52:11 GMT

### Minor changes

- Support the shared database contract, live schema checks and batched PostgreSQL inserts. (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.26.0
- Bump better-apps to v0.26.0
- Bump @better-apps/adapter-test to v0.26.0

### Patches

- Preserve JSON types in string and membership filters and read back MySQL updates using the locked row.
  (ajcraswell@gmail.com)

## 0.25.0

Wed, 30 Dec 2026 15:12:14 GMT

### Minor changes

- Bump better-apps to v0.25.0

## 0.24.0

Wed, 30 Dec 2026 14:07:44 GMT

### Minor changes

- Batches work on SQLite drivers that answer at once, such as better-sqlite3 and the one for Durable Objects
  (ajcraswell@gmail.com)
- Later pages of a list are as fast as the first, however many rows come before them (ajcraswell@gmail.com)
- Says that Cloudflare D1 allows 1,000 queries in a request, as on its free plan. An app on a paid plan can set `limits`
  to 10,000, so each run gets more done (ajcraswell@gmail.com)
- Bump better-apps to v0.24.0

## 0.23.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)
- Bump better-apps to v0.23.0

## 0.22.0

Wed, 30 Dec 2026 07:20:30 GMT

### Minor changes

- Tables are found by their feature's id and name, such as `comments.thread`, and `usePlural` is gone
  (ajcraswell@gmail.com)
- Bump better-apps to v0.22.0

## 0.21.0

Wed, 30 Dec 2026 00:14:45 GMT

### Minor changes

- Bump better-apps to v0.21.0

### Patches

- The error of a query that fails has the query and the database's reason, without the values it was saving
  (ajcraswell@gmail.com)

## 0.20.0

Tue, 29 Dec 2026 09:31:51 GMT

### Minor changes

- Bump better-apps to v0.20.0

## 0.19.0

Mon, 28 Dec 2026 10:32:58 GMT

### Minor changes

- `batchWith` works without the app's own queries too, and then the first of the other writes decides whether anything
  is saved (ajcraswell@gmail.com)
- Bump better-apps to v0.19.0

## 0.18.0

Mon, 28 Dec 2026 04:32:08 GMT

### Minor changes

- Bump better-apps to v0.18.0

## 0.17.0

Mon, 28 Dec 2026 02:43:34 GMT

### Minor changes

- Bump better-apps to v0.17.0

## 0.16.0

Mon, 28 Dec 2026 01:31:42 GMT

### Minor changes

- Bump better-apps to v0.16.0

## 0.15.0

Sun, 27 Dec 2026 23:44:49 GMT

### Minor changes

- Saves an app's own Drizzle writes together with its events, in `batchWith`, and events in a transaction of the app's
  own, with `withTransaction`. A batch of several writes on a synchronous SQLite driver fails before it saves anything
  (ajcraswell@gmail.com)
- Bump better-apps to v0.15.0

## 0.14.0

Sun, 27 Dec 2026 20:51:40 GMT

### Minor changes

- Bump better-apps to v0.14.0

## 0.13.0

Sat, 26 Dec 2026 23:24:49 GMT

### Minor changes

- Bump better-apps to v0.13.0

## 0.12.0

Sat, 26 Dec 2026 19:46:20 GMT

### Minor changes

- Bump better-apps to v0.12.0

## 0.11.0

Sat, 26 Dec 2026 14:40:57 GMT

### Minor changes

- Bump better-apps to v0.11.0

## 0.10.3

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- Conditions on other rows are found first only when an index finds them, and SQLite and D1 keep to the better index
  without statistics (ajcraswell@gmail.com)
- Bump better-apps to v0.10.3

## 0.10.2

Sat, 26 Dec 2026 06:00:20 GMT

### Patches

- On MySQL, findMany with distinct finds the rows with the same value first, so conditions on other rows no longer make
  it read far more than it needs (ajcraswell@gmail.com)
- Bump better-apps to v0.10.2

## 0.10.1

Sat, 26 Dec 2026 01:06:28 GMT

### Patches

- A write runs again when PostgreSQL or MySQL ended it so that another one could go on, instead of failing with a
  deadlock (ajcraswell@gmail.com)
- Bump better-apps to v0.10.1

## 0.10.0

Sat, 26 Dec 2026 00:31:45 GMT

### Minor changes

- Bump better-apps to v0.10.0

## 0.9.0

Fri, 25 Dec 2026 23:08:24 GMT

### Minor changes

- A `where` on rows that point to this one takes `isMany` for when very many of them can match, so each row is checked
  for one instead of finding all of them first (ajcraswell@gmail.com)
- Bump better-apps to v0.9.0

## 0.8.3

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- Bump better-apps to v0.8.3

## 0.8.2

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Bump better-apps to v0.8.2

## 0.8.1

Fri, 25 Dec 2026 11:33:50 GMT

### Patches

- Fix `findMany` with a long `matchAny` on Cloudflare D1, which takes 5 queries in a `UNION` and 100 KB per statement,
  and on SQLite 3.54 (ajcraswell@gmail.com)
- Bump better-apps to v0.8.1

## 0.8.0

Fri, 25 Dec 2026 10:55:20 GMT

### Minor changes

- Support `anyOf` in a `where`, for several lists of conditions of which at least one has to match
  (ajcraswell@gmail.com)
- Bump better-apps to v0.8.0

## 0.7.5

Fri, 25 Dec 2026 09:32:35 GMT

### Patches

- Look only at the rows before each one for `distinct`, when a list is sorted by a time that every row has
  (ajcraswell@gmail.com)
- Bump better-apps to v0.7.5

## 0.7.4

Fri, 25 Dec 2026 06:29:33 GMT

### Patches

- Check a condition on a referenced row before the costly check that `distinct` needs, which newer versions of SQLite
  ran the other way around (ajcraswell@gmail.com)
- Bump better-apps to v0.7.4

## 0.7.3

Fri, 25 Dec 2026 06:12:30 GMT

### Patches

- Find the rows of a named row first, such as the comments on one project's tasks, so a condition on them no longer
  reads the whole table. (ajcraswell@gmail.com)
- Bump better-apps to v0.7.3

## 0.7.2

Fri, 25 Dec 2026 05:24:53 GMT

### Patches

- A `where` that goes through a referenced row to the rows that point to it starts from those, so it no longer reads
  every row of a large table (ajcraswell@gmail.com)
- Bump better-apps to v0.7.2

## 0.7.1

Fri, 25 Dec 2026 04:44:36 GMT

### Patches

- Updates by `id` that follow each other in a `batch` also run as one statement on SQLite and Cloudflare D1 when they
  share their other conditions (ajcraswell@gmail.com)
- Bump better-apps to v0.7.1

## 0.7.0

Fri, 25 Dec 2026 04:16:49 GMT

### Minor changes

- `findMany` takes `distinct`, which keeps the first row for each value of a field (ajcraswell@gmail.com)
- Bump better-apps to v0.7.0

### Patches

- `createMany` inserts many rows on SQLite and Cloudflare D1 in one statement (ajcraswell@gmail.com)
- Updates by `id` that follow each other in a `batch` run as one statement on SQLite and Cloudflare D1
  (ajcraswell@gmail.com)

## 0.6.2

Fri, 25 Dec 2026 03:41:00 GMT

### Patches

- Rows with empty fields take fewer statements to insert on SQLite and Cloudflare D1, and reading many rows is faster
  (ajcraswell@gmail.com)
- Bump better-apps to v0.6.2

## 0.6.1

Fri, 25 Dec 2026 01:13:56 GMT

### Patches

- Take longer lists of values inside a `json` field than Cloudflare D1 binds on its own (ajcraswell@gmail.com)
- Bump better-apps to v0.6.1

## 0.6.0

Fri, 25 Dec 2026 00:59:35 GMT

### Minor changes

- Find rows by a value inside a `json` field, by another row, or in any of several ways, and search for longer text and
  by longer lists than Cloudflare D1 takes on its own (ajcraswell@gmail.com)
- Bump better-apps to v0.6.0

## 0.5.0

Fri, 25 Dec 2026 00:48:13 GMT

### Minor changes

- Bump better-apps to v0.5.0

## 0.4.0

Wed, 23 Dec 2026 07:41:55 GMT

### Minor changes

- Bump better-apps to v0.4.0

## 0.3.0

Wed, 23 Dec 2026 04:55:44 GMT

### Minor changes

- Bump better-apps to v0.3.0

## 0.2.0

Tue, 22 Dec 2026 21:24:07 GMT

### Minor changes

- Bump better-apps to v0.2.0

## 0.1.2

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Bump better-apps to v0.1.2

## 0.1.1

Thu, 12 Nov 2026 09:20:42 GMT

### Patches

- Bump better-apps to v0.1.1

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
- Bump better-apps to v0.1.0
