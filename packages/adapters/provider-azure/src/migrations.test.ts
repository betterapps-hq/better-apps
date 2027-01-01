import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Client } from "pg"
import { expect, it, vi } from "vite-plus/test"
import { migrate, migrationFiles } from "./migrations.js"

it("locks and commits once, skips the same history, rolls back failures and rejects edits", async () => {
  const entries: { name: string; checksum: string }[] = []
  const query = vi.fn<(sql: string, values?: string[]) => Promise<{ rows: unknown[] }>>(
    async (sql: string, values?: string[]) => {
      if (sql.startsWith("INSERT INTO better_apps_migrations") && values) {
        entries.push({ name: values[0], checksum: values[1] })
      }
      if (sql.startsWith("SELECT format")) {
        return { rows: [{ statement: "CREATE ROLE btap_runtime" }] }
      }
      if (sql === "invalid") {
        throw new Error("syntax error")
      }
      return { rows: entries }
    }
  )
  const directory = await mkdtemp(join(tmpdir(), "btap-migrations-"))
  const apply = () => migrate({ query } as unknown as Client, directory, "test")
  try {
    await expect(apply()).rejects.toThrow("initial")
    await writeFile(join(directory, "one.sql"), "")
    await expect(apply()).rejects.toThrow("ordered")
    await rm(join(directory, "one.sql"))
    const first = join(directory, "001_initial.sql")
    await writeFile(first, "SELECT 1\r\n")
    expect(await apply()).toEqual(["001_initial.sql"])
    expect(query.mock.calls[2][0]).toContain("pg_advisory_xact_lock")
    expect(query.mock.lastCall).toEqual(["COMMIT"])
    await writeFile(first, "SELECT 1\n")
    expect(await apply()).toEqual([])
    expect(query.mock.calls.filter(([sql]) => sql.startsWith("CREATE ROLE"))).toHaveLength(1)
    await writeFile(join(directory, "002_next.sql"), "invalid")
    await expect(apply()).rejects.toThrow("syntax error")
    expect(query.mock.lastCall).toEqual(["ROLLBACK"])
    await writeFile(first, "SELECT 2")
    await expect(apply()).rejects.toThrow("Restore the original")
    expect(query.mock.lastCall).toEqual(["ROLLBACK"])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it.each([
  ["001_first.sql", "001_other.sql"],
  ["2_first.sql", "10_last.sql"]
])("rejects ambiguous ordering of %s and %s before connecting", async (first, second) => {
  const directory = await mkdtemp(join(tmpdir(), "btap-order-"))
  try {
    await writeFile(join(directory, first), "SELECT 1")
    await writeFile(join(directory, second), "SELECT 2")
    await expect(migrationFiles(directory)).rejects.toThrow("unique number")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it("rejects a directory disguised as a migration file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "btap-file-"))
  try {
    await mkdir(join(directory, "001_initial.sql"))
    await expect(migrationFiles(directory)).rejects.toThrow("ordered SQL files")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
