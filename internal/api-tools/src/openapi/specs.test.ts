import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, expect, it } from "vite-plus/test"
import { writeSpecs } from "./specs.ts"

const root = fileURLToPath(new URL("../../../../", import.meta.url))
const folder = mkdtempSync(join(tmpdir(), "better-apps-specs-"))
afterAll(() => rmSync(folder, { recursive: true }))

it("writes a spec for each feature, and finds one that's out of date or left over", () => {
  expect(writeSpecs({ root, folder, isUpdate: true })).toEqual([])
  const [name = ""] = readdirSync(folder)
  const path = join(folder, name)
  writeFileSync(path, readFileSync(path, "utf8").replace("3.1.1", "3.1.0"))
  writeFileSync(join(folder, "better-apps-gone.openapi.json"), "{}")
  // Working the specs out takes a while, so one check covers both: every other spec is up to date.
  expect(writeSpecs({ root, folder, isUpdate: false })).toEqual([
    `api-reports/${name} is out of date.`,
    "Remove the obsolete spec after reviewing its deletion: api-reports/better-apps-gone.openapi.json"
  ])
})
