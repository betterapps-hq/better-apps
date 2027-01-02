# @better-apps/provider-cloudflare

Use `cloudflare()` to see which services an app needs in your Cloudflare account. Preview the plan offline or inspect
your account and deploy the Worker with the Better Apps CLI.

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
stable across releases. Offline planning needs no credentials.

## Deploy

Use `cf auth login` or configure a Cloudflare API token. Set `accountId` when several accounts are available. Enable
workers.dev for your account. Run `better-apps deploy --plan --live` to check resources and ownership.

For managed D1, the CLI [migrates enabled features](../../tooling/cli/README.md#automatic-migrations) automatically.
With Drizzle, generate the ORM tables and pass them as `database.schema`. Keep app migrations such as `001_initial.sql`
in `migrations` beside your config, or pass `--migrations <directory>`. The CLI records the content hash in each
migration name and rejects changes to applied history. If your app already added the nullable `retry_for` text column to
`btap_event`, the managed upgrade recognizes it and preserves pending retries.

Run `better-apps deploy --env staging` to review and confirm. This can create billable services. The CLI builds the
Worker in an isolated directory, runs a Cloudflare dry run, applies pending D1 migrations, creates any requested R2
bucket, then uploads the Worker and schedules. It prints the workers.dev address. Check `/healthz` there. Use `--yes`
for unattended deployments. Reuse requires the same account, Worker ownership record and database ID. A partial first
release can leave resources behind. Review those resources manually before retrying. The CLI never deletes them
automatically.

The CLI supplies bindings, the Durable Object class and the scheduled handler. It generates the webhook key on the first
deployment that needs it. For customer domains supply the four settings below in the deployment environment. The SaaS
zone, fallback origin, routes, DNS and wildcard certificates remain your responsibility.

## Worker configuration

| App requirement         | Worker configuration                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every app               | Worker with Node.js compatibility. Call `app.deliverEvents()` every minute from a scheduled handler.                                                    |
| Managed SQLite          | D1 binding `DB`. Generate and apply the schema before serving requests.                                                                                 |
| Attachments             | Private [R2 bucket](../storage-r2/README.md) bound as `FILES`. Run attachment cleanup every 15 minutes, even with app-supplied storage.                 |
| Collaboration           | Export [CollaborationRoom](../../features/collaboration/README.md), bind `COLLABORATION_ROOM` and keep the `BETTER_APPS_ROOM_KEY` Worker secret stable. |
| Webhooks                | Set a persistent `BETTER_APPS_WEBHOOK_KEY` secret. Queue destinations are configured separately.                                                        |
| Custom domains          | Configure [Cloudflare for SaaS](../hostnames-cloudflare/README.md), the fallback origin, Worker route and zone token.                                   |
| Organization subdomains | Set up wildcard DNS, routing and TLS for the zone in the domains feature.                                                                               |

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
