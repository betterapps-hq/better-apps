# @better-apps/provider-aws

Choose a region and run `better-apps deploy --plan` beside a trusted `better-apps.config.ts`. Add `--env staging` to
select the environment and `--json` to compare plans. AWS supports offline planning and schema generation only. The
provider makes no AWS calls. Live inspection, deployment and runtime bindings are unavailable.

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

| App requirement           | Services in the plan                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| App and HTTPS             | CloudFormation stack, VPC, ECR, CloudWatch Logs, IAM roles, ECS on Fargate, private Application Load Balancer and CloudFront |
| Managed database          | RDS for PostgreSQL, Secrets Manager and a separate ECS migration task and role                                               |
| Queued events and retries | EventBridge Scheduler starts an ECS task every minute                                                                        |
| Attachments               | Private S3 bucket and a cleanup schedule every 15 minutes. App-supplied storage keeps the cleanup schedule.                  |
| Presence                  | AWS AppSync Events API, a `presence` channel namespace and ElastiCache Serverless for Valkey                                 |
| Webhooks                  | Secrets Manager for the encryption key. SQS destinations are configured separately.                                          |
| Custom hostnames          | CloudFront multi-tenant distribution and AWS Certificate Manager                                                             |
| Organization subdomains   | AWS Certificate Manager and an external wildcard DNS record                                                                  |
| `web: "tanstack-start"`   | Secrets Manager for the Better Auth session secret                                                                           |

## Presence

AppSync Events distributes room updates. Each environment gets its own API and a `presence` channel namespace. The plan
uses Valkey for expiring memberships and one-time tickets, even when the app supplies its own database. Supplying a
Presence adapter omits all three resources.

The plan covers infrastructure only. A live adapter still needs to speak the
[AppSync Events protocol](https://docs.aws.amazon.com/appsync/latest/eventapi/event-api-websocket-protocol.html) and
enforce room access. AppSync exposes
[publish and subscribe handlers](https://docs.aws.amazon.com/appsync/latest/eventapi/event-handlers-overview.html). The
adapter must also handle lost connections, expire stale members and revoke access when a user is disconnected.

## Choose a database or bucket

Omit `database` to plan PostgreSQL with Kysely. For Drizzle, use
`database: { engine: "postgres", adapter: "drizzle", schema }`. Omit `schema` for the first `better-apps generate` run
and pass the generated PostgreSQL tables before planning. To use another database, pass the app's adapter factory
directly as `database`. The plan then omits RDS, its secrets and migration resources.

Omit `storage` to derive an S3 bucket name. Use `storage: { name: "invoice-files" }` in `aws()` to choose one or
`storage: { existing: { bucketName: "my-documents" } }` to identify a bucket the app already owns. These options apply
only when attachments request storage from the provider. Use a
[general purpose bucket name](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html) in the
shared namespace.
