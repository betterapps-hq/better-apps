import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { FeatureMigration } from "better-apps"
import { migrationNames, pendingMigrations } from "better-apps/deployment"
import type { Client } from "pg"

/** PostgreSQL records the applied prefix in byte order. Reject filenames that disagree with that order. */
export async function migrationFiles(directory: string, allowEmpty = false) {
  const files = (await readdir(directory, { withFileTypes: true })).filter((file) => file.name.endsWith(".sql"))
  if (!files.length && !allowEmpty) {
    throw new Error("Add the initial PostgreSQL migration before deploying.")
  }
  const names = files
    .map((file) => {
      if (!file.isFile() || !/^\d+[-_][a-z0-9_-]+\.sql$/.test(file.name)) {
        throw new Error("Use ordered SQL files such as 001_initial.sql.")
      }
      return file.name
    })
    .sort()
  let previous = -1n
  for (const name of names) {
    const sequence = BigInt(name.split(/[-_]/, 1)[0])
    if (sequence <= previous) {
      throw new Error("Give each migration a unique number and pad it with zeros so filenames sort in numeric order.")
    }
    previous = sequence
  }
  return names
}

async function readMigrations(directory: string, allowEmpty: boolean) {
  const names = await migrationFiles(directory, allowEmpty)
  return Promise.all(
    names.map(async (name) => {
      const sql = (await readFile(join(directory, name), "utf8")).replaceAll("\r\n", "\n")
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") }
    })
  )
}

export async function readFeatureMigrations(directory: string): Promise<FeatureMigration[]> {
  const manifest = await readFile(join(directory, "features.json"), "utf8")
  return JSON.parse(manifest)
}

/** Only deploy reviewed, transactional migrations. A changed or reordered migration is a different history. */
export async function migrate(client: Client, directory: string, runtimePassword?: string) {
  const features = await readFeatureMigrations(directory)
  const names = migrationNames(features)
  const files = await readMigrations(directory, features.length > 0)
  await client.query("BEGIN")
  try {
    await client.query("SET LOCAL lock_timeout = '30s'")
    await client.query("SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext('better-apps-migrations'))")
    await client.query(
      "CREATE TABLE IF NOT EXISTS better_apps_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())"
    )
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM better_apps_migrations ORDER BY name COLLATE "C"'
    )
    for (const [i, row] of rows.entries()) {
      if (row.name !== files[i]?.name || row.checksum !== files[i]?.checksum) {
        throw new Error(`Restore the original migration ${row.name} and add any changes in a separate file.`)
      }
    }
    const pending = files.slice(rows.length)
    const history: string[] = []
    if (features.length) {
      await client.query(
        "CREATE TABLE IF NOT EXISTS better_apps_feature_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
      )
      const applied = await client.query<{ name: string }>("SELECT name FROM better_apps_feature_migrations")
      history.push(...applied.rows.map((row) => row.name))
    }
    const missing = new Set(pendingMigrations(names, history))
    if (runtimePassword && !rows.length && !history.length) {
      // A pre-existing login on first bootstrap must not silently inherit access.
      const role = await client.query<{ statement: string }>(
        "SELECT format('CREATE ROLE btap_runtime LOGIN PASSWORD %L', $1::text) AS statement",
        [runtimePassword]
      )
      await client.query(role.rows[0].statement)
      await client.query("ALTER ROLE btap_runtime SET jit = off")
      await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
      await client.query("GRANT USAGE ON SCHEMA public TO btap_runtime")
      await client.query(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO btap_runtime"
      )
      await client.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO btap_runtime")
    }
    if (features.length && runtimePassword) {
      // Upgrades may inherit runtime grants from the previous deployment's default privileges.
      await client.query("REVOKE ALL ON better_apps_feature_migrations FROM btap_runtime")
    }
    for (const { name, sql, checksum } of pending) {
      await client.query(sql)
      await client.query("INSERT INTO better_apps_migrations(name, checksum) VALUES ($1, $2)", [name, checksum])
    }
    for (const [index, name] of names.entries()) {
      if (missing.has(name)) {
        await client.query(features[index]!.sql)
        await client.query("INSERT INTO better_apps_feature_migrations(name) VALUES ($1)", [name])
      }
    }
    await client.query("COMMIT")
    return [...pending.map((file) => file.name), ...missing]
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  }
}
