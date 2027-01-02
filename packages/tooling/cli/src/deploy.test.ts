import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { it, expect } from "vite-plus/test"
import { run } from "./cli"

it("previews a named app with no database access, config edits or live deploy fallback", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "deployment-"))
  try {
    writeFileSync(
      join(cwd, "better-apps.config.ts"),
      `export const app={deployment:{
     config:{features:[],database(){throw new Error("unexpected connection")}},
     async inspect(environment){const plan=this.plan(environment);return {...plan,account:"selected",resources:[{...plan.resources[0],action:"blocked",reason:"Name conflict"}]}},
     plan(environment){return {project:"invoices",environment,database:{mode:"managed",engine:"postgres",adapter:"drizzle"},features:[],provider:"Azure",region:"australiaeast",resources:[{mode:"managed",name:"invoices-store",service:"Storage",purpose:"Files"}]}}
   }}`
    )
    let out = "",
      err = ""
    const context = {
      cwd,
      stdout: (text: string) => {
        out += text
      },
      stderr: (text: string) => {
        err += text
      }
    }
    expect(await run(["deploy", "--plan"], context)).toBe(0)
    expect(out).toContain("invoices (development)")
    expect(out).toContain("invoices-store")
    expect(out).toContain("Managed database: postgres (drizzle)")
    expect(out).toContain("Core events v1")
    expect(out).toContain("Core events v2")
    out = ""
    expect(await run(["deploy", "--env", "production", "--plan", "--json"], context)).toBe(0)
    expect(JSON.parse(out)).toMatchObject({ provider: "Azure", environment: "production" })
    expect(JSON.parse(out).featureMigrations).toEqual([
      { feature: "$core", version: 1, checksum: expect.stringMatching(/^[a-f0-9]{64}$/) },
      { feature: "$core", version: 2, checksum: expect.stringMatching(/^[a-f0-9]{64}$/) }
    ])
    out = ""
    expect(await run(["deploy", "--plan", "--live"], context)).toBe(1)
    expect(out).toContain("Name conflict")
    expect(out).toContain("Account: selected")
    expect(await run(["deploy"], context)).toBe(1)
    expect(err).toContain("--plan")
    expect(await run(["deploy", "--plan", "--output", "x"], context)).toBe(1)
    expect(await run(["generate", "--plan"], context)).toBe(1)
    expect(readdirSync(cwd)).toEqual(["better-apps.config.ts"])
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

it("requires a live plan and approval before handing the config and reviewed migrations to the provider", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "deploy-"))
  const configPath = join(cwd, "better-apps.config.ts")
  const receipt = join(cwd, "receipt.json")
  try {
    writeFileSync(
      configPath,
      `import {writeFileSync} from "node:fs"
    export const app={deployment:{
      config:{features:[],database(){}},
      plan(){throw new Error("requires live inspection")},
      async inspect(environment){return {environment,database:environment==="external"?{mode:"external"}:{mode:"managed",engine:"postgres",adapter:"kysely"},provider:"Azure",account:"selected",region:"australiaeast",project:"invoices",features:[],resources:[{mode:"managed",name:"db",service:"PostgreSQL",purpose:"Data",action:environment==="conflict"?"blocked":"reuse"}]}},
      async apply(request){writeFileSync(${JSON.stringify(receipt)},JSON.stringify(request))}
    }}`
    )
    const context = { cwd, stdout: () => undefined, stderr: () => undefined }
    for (const args of [
      ["--plan", "--yes"],
      ["--live", "--yes"],
      ["--yes", "--env", "conflict"],
      ["--yes", "--env", "external", "--migrations", "sql"]
    ]) {
      expect(await run(["deploy", ...args], context)).toBe(1)
    }
    expect(await run(["deploy"], { ...context, confirm: async () => false })).toBe(1)
    expect(readdirSync(cwd)).toEqual(["better-apps.config.ts"])
    expect(
      await run(["deploy", "--env", "sandbox"], {
        ...context,
        confirm: async (question) => question.includes("selected")
      })
    ).toBe(0)
    expect(JSON.parse(readFileSync(receipt, "utf8"))).toMatchObject({
      configPath,
      featureMigrations: [
        expect.objectContaining({ feature: "$core", version: 1 }),
        expect.objectContaining({ feature: "$core", version: 2 })
      ],
      plan: { account: "selected", environment: "sandbox" }
    })
    expect(JSON.parse(readFileSync(receipt, "utf8"))).not.toHaveProperty("migrations")
    expect(await run(["deploy", "--yes", "--migrations", "sql"], context)).toBe(0)
    expect(JSON.parse(readFileSync(receipt, "utf8"))).toMatchObject({
      migrations: join(cwd, "sql"),
      plan: { environment: "development" }
    })
    expect(await run(["deploy", "--env", "external", "--yes"], context)).toBe(0)
    const external = JSON.parse(readFileSync(receipt, "utf8"))
    expect(external.plan.database).toEqual({ mode: "external" })
    expect(external).not.toHaveProperty("migrations")
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
