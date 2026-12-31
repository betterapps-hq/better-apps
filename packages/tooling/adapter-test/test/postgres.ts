// Each suite owns a randomly named schema in the local test server. Never touch the public tables.
export const connectionString = "postgres://postgres:postgres@localhost:15432/better_apps"
export function fixture() {
  const schemaName = "adapter_" + crypto.randomUUID().replaceAll("-", "")
  return {
    schemaName,
    setup: `CREATE SCHEMA "${schemaName}";
 CREATE TABLE "${schemaName}".comment (id text PRIMARY KEY, subject_id text NOT NULL, body text NOT NULL, author text, score int NOT NULL, views bigint, pinned boolean NOT NULL, tags text[], metadata jsonb, created_at timestamp NOT NULL, updated_at timestamp);
 CREATE TABLE "${schemaName}".reaction (id text PRIMARY KEY, comment_id text NOT NULL REFERENCES "${schemaName}".comment ON DELETE CASCADE, emoji text NOT NULL, place int, UNIQUE(comment_id,place));
 CREATE INDEX comment_score ON "${schemaName}".comment (score,id);`,
    clear: `TRUNCATE "${schemaName}".reaction, "${schemaName}".comment`,
    drop: `DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`
  }
}
