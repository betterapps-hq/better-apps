import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"
import { run, type CliContext } from "./cli.js"

const fixtures = fileURLToPath(new URL("../test/fixtures/", import.meta.url))
let output: string
let stdout: string
let stderr: string
let context: CliContext

beforeEach(() => {
  output = mkdtempSync(join(tmpdir(), "better-apps-cli-"))
  stdout = ""
  stderr = ""
  context = { cwd: fixtures, stdout: (text) => (stdout += text), stderr: (text) => (stderr += text) }
})

afterEach(() => {
  rmSync(output, { recursive: true, force: true })
})

describe("better-apps generate", () => {
  it("writes the schema for the default config", async () => {
    const file = join(output, "db", "schema.ts")
    expect(await run(["generate", "--output", file], context)).toBe(0)
    expect(readFileSync(file, "utf8")).toContain("export const btapCommentsComment = pgTable(")
    expect(stdout).toContain("Wrote the schema to")
  })

  it("loads the config named with --config", async () => {
    const file = join(output, "schema.ts")
    const config = join(fixtures, "better-apps.config.ts")
    expect(await run(["generate", "-c", config, "-o", file], { ...context, cwd: output })).toBe(0)
    expect(readFileSync(file, "utf8")).toContain("body: text(")
  })

  it("regenerates Prisma models separately and protects the app's own schema", async () => {
    const local = { ...context, cwd: output }
    writeFileSync(
      join(output, "better-apps.config.ts"),
      'export default { database: () => ({ id: "prisma" }), features: [{ id: "notes", schema: { entry: { fields: { tags: { type: "string[]" } } } } }] }'
    )
    expect(await run(["generate"], local)).toBe(0)
    expect(stderr).toContain('ALTER TABLE "btap_notes_entry" ALTER COLUMN "tags" SET NOT NULL;')
    const models = join(output, "prisma", "better-apps.prisma")
    expect(readFileSync(models, "utf8")).toContain("model BtapEvent")
    expect(await run(["generate"], local)).toBe(0)
    const source = 'datasource db {\n  provider = "postgresql"\n}\n'
    writeFileSync(join(output, "schema.prisma"), source)
    expect(await run(["generate", "-o", "schema.prisma"], local)).toBe(1)
    expect(stderr).toContain("Pass a separate file")
    expect(readFileSync(join(output, "schema.prisma"), "utf8")).toBe(source)
  })

  it("explains a missing config", async () => {
    expect(await run(["generate", "--config", "missing.config.ts"], context)).toBe(1)
    expect(stderr).toContain("Can't find missing.config.ts")
  })

  it("won't replace the config file", async () => {
    expect(await run(["generate", "--output", "better-apps.config.ts"], context)).toBe(1)
    expect(stderr).toContain(
      "Can't write the schema to better-apps.config.ts, which is the config file. Pass another path with --output."
    )
  })

  it("recognizes the config file through another path to it", async () => {
    writeFileSync(join(output, "better-apps.config.ts"), "export default {}\n")
    linkSync(join(output, "better-apps.config.ts"), join(output, "schema.ts"))
    expect(await run(["generate", "-o", "schema.ts"], { ...context, cwd: output })).toBe(1)
    expect(stderr).toContain("Can't write the schema to schema.ts, which is the config file.")
    expect(readFileSync(join(output, "better-apps.config.ts"), "utf8")).toBe("export default {}\n")
  })

  it("explains a config without a database adapter", async () => {
    expect(await run(["generate", "--config", "invalid.config.ts"], context)).toBe(1)
    expect(stderr).toContain("invalid.config.ts must have a default export")
  })

  it("shows help", async () => {
    expect(await run(["--help"], context)).toBe(0)
    expect(stdout).toContain("Usage: better-apps generate")
  })

  it.each([[[]], [["migrate"]], [["generate", "--unknown"]]])("shows usage for %j", async (args) => {
    expect(await run(args, context)).toBe(1)
    expect(stderr).toContain("Usage: better-apps generate")
  })
})

it("checks the configured database and returns failure on drift or unsupported drivers", async () => {
  const local = { ...context, cwd: output }
  const config = join(output, "better-apps.config.ts")
  writeFileSync(config, 'export default {database:()=>({verifySchema:async()=>["Missing table notes."]}),features:[]}')
  expect(await run(["check"], local)).toBe(1)
  expect(stderr).toContain("Missing table notes.")
  writeFileSync(join(output, "ok.ts"), "export default {database:()=>({verifySchema:async()=>[]}),features:[]}")
  expect(await run(["check", "-c", "ok.ts"], local)).toBe(0)
  expect(stdout).toContain("passed verification")
  writeFileSync(join(output, "memory.ts"), "export default {database:()=>({}),features:[]}")
  expect(await run(["check", "-c", "memory.ts"], local)).toBe(1)
  expect(stderr).toContain("cannot check")
  expect(await run(["check", "-o", "schema.ts"], local)).toBe(1)
})
