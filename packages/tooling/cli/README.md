# @better-apps/cli

Generates the database schema for the [Better Apps](../../core/better-apps/README.md) features an app enables. It reuses
Better Auth's Drizzle generator and index validation. You can run it without installing Better Auth.

## Preview and deploy an app

Export a named `app` or default app from `better-apps.config.ts` with a name and provider. Run
`better-apps deploy --plan` for the development environment or pass `--env staging`. Add `--json` for structured output.
The default plan runs your config locally and does not contact the provider. Use a trusted config with no startup side
effects.

The providers for [AWS](../../adapters/provider-aws/README.md),
[Cloudflare](../../adapters/provider-cloudflare/README.md) and [Azure](../../adapters/provider-azure/README.md) support
deployment and read-only ownership checks with `--plan --live`. Both forms of preview leave resources unchanged. You can
use the same app export for `generate` and `check`.

The plan shows either the managed engine and adapter or an external database supplied by the app. In JSON, read
`database.mode` and, for managed databases, `database.engine` and `database.adapter`. A provider lists the engines and
adapters it supports in `provider.databases.engines`. Omit `database` to use the provider's defaults. An unsupported
managed combination stops planning before the provider contacts the cloud.

Run `better-apps deploy --env staging` to review and apply the live plan. The command can create billable resources. Use
`--yes` to approve the deployment without a terminal. See the
[Azure walkthrough](../../adapters/provider-azure/test/README.md) for prerequisites and release checks.

### Automatic migrations

For managed PostgreSQL and D1, `deploy` prepares the core tables and the tables for each enabled feature. On AWS and
Azure this includes the PostgreSQL room store when Collaboration needs it. Cloudflare stores rooms in Durable Objects.
With an external database, manage the schema yourself and omit `--migrations`.

Review the versions and checksums in `deploy --plan` or the `featureMigrations` array in `--json`. The plan lists all
required versions. The migration job reads the database history during deployment and skips applied versions. Disabling
a feature keeps its tables and history. Re-enabling it resumes from the last applied version.

For your app's own tables, put numbered SQL files in `migrations` beside the config or pass `--migrations <directory>`
relative to the working directory. Keep every previously applied file unchanged, including any generated feature or room
SQL. App migrations run first so existing installations can adopt the automatic migrations. On a fresh database, app SQL
must be able to run before the feature tables exist. PostgreSQL runs both sets in one transaction. D1 tracks each file
separately and resumes after the last success.

Core events v2 adds the nullable `retry_for` column to `btap_event`. Leave this migration to managed deployments. For
external databases, regenerate your schema and apply the change before upgrading workers. Existing events have no record
of earlier successes, so their next delivery runs all current handlers. Upgrade all workers together to prevent older
workers from replaying handlers that already succeeded.

For a custom feature, the CLI generates version 1 from its schema. To change the schema later, supply the full history
in `feature.migrations.postgres` or `feature.migrations.sqlite`. Each entry is one SQL string. Preserve the original
version 1 SQL and append an upgrade for each change. Deployment rejects changed or missing versions and never infers a
destructive change from a schema difference.

## Generate a schema

Create `better-apps.config.ts` with a default export of your database adapter and features:

```ts
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { defineFeature, type BetterAppsOptions } from "better-apps"
import { db } from "./db.ts"

const comments = defineFeature({
  id: "comments",
  schema: { comment: { fields: { body: { type: "string", required: true } } } }
})

export default { database: drizzleAdapter(db, { provider: "pg" }), features: [comments] } satisfies BetterAppsOptions
```

Then generate the schema:

```sh
better-apps generate
```

Pass `--config` to load another config file and `--output` to choose the output path. The adapter determines the format.

| Adapter                                              | Default output              | How to use it                                                                                                                                                                      |
| ---------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Drizzle](../../adapters/database-drizzle/README.md) | `better-apps-schema.ts`     | Point Drizzle Kit at the file to create migrations.                                                                                                                                |
| [Kysely](../../adapters/database-kysely/README.md)   | `better-apps-schema.sql`    | Use the generated SQL in your initial migration. The CLI doesn't inspect an existing database or calculate changes.                                                                |
| [Prisma](../../adapters/database-prisma/README.md)   | `prisma/better-apps.prisma` | Keep your datasource and generator in `prisma/schema.prisma`. Point Prisma at the folder with `prisma generate --schema ./prisma` and configure Prisma Migrate to use that folder. |

For Prisma and Kysely, choose `"sqlite"`, `"mysql"`, `"mssql"`, `"cockroachdb"` or `"pg"` (default). Prisma calls SQL
Server `sqlserver` and PostgreSQL `postgresql`. Only PostgreSQL accepts `schemaName`. Include it in the Prisma
datasource's `schemas` list. For Prisma 6 with MongoDB use `"mongodb"` and `prisma db push`.

SQLite, SQL Server, MongoDB and MySQL store lists as JSON text. PostgreSQL and CockroachDB use native arrays. Prisma
Migrate allows nulls in PostgreSQL array columns. For required arrays the CLI prints the SQL to add to the migration
that creates each column. MySQL doesn't support `ON DELETE SET DEFAULT`. Choose another delete action for MySQL tables.

SQL Server permits one cascading path to each table. The CLI keeps foreign keys and reports each path it changes to
`NO ACTION`. Clear any remaining references before deleting the parent. Kysely creates filtered unique indexes for
nullable keys. For Prisma, enable `previewFeatures = ["partialIndexes"]` in the client generator when the CLI reports
these keys. Multiple rows can then omit a key, while populated keys remain unique.

For a new MongoDB database, run the CLI's printed `mongosh` commands after `prisma db push` and before accepting writes.
They replace unique indexes on nullable fields with partial indexes. Check these indexes again after a schema push. On a
populated collection, plan the index replacement with writes paused.

Use `generateSchema` with a feature config or `generateTables` with a standalone schema to get the output without
writing files. Both return `code` and `fileName`. Check `schemaProblems` for any additional migration steps.

## Behavior

- Drizzle's `provider`, `camelCase` and `schemaName` options shape the generated tables.
- Each table's name starts with `btap` and its feature's id. The feature above gets `btap_comments_comment` in the
  database, and `btapCommentsComment` in your code.
- The Drizzle schema is formatted with Prettier when the app has it installed. Otherwise it's written unformatted.
- The config is loaded with Node's own TypeScript support. Relative imports need their file extension, such as
  `./db.ts`, and the config can't use syntax that Node can't strip, such as enums.
- The CLI replaces the output file. For Prisma it refuses to replace a nonempty file without the Better Apps header.

See the [package docs](docs/README.md).

## Check a live database

Run `better-apps check --config better-apps.config.ts` with an adapter connected to the target database. Use the same
config as `generate`. The command reads metadata and prints any mismatches. It exits with status 1 on drift, a
connection error or an unsupported adapter. It writes no schema files and runs no migrations.

For SQL, the check covers managed tables, column type families, nullability, unique IDs and declared indexes in column
order. It reports extra required columns when an insert cannot omit them, accounting for defaults and generated values.
For MongoDB it checks collections, indexes, mappings and required scalar fields exposed by Prisma Client. It skips
tables excluded from migrations. It does not inspect every document or compare SQL default expressions, foreign keys or
triggers. The memory adapter has no live catalog.
