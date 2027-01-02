import { createHash } from "node:crypto"
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { createBetterApps, localIdentity, type DeploymentPlan } from "better-apps"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { app as comments } from "../test/comments.config.js"
import { app } from "../test/invoices.config.js"
import { accountFor, cli, type Command } from "./cli.js"
import { controls, deploy } from "./controls.js"
import { cloudflare } from "./index.js"
import { inspect, metadata, ownership, resource } from "./inspect.js"
import { applyMigrations, stageMigrations } from "./migrations.js"
import { configuration } from "./package.js"

const account = "a".repeat(32)
const full = app.deployment.plan("test")
const minimal = comments.deployment.plan("test")
const roots: string[] = []
async function scratch() {
  const root = await mkdtemp(join(tmpdir(), "cloudflare-test-"))
  roots.push(root)
  return root
}
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function inventory(
  plan: DeploymentPlan,
  options: {
    owner?: string
    lost?: boolean
    foreign?: boolean
    missingSecret?: boolean
    missingWorker?: boolean
    split?: boolean
  } = {}
): Command {
  const worker = resource(plan, "app").name
  const database = resource(plan, "database").name
  const bucket = plan.resources.find((r) => r.key === "storage")?.name
  const state = {
    ...ownership(plan, plan.database.mode === "managed" ? "db" : undefined),
    ...(options.owner ? { owner: options.owner } : {})
  }
  return async (args) => {
    switch (args.slice(0, 2).join(" ")) {
      case "workers scripts":
        return options.missingWorker ? [] : [{ script_name: worker }]
      case "workers deployments":
        return { deployments: [{ versions: [{ percentage: options.split ? 10 : 100, version_id: "release" }] }] }
      case "workers versions":
        return {
          bindings: [
            { name: metadata, type: "plain_text", text: JSON.stringify(state) },
            { name: "DB", type: "d1", id: options.foreign ? "other" : "db" },
            { name: "FILES", bucket_name: bucket },
            { name: "COLLABORATION_ROOM", type: "durable_object_namespace" },
            ...(options.missingSecret ? [] : [{ name: "BETTER_APPS_ROOM_KEY", type: "secret_text" }]),
            ...(options.missingSecret ? [] : [{ name: "BETTER_APPS_WEBHOOK_KEY", type: "secret_text" }])
          ]
        }
      case "d1 list":
        return options.lost ? [] : [{ name: database, uuid: "db" }]
      case "r2 buckets":
        return { buckets: options.lost ? [] : [{ name: bucket }] }
      default:
        throw new Error("Unexpected cloud call")
    }
  }
}
it("requires an unambiguous account and never trusts a missing or split Worker", async () => {
  const who = async () => ({ authenticated: true, accounts: [{ id: account }, { id: "b".repeat(32) }] })
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", undefined)
  await expect(accountFor(undefined, who)).rejects.toThrow("accountId")
  expect(await accountFor(account, who)).toBe(account)
  await expect(inspect(minimal, account, inventory(minimal, { split: true }))).rejects.toThrow("traffic split")
  await expect(inspect(minimal, account, async () => null)).rejects.toThrow("incomplete")
  expect(() => resource(minimal, "unknown")).toThrow("missing")
  const conflict = await inspect(minimal, account, inventory(minimal, { owner: "other", foreign: true }))
  expect(conflict.plan.resources.filter((r) => r.action === "blocked").map((r) => r.key)).toEqual(["app", "database"])
  const orphan = await inspect(minimal, account, inventory(minimal, { missingWorker: true }))
  expect(resource(orphan.plan, "database").action).toBe("blocked")
})
it("checks the actual bindings and preserves durable state and secrets", async () => {
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "fixture-token")
  vi.stubEnv("CLOUDFLARE_ZONE", "example.org")
  vi.stubEnv("CLOUDFLARE_ZONE_ID", account)
  vi.stubEnv("CLOUDFLARE_CNAME_TARGET", "customers.example.org")
  const live = await inspect(full, account, inventory(full))
  expect(live.plan.resources.every((r) => r.action === "external" || r.action === "reuse")).toBe(true)
  expect(JSON.stringify(live)).not.toContain("fixture-token")
  const config = configuration(live.plan, live.databaseId)
  expect(config.env.COLLABORATION_ROOM).toMatchObject({ exportName: "CollaborationRoom" })
  expect(config.exports?.CollaborationRoom.storage).toBe("sqlite")
  expect(config.triggers).toHaveLength(2)
  expect(JSON.stringify(config)).not.toContain("fixture-token")
  vi.stubEnv("CLOUDFLARE_API_TOKEN", undefined)
  vi.stubEnv("CLOUDFLARE_ZONE", undefined)
  const lost = await inspect(full, account, inventory(full, { lost: true, missingSecret: true }))
  expect(lost.plan.resources.filter((r) => r.action === "blocked").map((r) => r.key)).toEqual([
    "database",
    "storage",
    "roomKey",
    "webhookKey",
    "hostnames",
    "token"
  ])
  const reduced = await inspect(minimal, account, inventory(full))
  expect(resource(reduced.plan, "app").action).toBe("blocked")
  const external = createBetterApps({
    name: "better-invoices",
    identity: localIdentity(),
    provider: cloudflare(),
    features: [],
    database: () => {
      throw new Error("must stay offline")
    }
  }).deployment.plan("test")
  expect(resource((await inspect(external, account, inventory(minimal))).plan, "database").action).toBe("blocked")
})
it("rejects feature migrations on external databases before contacting Cloudflare", async () => {
  const command = vi.fn<Command>()
  await expect(
    deploy(
      {
        configPath: "app.ts",
        cliPath: "cli.js",
        plan: { ...minimal, database: { mode: "external" } },
        featureMigrations: [{ feature: "notes", version: 1, sql: "SELECT 1", checksum: "" }]
      },
      command
    )
  ).rejects.toThrow("external database")
  expect(command).not.toHaveBeenCalled()
})

function migrationCommand(database: DatabaseSync): Command {
  return async (args, cwd) => {
    if (args[1] === "query") {
      return [{ success: true, results: database.prepare(args[4]!).all() }]
    }
    const dir = args[5] === "migrations" ? "migrations" : "features"
    const table = dir === "migrations" ? "better_apps_migrations" : "better_apps_feature_migrations"
    expect(args).toEqual(["d1", "migrations", "apply", "db", "--dir", dir, "--table", table])
    database.exec(`CREATE TABLE IF NOT EXISTS ${table}(id INTEGER PRIMARY KEY, name TEXT UNIQUE)`)
    const folder = join(cwd!, dir)
    for (const name of (await readdir(folder)).sort()) {
      if (database.prepare(`SELECT id FROM ${table} WHERE name=?`).get(name)) {
        continue
      }
      database.exec(await readFile(join(folder, name), "utf8"))
      database.prepare(`INSERT INTO ${table}(name) VALUES (?)`).run(name)
    }
  }
}

it.each([false, true])("keeps queued D1 retries when the app already added retry_for: %s", async (adopt) => {
  const database = new DatabaseSync(":memory:")
  const command = migrationCommand(database)
  const source = await scratch()
  const initial = 'CREATE TABLE IF NOT EXISTS "btap_event" ("id" text PRIMARY KEY);'
  const upgrade = 'ALTER TABLE "btap_event" ADD COLUMN "retry_for" text;'
  const features = [initial, upgrade].map((sql, i) => ({
    feature: "$core",
    version: i + 1,
    sql,
    checksum: createHash("sha256").update(sql).digest("hex")
  }))
  await writeFile(join(source, "001_initial.sql"), initial + " INSERT INTO btap_event VALUES ('queued');")
  if (adopt) {
    await writeFile(
      join(source, "002_retry.sql"),
      "ALTER TABLE btap_event ADD retry_for text; UPDATE btap_event SET retry_for = '[\"email:on\"]';"
    )
  }
  try {
    for (let i = 0; i < 2; i += 1) {
      const directory = await scratch()
      const files = await stageMigrations(source, directory, features)
      await applyMigrations(command, "db", directory, files, features)
    }
    expect(database.prepare("SELECT id, retry_for FROM btap_event").all()).toEqual([
      { id: "queued", retry_for: adopt ? '["email:on"]' : null }
    ])
    expect(database.prepare("SELECT name FROM better_apps_feature_migrations").all()).toHaveLength(2)
  } finally {
    database.close()
  }
})

it("stages feature SQL without app files and preserves D1 data when a feature returns", async () => {
  const database = new DatabaseSync(":memory:")
  const command = migrationCommand(database)
  async function deploy(...versions: string[]) {
    const directory = await scratch()
    const features = ["CREATE TABLE events (id TEXT)", ...versions].map((sql, i) => ({
      feature: i === 0 ? "$core" : "notes",
      version: i || 1,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex")
    }))
    const files = await stageMigrations(undefined, directory, features)
    await applyMigrations(command, "db", directory, files, features)
  }
  try {
    const initial = "CREATE TABLE notes (id INTEGER PRIMARY KEY)"
    await deploy(initial)
    database.exec("INSERT INTO notes VALUES (1)")
    await deploy()
    await deploy(initial, "ALTER TABLE notes ADD COLUMN name TEXT DEFAULT 'saved'")
    expect(database.prepare("SELECT * FROM notes").get()).toEqual({ id: 1, name: "saved" })
    await expect(deploy("DROP TABLE notes")).rejects.toThrow("original migrations")
  } finally {
    database.close()
  }
})

it("rejects edited, unordered, missing or partially applied migrations", async () => {
  const root = await scratch()
  const sql = join(root, "sql")
  await mkdir(sql)
  await expect(stageMigrations(undefined, root)).rejects.toThrow("directory")
  await expect(stageMigrations(sql, root)).rejects.toThrow("initial")
  await writeFile(join(sql, "002_second.sql"), "")
  await expect(stageMigrations(sql, await scratch())).rejects.toThrow("Add SQL")
  await writeFile(join(sql, "002_second.sql"), "select 1;")
  await writeFile(join(sql, "002_repeat.sql"), "select 2;")
  await expect(stageMigrations(sql, await scratch())).rejects.toThrow("numbered")
  await expect(
    applyMigrations(async () => [{ success: true, results: [{ name: "changed" }] }], "db", root, ["a"])
  ).rejects.toThrow("Restore")
  await expect(applyMigrations(async () => [{ success: true, results: [] }], "db", root, ["a"])).rejects.toThrow(
    "not apply"
  )
  await expect(applyMigrations(async () => [], "db", root, ["a"])).rejects.toThrow("history")
})
it("bundles the actual app, validates it with cf and rechecks ownership before publishing", async () => {
  const migrations = await scratch()
  await writeFile(join(migrations, "001_initial.sql"), "CREATE TABLE notes (id TEXT PRIMARY KEY)")
  const calls: string[] = []
  const name = resource(full, "app").name
  let history: string[] = []
  let source = ""
  let key = ""
  let roomKey = ""
  const command: Command = async (args, cwd) => {
    calls.push(args.slice(0, 2).join(" "))
    switch (calls.at(-1)) {
      case "auth whoami":
        return { authenticated: true, accounts: [{ id: account }] }
      case "workers scripts":
      case "d1 list":
      case "r2 buckets":
        return []
      case "d1 create":
        return { uuid: "11111111-1111-1111-1111-111111111111" }
      case "d1 query":
        return [{ success: true, results: history.map((name) => ({ name })) }]
      case "d1 migrations":
        history = await readdir(join(cwd!, "migrations"))
        return null
      case "deploy --prebuilt": {
        const secret = JSON.parse(await readFile(join(cwd!, "secrets.json"), "utf8"))
        roomKey = secret.BETTER_APPS_ROOM_KEY
        key = secret.BETTER_APPS_WEBHOOK_KEY
        if (args.includes("--dry-run")) {
          await cli()(args, cwd)
        }
        source = await readFile(join(cwd!, ".cloudflare/output/v1/workers/default/bundle/index.mjs"), "utf8")
        return null
      }
      case "workers get":
        return { subdomain: { enabled: true, url: "https://" + name + ".test.workers.dev" } }
      default:
        throw new Error("Unexpected command")
    }
  }
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "fixture-token")
  vi.stubEnv("CLOUDFLARE_ZONE", "example.org")
  vi.stubEnv("CLOUDFLARE_ZONE_ID", account)
  vi.stubEnv("CLOUDFLARE_CNAME_TARGET", "customers.example.org")
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", undefined)
  const provider = controls({}, () => command)
  const plan = await provider.inspect(full)
  const request = { plan, configPath: resolve("test/invoices.config.ts"), migrations, cliPath: "" }
  await expect(provider.apply({ ...request, plan: full })).rejects.toThrow("live")
  const output = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
  await provider.apply(request)
  expect(key).toHaveLength(64)
  expect(roomKey).toMatch(/^[a-f0-9]{64}$/)
  expect(source).not.toContain(roomKey)
  expect(source).not.toContain("fixture-token")
  expect(source).not.toContain("node:child_process")
  expect(output).toHaveBeenCalledWith(expect.stringContaining(".workers.dev"))
  expect(calls.indexOf("deploy --prebuilt")).toBeLessThan(calls.indexOf("d1 create"))
  expect(calls.indexOf("d1 migrations")).toBeLessThan(calls.lastIndexOf("deploy --prebuilt"))
  await expect(provider.apply(request)).rejects.toThrow("live")
})
