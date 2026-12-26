# API tooling

This private workspace runs Microsoft API Extractor against compiled declarations. Configuration is shared and public
entry points are discovered from workspace manifests. [API report workflow](../../../api-reports/README.md).

The extractor uses its own supported TypeScript compiler to read declarations. Package compilation continues to use the
repository's native TypeScript version. It does not bundle or rewrite shipped declarations.

Redux Toolkit ships `dist/uncheckedindexed.ts` behind a declaration import. The extractor analyzes it normally; only
that exact dependency file's wrong-input-extension notice is informational. The same warning for our files still fails
checks. Missing prose remains visible as `(undocumented)` in API reports without blocking initial adoption.

## OpenAPI specs

`src/openapi` writes an [OpenAPI spec](../../../api-reports/README.md#openapi-specs) for each feature, in the same runs
as the API reports.

- `features.ts` lists the features, each made with the least it needs and typed so that the app's choices stay open. To
  add one, put its package there with its error class, which knows its codes and their statuses. A feature whose calls
  don't have addresses yet is in `waiting`, and has no spec. A package that's in neither list fails the check.
- `specs.ts` opens `features.ts` with the repository's own TypeScript, and writes or compares the files.
- `document.ts` makes a feature's document. `inputReader.ts` reads what a call takes, from its schema and the comments
  on its type. `typeReader.ts` reads what a call returns, from its type.

A type with a name becomes a schema with that name, so two different types in one feature can't share one. Data that's
the app's own, such as a booking's `additionalFields`, is any JSON in a spec.

The version in each spec is always `latest`, since a release would otherwise make every spec out of date.
