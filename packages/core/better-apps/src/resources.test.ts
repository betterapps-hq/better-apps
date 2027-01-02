import { createHash } from "node:crypto"
import { expect, it } from "vite-plus/test"
import { deploymentResources, migrationNames, pendingMigrations } from "./resources.js"

it("retains disabled history and rejects edits, rollbacks, gaps and invalid SQL checksums", () => {
  function row(feature: string, version: number, sql: string) {
    return { feature, version, sql, checksum: createHash("sha256").update(sql).digest("hex") }
  }
  const first = row("notes", 1, "SELECT 1")
  const second = row("notes", 2, "SELECT 2")
  const other = row("links", 1, "SELECT 1")
  const names = migrationNames([first, second])
  const previous = migrationNames([other, first])
  expect(pendingMigrations(names, previous)).toEqual(names.slice(1))
  expect(pendingMigrations(migrationNames([first, other]), previous)).toEqual([])
  expect(() => pendingMigrations(names, names.slice(1))).toThrow("missing versions")
  expect(() => pendingMigrations(names.slice(0, 1), names)).toThrow("notes")
  expect(() => pendingMigrations(names, migrationNames([row("notes", 1, "SELECT 3")]))).toThrow("notes")
  expect(() => pendingMigrations(names, ["garbage"])).toThrow("history")
  expect(() => migrationNames([second])).toThrow("version order")
  expect(() => migrationNames([{ ...first, sql: "SELECT 4" }])).toThrow("SQL")
})

it("separates names whose readable parts would otherwise collide", () => {
  const first = deploymentResources({ project: "red-green", environment: "blue" }, "example")
  const second = deploymentResources({ project: "red", environment: "green-blue" }, "example")
  expect(first.name("db")).not.toBe(second.name("db"))
  expect(first.name("st", 21, true)).toMatch(/^[a-z0-9]{21}$/)
  expect(() => first.name("database", 12)).toThrow("shorter resource role")
})
