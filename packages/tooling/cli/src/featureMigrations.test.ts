import { DatabaseSync } from "node:sqlite"
import type { DeploymentPlan, BetterAppsFeature } from "better-apps"
import { it, expect } from "vite-plus/test"
import { featureMigrations } from "./featureMigrations"

const notes: BetterAppsFeature = {
  id: "notes",
  schema: {
    book: { fields: { title: { type: "string" } } },
    entry: { fields: { bookId: { type: "string", references: { model: "book", field: "id" } } } },
    view: { disableMigration: true, fields: {} }
  }
}
const plan: DeploymentPlan = {
  database: { mode: "managed", engine: "sqlite", adapter: "kysely" },
  project: "example",
  environment: "production",
  provider: "test",
  region: "test",
  features: ["notes"],
  resources: [],
  requirements: { rooms: ["collaboration"] }
}

it("adopts existing SQLite tables and creates missing ones with their references", () => {
  const db = new DatabaseSync(":memory:")
  try {
    db.exec(
      "CREATE TABLE btap_notes_book (id text primary key, title text); INSERT INTO btap_notes_book VALUES ('1','existing')"
    )
    const migrations = featureMigrations(plan, [notes, { id: "stateless" }])
    expect(migrations.map((row) => row.feature)).toEqual(["$core", "$core", "notes"])
    for (const row of migrations) {
      db.exec(row.sql)
    }
    expect(db.prepare("SELECT title FROM btap_notes_book").get()).toEqual({ title: "existing" })
    expect(db.prepare("PRAGMA foreign_key_list(btap_notes_entry)").get()).toMatchObject({ table: "btap_notes_book" })
    expect(db.prepare("PRAGMA table_info(btap_notes_view)").all()).toEqual([])
  } finally {
    db.close()
  }
})

it("upgrades the original managed SQLite outbox without losing queued events", () => {
  const db = new DatabaseSync(":memory:")
  try {
    const history = featureMigrations(plan, [])
    expect(history).toMatchObject([
      { feature: "$core", version: 1, checksum: "0c3129381cf4f537c3cb48c6aa3e6dd2eb5df41d8860d0831f88cf94d1b31da0" },
      { feature: "$core", version: 2 }
    ])
    db.exec(history[0]!.sql)
    db.exec(`INSERT INTO btap_event (id, feature, type, silent, created_at, available_at, attempts)
             VALUES ('e1', 'app', 'paid', 0, '2027-01-01', '2027-01-02', 2)`)
    db.exec(history[1]!.sql)
    expect(db.prepare("SELECT id, attempts, retry_for FROM btap_event").all()).toEqual([
      { id: "e1", attempts: 2, retry_for: null }
    ])
  } finally {
    db.close()
  }
})

it("only adds the managed room store for PostgreSQL deployments requesting rooms", () => {
  const pg = { ...plan, database: { mode: "managed", engine: "postgres", adapter: "drizzle" } } as const
  const rows = featureMigrations(pg, [notes])
  expect(rows.map((row) => row.feature)).toEqual(["$core", "$core", "notes", "$rooms"])
  expect(rows[0]?.checksum).toBe("7b231159aff202a105789a875dd0f70d0e38af8f2c3d5233e0762338dbfd2af7")
  expect(rows[1]?.sql).toContain('ADD COLUMN IF NOT EXISTS "retry_for" jsonb')
  expect(rows[3]?.sql).toContain("ba_ticket_expiry")
  expect(featureMigrations({ ...pg, requirements: {} }, [notes])).toEqual(rows.slice(0, 3))
  expect(featureMigrations({ ...plan, database: { mode: "external" } }, [notes])).toEqual([])
})

it("keeps the history stable across config order and line endings and uses only the selected engine", () => {
  const explicit = { id: "extra", migrations: { sqlite: ["SELECT 1;\r\n", "SELECT 2;"], postgres: ["SELECT 3;"] } }
  const a = featureMigrations(plan, [notes, explicit])
  const b = featureMigrations(plan, [{ ...explicit, migrations: { sqlite: ["SELECT 1;", "SELECT 2;"] } }, notes])
  expect(a).toEqual(b)
  expect(a.filter(({ feature }) => feature === "extra")).toMatchObject([
    { feature: "extra", version: 1, sql: "SELECT 1;" },
    { feature: "extra", version: 2, sql: "SELECT 2;" }
  ])
  expect(() => featureMigrations(plan, [{ id: "empty", migrations: { sqlite: [] } }])).toThrow("initial migration")
  expect(() => featureMigrations(plan, [{ id: "empty", migrations: { sqlite: [" "] } }])).toThrow("Add SQL")
})
