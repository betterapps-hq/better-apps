# @better-apps/provider-cloudflare

Use `cloudflare()` to see which services an app needs in your Cloudflare account. The CLI supports offline plans. To run
the app, deploy your Worker with your usual tools and supply its bindings.

```ts
import { attachments } from "@better-apps/attachments"
import { cloudflare } from "@better-apps/provider-cloudflare"
import { createBetterApps } from "better-apps"
import { identity, subjects, fileRules } from "./rules.ts"

export const app = createBetterApps({
  name: "better-invoices",
  provider: cloudflare(),
  identity,
  subjects,
  features: [attachments(fileRules)]
})
```

## Preview services

Run `better-apps deploy --plan --env staging` beside a trusted `better-apps.config.ts`. Add `--json` for automation.
From a built checkout, try [comments](test/comments.config.ts) or [five features](test/invoices.config.ts).

```sh
node packages/tooling/cli/bin.js deploy --plan --config packages/adapters/provider-cloudflare/test/invoices.config.ts --env staging
```

The Worker, database and bucket names depend on the app name, environment and optional `accountId`. Keep those values
stable across releases. Planning reads no credentials and makes no ownership or availability checks. The CLI cannot
inspect or provision Cloudflare resources.

| App requirement         | Worker configuration                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every app               | Worker with Node.js compatibility. Call `app.deliverEvents()` every minute from a scheduled handler.                                                                 |
| Managed SQLite          | D1 binding `DB`. Generate and apply the schema before serving requests.                                                                                              |
| Attachments             | Private [R2 bucket](../storage-r2/README.md) bound as `FILES`. Run attachment cleanup every 15 minutes, even with app-supplied storage.                              |
| Presence                | Export [PresenceRoom](../presence-cloudflare/README.md#in-the-app-itself) with the same subject rules, bind `PRESENCE_ROOM` and register the SQLite class migration. |
| Webhooks                | Set a persistent `BETTER_APPS_WEBHOOK_KEY` secret. Queue destinations are configured separately.                                                                     |
| Custom domains          | Configure [Cloudflare for SaaS](../hostnames-cloudflare/README.md), the fallback origin, Worker route and zone token.                                                |
| Organization subdomains | Set up wildcard DNS, routing and TLS for the zone in the domains feature.                                                                                            |

## Connect an existing Worker

Create the app in the Worker with `provider: cloudflare({ bindings: () => env })`, where `env` is the Worker's
environment. Keep the shared config importable in Node for planning and schema generation. Custom domains read
`CLOUDFLARE_ZONE`, `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_CNAME_TARGET` and the `CLOUDFLARE_API_TOKEN` secret. The provider
uses DNS over HTTPS for lookups. Planning never modifies public DNS.

D1 uses Kysely by default. For Drizzle use `database: { engine: "sqlite", adapter: "drizzle", schema }` with the
generated SQLite tables. Omit `schema` for the initial `better-apps generate` run. An app-supplied database adapter
leaves D1 and migrations out of the plan.

Use `storage: { name: "invoice-files" }` in `cloudflare()` to name a managed bucket or
`storage: { existing: { bucketName: "my-documents" } }` for an existing one. Both use `FILES`. Passing your own storage
adapter directly to attachments omits the bucket from the plan.
