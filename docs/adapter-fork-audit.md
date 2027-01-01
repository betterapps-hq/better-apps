# Database adapter audit

The regression suite covers ID-changing writes, affected-row validation and text ranges across database collations.

This review covers the [11 forked sources](../packages/adapters/database-drizzle/upstream.json) from
[Better Auth 1.7.14](https://github.com/better-auth/better-auth/tree/a936663d3a3c811af82ee9e9418d986f70662d9b) against
[1.7.32](https://github.com/better-auth/better-auth/tree/5ee18a9c2e01f481a444436ad7d6eee6181df87a) and the current
Better Apps working tree. The 1.7.32 tracked source and test contents also match
[upstream main at 4988254](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3).
The tables group source lines by behavior. **Keep** identifies a supported choice and **covered** a tested safeguard. A
source comparison alone cannot establish runtime parity across all providers.

## Regression coverage

- **Drizzle MySQL readback.** [Locked updates](../packages/adapters/database-drizzle/src/drizzle-adapter.ts#L1046) write
  by the original ID and read by the resulting ID. Tests for `update` and `incrementOne` with `set.id` check that the
  returned row matches storage and the previous key is absent.
  [Better Auth updates its lookup predicates](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L251-L264).
- **Affected rows.** [The factory](../packages/core/core/src/factory.ts#L639) rejects non-finite `updateMany` results
  like
  [Better Auth](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1096-L1103).
  A driver reporting an invalid count may already have committed its write.
- **Text comparisons.** [Drizzle tests](../packages/adapters/database-drizzle/src/drizzle-adapter.test.ts#L1171) check
  all four insensitive range operators against mixed-case strings. Sensitive comparisons on MySQL use binary collation
  on string parameters. The
  [upstream range operators](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L473-L496)
  rely on the database collation. [#8556](https://github.com/better-auth/better-auth/pull/8556) added insensitive
  queries. I found no upstream test or issue specifying how insensitive text ranges should work.

## How the gaps arose

The
[original Better Apps factory](https://github.com/betterapps-hq/better-apps/blob/756623d22f12bd00c48ae9d1928ca6a4165b87b9/packages/adapters/database-drizzle/src/factory.ts#L233-L238)
already wrote transformed-away values, accepted empty increments and
[trusted the driver's count](https://github.com/betterapps-hq/better-apps/blob/756623d22f12bd00c48ae9d1928ca6a4165b87b9/packages/adapters/database-drizzle/src/factory.ts#L444-L451).
Better Auth 1.7.14 already
[omitted undefined values](https://github.com/better-auth/better-auth/blob/a936663d3a3c811af82ee9e9418d986f70662d9b/packages/core/src/db/adapter/factory.ts#L294-L304),
[checked counts](https://github.com/better-auth/better-auth/blob/a936663d3a3c811af82ee9e9418d986f70662d9b/packages/core/src/db/adapter/factory.ts#L1095-L1103)
and
[guarded empty atomic changes](https://github.com/better-auth/better-auth/blob/a936663d3a3c811af82ee9e9418d986f70662d9b/packages/core/src/db/adapter/factory.ts#L1497-L1510).
Those gaps predate later optimization. The current [factory tests](../packages/core/core/src/factory.test.ts#L115) cover
all three. The factory checks for empty updates after transforms and validates the affected count. Finite input
validation across native drivers is additional hardening. Upstream's
[fallback validation](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/atomic-fallback.ts#L1-L30)
has narrower scope.

## Shared factory

Line numbers refer to the [Better Apps factory](../packages/core/core/src/factory.ts) and the linked Better Auth source.

| Better Auth                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Better Apps                                                   | Decision and evidence                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [1–196](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1-L196), [837–875](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L837-L875), [1623–1689](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1623-L1689) | 1–150, 182–235, 540–550, 682–685                              | **Keep.** Inject the schema and driver. Auth logging, plugin options and serial-ID policy belong outside the generic interface. Resolve logical keys first and reject unknown fields. The four upstream naming helpers map to this lookup.                                                    |
| [197–308](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L197-L308)                                                                                                                                                                                                                                                                                                               | 236–314                                                       | **Covered.** Input transforms see missing create values after defaults and run on omitted update fields only with `onUpdate`. The Drizzle insert safeguard runs after the transform.                                                                                                          |
| [309–404](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L309-L404)                                                                                                                                                                                                                                                                                                               | 328–357, 464–475                                              | **Covered.** Only selected fields present in the row reach output callbacks. Better Apps decodes values before these callbacks and returns their results unchanged.                                                                                                                           |
| [405–490](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L405-L490), [634–836](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L634-L836)                                                                                                                                                        | 527–539, 562–608, [joins](../packages/core/core/src/joins.ts) | **Keep.** Resolve references and cardinality, reject ambiguous joins and hide extra lookup keys. Native joins and batched loading must agree on per-parent limits, null objects and empty collections. [Relation tests](../packages/tooling/adapter-test/test/relations.ts) cover both paths. |
| [491–633](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L491-L633)                                                                                                                                                                                                                                                                                                               | 151–181, 346–450                                              | **Keep.** Validate both membership operators, coerce list items individually and handle string IDs. JSON paths, related filters, multiple sort keys and cursors are local features. Upstream's serial-ID null conversion requires a different ID contract.                                    |
| [876–970](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L876-L970)                                                                                                                                                                                                                                                                                                               | 250–277, 551–561                                              | **Keep.** Accept explicit IDs for retries and generate missing IDs when configured. Upstream restricts caller-supplied IDs.                                                                                                                                                                   |
| [971–1046](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L971-L1046), [1047–1117](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1047-L1117)                                                                                                                                                  | 458–463, 630–645                                              | **Keep** rejection of an empty single-row guard. **Covered** by injected invalid driver counts.                                                                                                                                                                                               |
| [1118–1297](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1118-L1297)                                                                                                                                                                                                                                                                                                           | 562–608                                                       | **Keep.** Respect requested fields on both reads. Root reads have no implicit 100-row cap. Callers control pagination, distinct rows and alternative filters.                                                                                                                                 |
| [1298–1387](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1298-L1387)                                                                                                                                                                                                                                                                                                           | 664–666                                                       | **Keep.** Explicit bulk delete. The public contract uses `consumeOne` for guarded single-row deletion.                                                                                                                                                                                        |
| [1388–1558](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1388-L1558)                                                                                                                                                                                                                                                                                                           | 464–480, 646–663                                              | **Keep.** Require guarded driver operations and validate deltas before dispatch. Reject explicit assignments to incremented columns. The shared suite checks missing, null and zero counters.                                                                                                 |
| [1559–1622](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L1559-L1622)                                                                                                                                                                                                                                                                                                           | 545–550, 609–629                                              | **Keep.** Group counts and minima extend basic counting. Schema generation belongs to the CLI. Verification is optional on the adapter.                                                                                                                                                       |
| Local operations                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 481–526, 667–681                                              | **Keep.** Prepare every write before dispatch. Drivers own batch atomicity and transaction binding. [Guarded write tests](../packages/tooling/adapter-test/test/guarded-writes.ts) exercise contention.                                                                                       |

The upstream schema and plugin types feed the smaller [schema contract](../packages/core/core/src/schema.ts).
[Snake case conversion](../packages/core/core/src/string.ts) retains upstream word splitting. The upstream
`get-default-field-name.ts` change only affects TypeScript's null assertion.

## Drizzle

| Better Auth                                                                                                                                                                                                                                                                                                                     | [Better Apps Drizzle](../packages/adapters/database-drizzle/src/drizzle-adapter.ts)    | Decision and evidence                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [1–229](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L1-L229), [1281–1342](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L1281-L1342)    | 1–250, 366–401, 1384–1462                                                              | **Keep.** Provider limits, driver-specific counts, deadlock retries and redacted query errors support the local drivers. Preserve per-column JSON handling and [UTC conversion](../packages/adapters/database-drizzle/src/date-columns.ts). |
| [230–360](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L230-L360), [843–855](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L843-L855)    | 1046–1061, 1074–1116                                                                   | **Covered** by ID-changing write tests. **Keep** generated MySQL IDs. Upstream's statement-bound serial insert fix applies to server-generated IDs.                                                                                         |
| [361–842](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L361-L842), [query builders](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/query-builders.ts#L1-L93) | 402–709, [query builders](../packages/adapters/database-drizzle/src/query-builders.ts) | **Keep** literal wildcard handling, SQLite string functions, typed JSON checks and bounded D1 parameters. **Covered** by insensitive range tests.                                                                                           |
| [856–1079](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L856-L1079)                                                                                                                                                                 | 710–763, 1117–1184                                                                     | **Keep.** Native JSON aggregation uses schema references and mapped fields. Verify projection and parent pagination with [Drizzle relation tests](../packages/adapters/database-drizzle/src/relations.test.ts).                             |
| [1080–1128](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L1080-L1128)                                                                                                                                                               | 1185–1232, 1261–1270                                                                   | **Keep.** Target one matching row for `update` and leave bulk operations explicit. Replacing the entire upstream update path would change this guarantee.                                                                                   |
| [1129–1280](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/drizzle-adapter/src/drizzle-adapter.ts#L1129-L1280)                                                                                                                                                               | 764–813, 1233–1260                                                                     | **Keep** guarded writes and MySQL row locks. The factory rejects conflicts before dispatch.                                                                                                                                                 |
| Local operations                                                                                                                                                                                                                                                                                                                | 251–365, 814–1045, 1062–1073, 1271–1383                                                | **Keep.** Group compatible writes, respect parameter limits and preserve rollback and result order. Upstream parity alone cannot validate these optimizations.                                                                              |

## Contract decisions

- **Field selection.** The [factory](../packages/core/core/src/factory.ts) resolves both schema names and mapped columns
  before dispatch. Results use schema names. The
  [shared read tests](../packages/tooling/adapter-test/src/regressions.ts) cover mapped columns with and without joins.
  Better Auth [#13301](https://github.com/better-auth/better-auth/pull/13301) deliberately skipped unselected fields in
  `findMany`. [#13758](https://github.com/better-auth/better-auth/pull/13758) reproduces the loss of a selected mapped
  field on 1.7.31 and shows the same failure in `findOne` and `create` on 1.7.30.
- **Output transforms.** The [shared tests](../packages/tooling/adapter-test/test/output-transforms.ts) check that
  `transform.output` receives decoded JSON, arrays, booleans and dates on creation, direct reads and joins. A callback
  that returns the string `"123"` for a JSON field keeps that string. The
  [Better Auth factory](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/core/src/db/adapter/factory.ts#L353-L397)
  runs field callbacks before its built-in conversions. This order appears in
  [#5730](https://github.com/better-auth/better-auth/pull/5730). I found no explicit upstream promise about the order.
  Better Apps deliberately decodes first so the callback receives the same types across drivers.
- **Overlapping writes.** The factory rejects an explicit `set` on an incremented column before dispatch. It skips
  automatic `onUpdate` assignments to that column. The check and
  [regression tests](../packages/core/core/src/factory.test.ts) adapt the
  [Better Auth factory change](https://github.com/better-auth/better-auth/commit/2b9aaa7bece6926c1df485dc0cab207538d10d5d)
  from [#13163](https://github.com/better-auth/better-auth/pull/13163), which upstream reverted in
  [#13387](https://github.com/better-auth/better-auth/pull/13387). The maintainers cited the scope of the patch release.
  That leaves their intended handling of overlapping writes unresolved.

## Findings across adapters

The comparison uses
[Better Auth main at 4988254](https://github.com/better-auth/better-auth/tree/498825473a8b1482ed39ac1a1e897db96a9214c3/packages).
The published suites and direct upstream runtime checks use 1.7.31. The findings below distinguish reproduced failures
from differences in the supported interfaces.

### SQL and schema verification

- **JSON filters.** Prisma and Kysely share the [SQL planner](../packages/core/core/src/sql.ts). The
  [membership tests](../packages/tooling/adapter-test/test/json-membership.ts) check numbers, strings, arrays and
  objects on PostgreSQL and MySQL across all three SQL adapters, and on CockroachDB with Prisma and Kysely.
  [PostgreSQL defines equality on `jsonb`](https://www.postgresql.org/docs/current/functions-json.html), so both query
  builders cast existing `json` columns to `jsonb` as in
  [#13763](https://github.com/better-auth/better-auth/pull/13763).
  [MySQL does not support `IN()` on JSON](https://dev.mysql.com/doc/refman/8.4/en/json.html). Both builders group
  individual comparisons and negate the whole group for `not_in`. Each candidate needs its own JSON encoding. With
  Better Auth 1.7.31, Kysely and node-postgres, `in` and `not_in` both returned PostgreSQL error `22P02` for
  `["a", "b"]` on a JSONB field. Numbers worked.
  [Better Auth's filter type](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/core/src/db/adapter/index.ts#L324-L330)
  accepts string lists. Nested arrays are a Better Apps extension. The same error with nested arrays falls outside that
  upstream contract. [#12530](https://github.com/better-auth/better-auth/pull/12530) addresses writes and
  [tests numeric candidates](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/kysely-adapter.test.ts#L228-L242).
  [#13654](https://github.com/better-auth/better-auth/pull/13654) concerns Postgres.js writes. I found no report or
  documented rationale for the string filter failure.
- **Case-insensitive JSON strings.** Better Auth 1.7.31 with Drizzle and Kysely sends `lower(jsonb)` for
  case-insensitive `eq` and `in` filters on PostgreSQL. Both fail with `42883`. On MySQL, Drizzle's case-insensitive
  `eq` matched the number `1` when given the string `"1"`. Better Apps compares encoded JSON strings so the quotes
  distinguish strings from other values. PostgreSQL normalizes `json` through `jsonb` before converting it to text.
- **Prisma JSON filters.** With the same Better Auth version and Prisma Client 7.10.1, the
  [Prisma adapter](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/prisma-adapter/src/prisma-adapter.ts#L329-L365)
  passes `in` and `notIn` to the generated client. It rejected both operators for JSON fields with either kind of scalar
  list before executing SQL. [Prisma confirms the limitation](https://github.com/prisma/orm/discussions/24211).
  [Better Auth #4449](https://github.com/better-auth/better-auth/pull/4449) added general `not_in` support. I found no
  explicit upstream decision about this combination. [#13764](https://github.com/better-auth/better-auth/pull/13764)
  uses Prisma field metadata to distinguish text from native JSON. Better Apps binds each candidate directly in SQL.
- **Identifiers.** Better Apps resolves declared field mappings and uses snake case for SQL. Drizzle also uses the
  configured table objects. Better Auth's
  [Kysely schema checks](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/kysely-adapter/src/schema-check.test.ts)
  follow Kysely naming plugins. Better Apps uses compiled SQL and an explicit PostgreSQL namespace. Arbitrary Kysely
  plugin rewrites and arbitrary Prisma SQL mappings are outside that contract.
- **Schema drift.** [#11178](https://github.com/better-auth/better-auth/pull/11178) and
  [#11179](https://github.com/better-auth/better-auth/pull/11179) deliberately check for required columns the adapter
  cannot supply. Better Apps checks SQL catalogs on demand, including generated and defaulted columns, and checks
  required scalar fields exposed by the MongoDB Prisma client. The
  [PostgreSQL tests](../packages/core/core/src/postgres.test.ts) isolate schemas and check that generated columns pass.
  [#11912](https://github.com/better-auth/better-auth/pull/11912) and
  [#11366](https://github.com/better-auth/better-auth/pull/11366) explain the upstream namespace and restricted SQLite
  cases. Local D1 tests use Miniflare and do not establish parity with every hosted catalog restriction.

### Transactions and joins

- **Memory.** [Upstream isolation tests](https://github.com/better-auth/better-auth/pull/9993) exercise interactive
  transactions. Better Apps prepares the entire batch, applies it synchronously to private copies and publishes only
  after validation. [The local tests](../packages/adapters/database-memory/src/index.test.ts) pause preparation,
  interleave an increment and an insert, then check both commit and rollback.
- **Rollback.** Better Auth's
  [transaction suite](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/test-utils/src/adapter/suites/transactions.ts)
  tests a callback that throws. Better Apps exposes `withTransaction` for caller-owned transactions on capable clients.
  The [SQL tests](../packages/tooling/adapter-test/test/sql.ts) check visibility, rollback after two guarded writes and
  savepoints. D1 and memory use atomic batches. No interactive transaction is simulated by the test harness.
- **MongoDB.** [#11515](https://github.com/better-auth/better-auth/pull/11515) retries an aborted transaction. The
  [Prisma implementation](../packages/adapters/database-prisma/src/mongo.ts) retries internal guarded writes on `P2034`,
  with a limit of five attempts. [Tests](../packages/adapters/database-prisma/src/mongo-query.test.ts) check that
  caller-owned work is never replayed. Prisma owns session commit and abort.
- **Joins.** The
  [upstream join suite](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/test-utils/src/adapter/suites/joins.ts)
  reruns the normal cases with the Better Auth joins flag. Better Apps chooses the query path from the request. The
  [relation tests](../packages/tooling/adapter-test/test/relations.ts) and
  [Drizzle tests](../packages/adapters/database-drizzle/src/relations.test.ts) exercise mapped references, per-parent
  limits, missing children and projections. The output transform tests also cover joined rows.

### ID strategies and MongoDB

- **Custom IDs.**
  [Better Auth tests custom generators](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/test-utils/src/adapter/suites/basic.ts).
  All four adapter families accept a string generator. An explicit ID wins, including on retried writes.
- **Serial IDs.**
  [Better Auth supports database-generated numbers](https://better-auth.com/docs/concepts/database#id-generation). Its
  [factory warns about deterministic IDs](https://github.com/better-auth/better-auth/blob/498825473a8b1482ed39ac1a1e897db96a9214c3/packages/core/src/db/adapter/get-id-field.ts#L42-L50).
  Better Apps uses string keys across feature tables, references, cursors and retries. A numeric storage option would
  need coordinated schema generation, insert readback and reference conversion. Keep string IDs for these schemas.
- **Native BSON UUIDs.** Better Auth's native MongoDB adapter implements
  [#8668](https://github.com/better-auth/better-auth/issues/8668) in
  [#8681](https://github.com/better-auth/better-auth/pull/8681). In a MongoDB 7 replica set, Prisma 6.19.2 wrote `Bytes`
  IDs and references as BSON subtype `00`. A lookup with those bytes missed an ID stored as subtype `04`. Keep string
  UUIDs and ObjectIds separate from native BSON UUIDs.
- **Direct MongoDB driver.** The [MongoDB driver](https://www.mongodb.com/docs/drivers/node/current/data-formats/bson/)
  supports BSON UUIDs. A separate adapter would also own relation actions, index creation, transaction retries, schema
  inspection and joins. Consider that dependency when an application needs an existing subtype `04` collection or direct
  driver access. The Prisma adapter requires a replica set for atomic writes.

## Reuse options

The [shared test harness](../packages/tooling/adapter-test/test/better-auth.ts) uses `@better-auth/test-utils/adapter`
1.7.31, matching the workspace's Better Auth dependency.
[Memory](../packages/adapters/database-memory/src/better-auth.test.ts) and
[Drizzle](../packages/adapters/database-drizzle/src/better-auth.test.ts) run the published standard, case-insensitive
and UUID suites unchanged. [Kysely](../packages/adapters/database-kysely/src/better-auth.test.ts) and
[Prisma](../packages/adapters/database-prisma/src/better-auth.test.ts) run the same suites including custom IDs. All
three SQL adapters use SQLite, PostgreSQL and MySQL. Kysely and Prisma also cover SQL Server and CockroachDB. Kysely
includes Node SQLite and Miniflare D1. Prisma includes MongoDB with string IDs.

The UUID suite repeats standard cases with a different ID configuration. The package registers setup checks as well as
behavioral assertions. The test bridge handles schema names, generated IDs, storage lifetime and cleanup. It rejects
interactive transactions. Comparison, filtering, joins and writes go through the Better Apps adapter. The local suite
still covers ranges, batches and cursor pagination.

The
[published factory](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/adapter/factory.ts#L55-L89)
derives tables from auth options. Better Apps accepts an arbitrary schema, batch operations and cursor queries. Wrapping
both factories would duplicate mapping and validation. The
[upstream schema diff](https://github.com/better-auth/better-auth/blob/5ee18a9c2e01f481a444436ad7d6eee6181df87a/packages/core/src/db/schema-diff.ts#L70-L78)
handles missing tables, missing columns and unexpected required columns. Our
[SQL checks](../packages/core/core/src/inspect.ts) also compare types, nullability and indexes.

## Repeat the comparison

Run the [upstream check](../packages/adapters/database-drizzle/docs/fork.md#finding-upstream-fixes) with `1.7.32`. The
1.7.14 baseline reports four changed source files, 11 added and 33 modified test, helper or fixture files. The seven
pattern groups cover 108 files at the target revision. Each entry identifies a file to review. The comparison tracks
test changes for other adapters too. The provider findings above use targeted source comparisons and runtime tests.
Authentication-specific workflows remain outside the database contract.
