# Forked Better Auth source

This adapter started as a copy of Better Auth 1.7.14's Drizzle adapter and adapter factory. Unlike the
[vendored generator in the CLI](../../../tooling/cli/docs/vendoring.md), the forked code belongs to Better Apps: edit it
like any other source. `upstream.json` records the upstream files and their hashes at the base release, so upstream
fixes can still be found and ported.

## Where the code came from

| File                                                | Upstream source in `better-auth/better-auth`                                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Shared factory](../../../core/core/src/factory.ts) | `packages/core/src/db/adapter/factory.ts`, plus `get-default-model-name.ts`, `get-default-field-name.ts`, `get-model-name.ts` and `get-field-name.ts` beside it |
| `src/drizzle-adapter.ts`                            | `packages/drizzle-adapter/src/drizzle-adapter.ts`                                                                                                               |
| `src/query-builders.ts`                             | `packages/drizzle-adapter/src/query-builders.ts`                                                                                                                |
| `src/date-columns.ts`                               | `packages/drizzle-adapter/src/date-columns.ts`                                                                                                                  |

The `@better-apps/core` package forks the schema types from `packages/core/src/db/type.ts` and `plugin.ts` into
`src/schema.ts`, and `toSnakeCase` from `packages/core/src/utils/string.ts` into `src/string.ts`. `upstream.json` tracks
those files too.

## What changed

- Better Apps' own types replace Better Auth's, so no Better Auth package is needed at runtime.
- The factory maps model and field names and converts values. The Drizzle code only builds queries.
- `findMany` sorts on several fields and takes an `after` cursor.
- `countGroups`, `batch`, `batchWith`, `withTransaction` and `createMany` are new.
- `update` changes the first matching row only, the way `incrementOne` already did.
- `contains`, `starts_with` and `ends_with` escape `%`, `_` and `\` in the value, and don't use `LIKE` on SQLite.
- A `where` can compare a value inside a `json` field, look at another row, and have several lists with `anyOf`.
  `findMany` takes `matchAny` and `distinct`.
- JSON and list values are encoded only for columns that store plain text (`src/json-columns.ts`). Upstream encoded them
  for every database except PostgreSQL, so the JSON-mode text that generated SQLite schemas use, and MySQL's `json`
  column, stored a JSON string of the JSON.
- An optional field with `onUpdate` and no default starts empty on create, instead of taking the value Drizzle's
  `$onUpdate()` writes on insert.
- A write runs again when PostgreSQL or MySQL ended it so that another could go on.
- The errors of failed queries leave out the values they had (`src/query-errors.ts`).
- The shared factory resolves joins from schema references and loads rows in batches.
- The driver chooses `batch()` or a transaction. Use `batch: false` for sqlite-proxy without a batch callback.

## Finding upstream fixes

```sh
pnpm --filter @better-apps/database-drizzle upstream:changes
```

The script compares the base release with the latest stable release or the version you pass. It checks source hashes and
compares GitHub file lists for the test suites in [upstream.json](../upstream.json). It reports added, changed and
removed tests, helpers and fixtures alongside the local files to review, even when the forked sources match. It stops if
GitHub returns an incomplete list.

Review the source and test changes together. Check new upstream test directories against the patterns in `testSuites`.
Port the relevant cases and fixes before using `--update`, which advances the shared baseline for both comparisons. See
the [factory and Drizzle audit](../../../../docs/adapter-fork-audit.md) for the current findings.

```sh
pnpm --filter @better-apps/database-drizzle upstream:changes 1.8.0 --update
```

A file that upstream moved or removed stops `--update`. Point `upstream.json` at its new path first.

Better Auth is MIT licensed. `LICENSE` names the files derived from it and includes its notice.
