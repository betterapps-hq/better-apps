import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { getFeatureTables, type BetterAppsFeature, type DeploymentPlan, type FeatureMigration } from "better-apps"
import { kyselySchema } from "./kysely"

// Managed databases record a checksum for each version. Keep the original generated SQL intact.
const coreMigrations = {
  sqlite: [
    `CREATE TABLE IF NOT EXISTS "btap_event" (
  "id" text PRIMARY KEY NOT NULL,
  "feature" text NOT NULL,
  "type" text NOT NULL,
  "data" text,
  "actor" text,
  "author" text,
  "silent" integer NOT NULL,
  "created_at" text NOT NULL,
  "available_at" text NOT NULL,
  "attempts" integer NOT NULL,
  "last_error" text
);

CREATE INDEX IF NOT EXISTS "btap_event_available_at_idx" ON "btap_event" ("available_at");`,
    'ALTER TABLE "btap_event" ADD COLUMN "retry_for" text;'
  ],
  postgres: [
    `CREATE TABLE IF NOT EXISTS "btap_event" (
  "id" text PRIMARY KEY,
  "feature" text NOT NULL,
  "type" text NOT NULL,
  "data" jsonb,
  "actor" jsonb,
  "author" jsonb,
  "silent" boolean NOT NULL,
  "created_at" timestamptz(3) NOT NULL,
  "available_at" timestamptz(3) NOT NULL,
  "attempts" integer NOT NULL,
  "last_error" text
);

CREATE INDEX IF NOT EXISTS "btap_event_available_at_idx" ON "btap_event" ("available_at");`,
    'ALTER TABLE "btap_event" ADD COLUMN IF NOT EXISTS "retry_for" jsonb;'
  ]
}

/** Generate SQL without connecting to the app's database or instantiating a runtime adapter. */
export function featureMigrations(plan: DeploymentPlan, features: readonly BetterAppsFeature[]) {
  const result: FeatureMigration[] = []
  if (plan.database.mode === "external") {
    return result
  }
  const { engine } = plan.database
  if (engine !== "postgres" && engine !== "sqlite") {
    throw new Error(`Automatic migrations are unavailable for ${engine}.`)
  }
  function add(feature: string, versions: readonly string[]) {
    if (!versions.length) {
      throw new Error(`Add an initial migration for ${feature}.`)
    }
    for (const [index, source] of versions.entries()) {
      const version = index + 1
      const sql = source.replaceAll("\r\n", "\n").trim()
      if (!sql) {
        throw new Error(`Add SQL to ${feature} migration ${version}.`)
      }
      const checksum = createHash("sha256").update(sql).digest("hex")
      result.push({ feature, version, sql, checksum })
    }
  }
  add("$core", coreMigrations[engine])
  const tables = getFeatureTables(features)
  // getFeatureTables scopes models to their feature. Only core events have no prefix.
  const schemas = new Map<string, typeof tables>()
  for (const [model, table] of Object.entries(tables)) {
    if (!model.includes(".")) {
      continue
    }
    const id = model.slice(0, model.indexOf("."))
    const schema = schemas.get(id) ?? {}
    schema[model] = table
    schemas.set(id, schema)
  }
  const histories = new Map(features.map(({ id, migrations }) => [id, migrations?.[engine]]))
  for (const id of [...histories.keys()].sort()) {
    const versions = histories.get(id)
    if (versions) {
      add(id, versions)
      continue
    }
    const schema = schemas.get(id)
    if (!schema) {
      continue
    }
    const sql = kyselySchema(schema, engine === "postgres" ? "pg" : "sqlite", undefined, true)
    if (sql.trim()) {
      add(id, [sql])
    }
  }
  // The managed Rust server owns this store. Cloudflare keeps its rooms in Durable Objects.
  if (engine === "postgres" && plan.requirements?.rooms) {
    add("$rooms", [readFileSync(new URL("../../../../servers/collaboration/src/schema.sql", import.meta.url), "utf8")])
  }
  return result
}
