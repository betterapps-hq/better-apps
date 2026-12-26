# Public API baselines

API Extractor generates a report for every typed `exports` entry in every `better-apps` and `@better-apps/*` workspace,
including unreleased packages and secondary entry points. CSS and other untyped assets are excluded. No package list is
maintained by hand.

Run `pnpm api:update` after reviewing an intentional API change, then commit the changed `.api.md` files with the code.
`pnpm check:api` checks without accepting changes. Removed entry points leave an obsolete baseline that must be
explicitly removed after review. CI runs this through `pnpm verify`.

These reports show signature changes; they do not infer the appropriate semver release or detect behavioral breaks. API
Extractor warnings about forgotten exports appear in reports for review. Release tags are optional until a release tag
policy is adopted. Missing prose remains visible as `(undocumented)` rather than blocking baseline adoption. Internal
declarations are not promoted into public exports to satisfy the tool.

Extraction also writes documentation models and an entry-point index to `dist/api-models`. Each subpath has its own
model. A documentation renderer must preserve that package/subpath identity instead of treating models with the same
package name as distinct npm packages. Generated models are build artifacts; API reports are checked in.

## OpenAPI specs

Each feature's calls are in an OpenAPI 3.1 file here, such as
[`better-apps-scheduling.openapi.json`](better-apps-scheduling.openapi.json). It has every address, method, field,
answer and error that a browser can meet. Calls for server code only are left out.

The specs are made from the code: the feature's `http`, its input schemas, the types its calls return, and
[the doc comments on its calls and routes](../packages/core/better-apps/README.md#describing-calls). To change one,
change the code and run `pnpm api:update`.

`pnpm check:api` fails when a spec is out of date, when a call or a route has no description, when a call has no address
of its own, and when a `@throws` names a code that the feature doesn't have.

[How they're made](../internal/api-tools/docs/README.md#openapi-specs) has the rest, such as how to add a feature.
