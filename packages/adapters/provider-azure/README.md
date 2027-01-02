# @better-apps/provider-azure

Choose the cloud once in `createBetterApps`. The provider uses the app name, environment and enabled features to plan
services. Use the [sandbox walkthrough](test/README.md) to try the experimental deployment command.

```ts
import { attachments } from "@better-apps/attachments"
import { comments } from "@better-apps/comments"
import { azure } from "@better-apps/provider-azure"
import { createBetterApps } from "better-apps"
import { identity, subjects, commentRules, fileRules } from "./rules.ts"

export const app = createBetterApps({
  name: "better-invoices",
  provider: azure({ region: "australiaeast" }),
  identity,
  subjects,
  features: [comments(commentRules), attachments(fileRules)]
})
```

## See the plan

Save the app as `better-apps.config.ts` and run the CLI in that directory.

```sh
better-apps deploy --plan
better-apps deploy --plan --env staging --json
```

The default environment is `development`. The CLI imports the config, so use trusted code and keep network calls and
secret lookups out of module initialization. The provider binds clients when the app starts. The offline plan doesn't
need Azure CLI, a database connection or credentials. It can't tell whether a name is available.

From a built checkout, try [comments alone](test/comments.config.ts) or the
[five-feature example](test/invoices.config.ts).

```sh
node packages/tooling/cli/bin.js deploy --plan --config packages/adapters/provider-azure/test/invoices.config.ts --env staging
```

## What the provider chooses

| App configuration                                                    | Azure resources                                                                                                                                                         |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every app                                                            | Resource group, virtual network, managed identity, Container Registry, Log Analytics, Container Apps environment, HTTPS app and a job that delivers events every minute |
| Default database                                                     | Private PostgreSQL Flexible Server, database, private DNS, Key Vault, separate migration identity and manual job, runtime and migration passwords                       |
| Comments, mentions, reactions, workflows, scheduling and short links | Tables in the shared database and the common event delivery job                                                                                                         |
| Attachments                                                          | Storage account and private Blob container for files, cleanup job every 15 minutes                                                                                      |
| Collaboration                                                        | Room server in the app container with managed PostgreSQL for ownership and shared documents                                                                             |
| Domains with `custom: true`                                          | Front Door profile and endpoint. The app creates routes and requests managed certificates as customers add hostnames. Customers publish the DNS records.                |
| Webhooks without an encryption key                                   | A persistent Key Vault secret. The event job handles retries. Queue destinations are explicit.                                                                          |

App identity, access rules and subject definitions stay with the app. Passing a database adapter leaves its lifecycle to
the app. A feature with its own storage, room host, custom hostname provider or encryption key uses that binding.
Attachment cleanup still runs with an external storage adapter.

## Choose a database

Omit `database` for managed PostgreSQL with Kysely. You can also choose the engine and adapter in `createBetterApps`.
The Azure provider provisions PostgreSQL. Choosing a different managed engine, such as SQLite or MySQL, stops the plan
before any Azure requests. Changing the adapter keeps the same server and credentials.

For Drizzle, set `database: { engine: "postgres", adapter: "drizzle" }` and run `better-apps generate` to generate
PostgreSQL tables. Import the generated tables as `schema` before planning or deploying.

```ts
import * as schema from "./better-apps-schema.ts"

export const app = createBetterApps({
  name: "better-invoices",
  provider: azure({ region: "australiaeast" }),
  database: { engine: "postgres", adapter: "drizzle", schema },
  identity,
  subjects,
  features: [comments(commentRules)]
})
```

The CLI creates the feature tables during deployment. Keep the generated Drizzle schema in sync with the features.

### Use an existing database

Azure creates Key Vault when the first feature needs a secret.

Pass a database adapter factory directly as `database`. The app supplies the connection, credentials and migrations. The
provider skips database resources and the migration job. Omit `--migrations`. Every replica and scheduled job must reach
the same persistent database. A SQLite file inside a container is local to that container and can disappear on restart.
Use an external service or the managed database. The app checks the schema through the adapter's `verifySchema` before
serving requests.

Live inspection blocks a switch between managed and external databases in the same environment. Use a separate
environment for a change of ownership. With an external database, pass an explicit host to
[Collaboration](../../features/collaboration/README.md).

## Keep names stable

The same name, environment, provider settings and resource role produce the same name on a fresh machine. Changing the
feature order or enabling another feature keeps existing names. Treat the app name and environment as stable
identifiers. If you pin `subscriptionId` in `azure()`, keep it pinned from the first plan. It participates in name
generation. The live subscription selection alone does not change a name.

To choose the names for managed storage, use
`azure({ region: "australiaeast", storage: { name: "companyfiles", containerName: "documents" } })`. An existing account
with a matching name still needs matching ownership.

To refer to a container someone else manages, use
`azure({ region: "australiaeast", storage: { existing: { accountName: "companyfiles", containerName: "documents" } } })`.
The template omits the account, container and their role assignments. The owner must grant the app identity access.
Uploads go through the app. The adapter supports streamed downloads, ranges and conditional reads.

## Check an Azure subscription

After signing into Azure CLI, set `AZURE_SUBSCRIPTION_ID` and add `--live` to `deploy --plan`. This reads Azure Resource
Manager metadata for managed names. It doesn't retrieve secret values. The plan marks candidates for creation or reuse,
lists references separately and exits with a nonzero status for conflicts. It checks ownership tags, recorded names,
location and provisioning status. A missing recorded resource blocks deployment.

A reuse result covers identity only. The check doesn't validate global name availability, quotas, external resource
access, effective permissions, every service setting or the history of a deleted resource group. The CLI checks Azure's
native preview before applying each template. Ordinary releases have no deletion step.

## Deploy

Use Azure CLI with Bicep, PowerShell 7, Vite+ in the project and Docker for Linux containers. Deployments create
billable resources. The CLI [migrates enabled features](../../tooling/cli/README.md#automatic-migrations) on managed
PostgreSQL.

```sh
better-apps deploy --plan --live --env staging
better-apps deploy --env staging
```

The CLI checks Azure again, asks for confirmation and packages the app. Use `--yes` to approve a noninteractive run. The
optional directory for app migrations is `migrations` beside the config. To choose another, pass
`--migrations <directory>`. Use unique numbers with leading zeros, for example `001_initial.sql` and `002_orders.sql`.
The private migration job checks applied names and checksums and runs pending SQL in a transaction. Keep migrations
compatible with the running revision. Preserve every applied file and add a new file for each schema change.

The first release creates the group and shared services. Container Apps manages an additional infrastructure group.
Later releases can add managed storage, a webhook key, Collaboration and Front Door. They leave existing services and
credentials in place. The CLI pushes an image, runs managed migrations, checks the new revision and its HTTPS health,
then updates jobs using the same digest. Front Door has a default HTTPS route on its Azure hostname. The CLI leaves
public DNS records alone.

Run one release at a time. Wildcard subdomains, infrastructure reconfiguration, automatic rollback and teardown are
outside this command. Removing a feature leaves its resources and any previous jobs in Azure. Review the remaining
services and their charges.

## Host a TanStack Start site

Set `web: "tanstack-start"` on the Azure provider to build the site in the config directory with Vite mode `azure`. The
client and server builds must go to `dist/client` and `dist/server`. The default server export provides `fetch` for web
requests and an async `application()` that returns the managed Better App for serving and scheduled jobs. The migration
job runs the reviewed SQL without importing the site or the app config.

Azure binds `BETTER_AUTH_URL` to the Container App origin and `BETTER_AUTH_SECRET` to a stable Key Vault secret. See
[Better Invoices on Azure](../../../demos/better-invoices/azure.md) for a complete example.

## Run the app

Use `await runAzure(app)` from this package in a Node entry point. The same image supports `serve`, `events` and
`sweep`. Managed databases also support `migrate`. The web process binds the configured services and checks the schema
before listening on port 8080. The service exposes `/healthz` and forwards requests to the app handler. The scheduled
commands have no public HTTP endpoints. The app forwards ticketed WebSocket connections to the room server over
loopback.

The server uses the configured application origin. A tenant-aware site still needs to verify its incoming host and route
it to the right organization. Wildcard DNS and certificates, live room behavior under load, recovery after cloud
failures and coordinated deployments from multiple machines need separate validation.
