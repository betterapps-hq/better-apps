# @better-apps/provider-aws

Choose a region and run `better-apps deploy --plan` beside a trusted `better-apps.config.ts`. Add `--env staging` to
select the environment and `--json` to compare plans. An offline plan needs no credentials and makes no AWS calls. For a
full site, see [Better Invoices](../../../demos/better-invoices/aws.md).

```ts
import { comments } from "@better-apps/comments"
import { aws } from "@better-apps/provider-aws"
import { createBetterApps } from "better-apps"
import { identity, subjects, commentRules } from "./rules.ts"

export const app = createBetterApps({
  name: "better-invoices",
  provider: aws({ region: "ap-southeast-2" }),
  identity,
  subjects,
  features: [comments(commentRules)]
})
```

From a built checkout, try [comments](test/comments.config.ts) or [five features](test/invoices.config.ts).

```sh
node packages/tooling/cli/bin.js deploy --plan --env staging --config packages/adapters/provider-aws/test/comments.config.ts
node packages/tooling/cli/bin.js deploy --plan --env staging --config packages/adapters/provider-aws/test/invoices.config.ts --json
```

## Read the plan

The plan lists services and their roles. Names depend on the app, environment, region and optional 12-digit `accountId`.
Keep these values stable. Adding features leaves shared resource names unchanged. The preview cannot check regional
support, name availability, ownership, cost or permissions.

| App requirement           | Services in the plan                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| App and HTTPS             | Two CloudFormation stacks, VPC, ECR, CloudWatch Logs, IAM roles, ECS on Fargate, private Application Load Balancer and CloudFront |
| Managed database          | RDS for PostgreSQL, Secrets Manager and a separate ECS migration task and role                                                    |
| Queued events and retries | EventBridge Scheduler starts an ECS task every minute                                                                             |
| Attachments               | Private S3 bucket and a cleanup schedule every 15 minutes. App-supplied storage keeps the cleanup schedule.                       |
| Presence                  | AWS AppSync Events API, a `presence` channel namespace and ElastiCache Serverless for Valkey                                      |
| Webhooks                  | Secrets Manager for the encryption key. SQS destinations are configured separately.                                               |
| Custom hostnames          | CloudFront multi-tenant distribution and AWS Certificate Manager                                                                  |
| Organization subdomains   | An existing ACM certificate and an external wildcard DNS record                                                                   |
| `web: "tanstack-start"`   | Secrets Manager for the Better Auth session secret                                                                                |

## Presence

AppSync Events distributes room updates. Each environment gets its own API and a `presence` channel namespace. The plan
uses Valkey for expiring memberships and one-time tickets, even when the app supplies its own database. An app-supplied
presence adapter omits the API, namespace, cache and cache secret.

The browser client recognizes the provider's ticket automatically. The server signs a connection and a subscription to
one private channel using the
[AppSync Events protocol](https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-websocket-protocol.html). After
the subscription opens, the client sends the one-time ticket to `/_better-apps/presence`. The app validates incoming
messages and publishes changes through its task role. Keep this route available on the app origin. Treat connection
tickets as credentials and keep them out of logs.

The browser waits for the previous command to finish before sending the next set of changes. While it waits, it keeps
the latest cursor, selection, typing state and metadata. A collaborator can see fewer intermediate positions on a slow
connection, and still receives the final position or cursor removal.

## Choose a database or bucket

Omit `database` to plan PostgreSQL with Kysely. For Drizzle, use
`database: { engine: "postgres", adapter: "drizzle", schema }`. Omit `schema` for the first `better-apps generate` run
and pass the generated PostgreSQL tables before planning. To use another database, pass the app's adapter factory
directly as `database`. The plan then omits RDS, its secrets and migration resources.

Automated RDS backups default to seven days. Set `backupRetentionDays` on the provider to a whole number from 1 to 35.
For a free plan with a shorter retention limit, use `aws({ region: "us-east-2", backupRetentionDays: 1 })`. The plan
shows the selected retention period. Manage external database backups separately.

Omit `storage` to derive an S3 bucket name. Use `storage: { name: "invoice-files" }` in `aws()` to choose one or
`storage: { existing: { bucketName: "my-documents" } }` to identify a bucket the app already owns. These options apply
only when attachments request storage from the provider. Use a
[general purpose bucket name](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html) in the
shared namespace.

## Deploy

Use Node 26, Docker with a Linux builder, and AWS CLI v2 signed in to the deployment account. Configure the CLI profile
in your shell. The provider uses the commercial AWS partition. Set `accountId` in the provider options to require a
specific account. The region must support CloudFront VPC origins and every selected service. Check service quotas,
permissions and pricing before continuing. The deployer needs permission to create named IAM roles, pass task roles,
manage the planned services through CloudFormation, publish ECR images and run migration tasks. Allow
`ec2:DescribeManagedPrefixLists` so the CLI can restrict load balancer traffic to CloudFront's origin-facing IPs. The
CLI writes the ECR login to a private, temporary Docker configuration for the image push and removes it afterward. It
leaves your Docker login settings unchanged.

```sh
better-apps deploy --env staging --plan --live
better-apps deploy --env staging --migrations ./migrations
```

The first command reads the active account, stack ownership and existing resources. The second checks again before
making changes. Use reviewed, numbered migrations such as `001_initial.sql` for a managed database. Keep the original
files for subsequent releases and append new files for schema changes. For an external database omit `--migrations`.

The provider builds a Linux image and uses the
[RDS trust bundle](https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem) for PostgreSQL. The foundation
stack owns durable resources. The service stack rolls out immutable image tags only after the migration task succeeds. A
failed migration stops the release. Check CloudWatch Logs for task errors and CloudFormation events for provisioning
errors. The CLI checks `/healthz` and prints the CloudFront URL.

A failed creation rolls back new buckets, secrets and repositories. Check the stack status and events before retrying.

Changes that remove resources or replace the database require separate review outside the CLI. The provider retains
managed buckets, registry images and secrets and requests a final database snapshot on stack deletion. These can
continue to incur charges. For a disposable environment, remove the service stack first, then the foundation stack.
Check retained resources and snapshots before deleting any data.

## Domains

Custom hostnames use CloudFront distribution tenants and managed certificates. The provider supplies the routing record.
The domain owner publishes it and completes domain validation. For organization subdomains, supply
`wildcard: { domain: "example.org", certificateArn }` with an issued ACM certificate covering `*.example.org` in
`us-east-1` in the same account. Point the wildcard at the deployment's CloudFront domain separately. The provider does
not edit public DNS.
