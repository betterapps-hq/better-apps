import type { StorageAdapter } from "@better-apps/attachments"
import { generateTables } from "@better-apps/cli"
import { createBetterApps, defineFeature, getFeatureTables, localIdentity } from "better-apps"
import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { Miniflare } from "miniflare"
import { expect, it } from "vite-plus/test"
import { cloudflare } from "./index.js"

const notes = defineFeature({ id: "notes", schema: { note: { fields: { body: { type: "string" } } } } })
const base = { name: "test", identity: localIdentity(), features: [notes] }

it("generates a D1 schema offline, writes with Kysely and reads it back with Drizzle", async () => {
  const offline = createBetterApps({ ...base, provider: cloudflare() }).deployment.config
  const tables = getFeatureTables(offline.features)
  const { code } = await generateTables({ database: offline.database, tables })
  const runtime = new Miniflare({
    workers: [
      {
        config: {
          name: "provider",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } },
          env: { DB: { type: "d1", id: "app" }, FILES: { type: "r2", name: "files" } }
        }
      }
    ]
  })
  try {
    const { DB, FILES } = await runtime.getBindings<{ DB: D1Database; FILES: R2Bucket }>()
    await DB.batch(
      code!
        .split(";")
        .filter((s) => s.trim())
        .map((s) => DB.prepare(s))
    )
    const provider = cloudflare({ bindings: () => ({ DB, FILES }) })
    const writer = createBetterApps({ ...base, provider })
    await writer.db.create({ model: "notes.note", data: { body: "kept" } })
    const schema = {
      btapEvent: sqliteTable("btap_event", { id: text("id") }),
      btapNotesNote: sqliteTable("btap_notes_note", { id: text("id"), body: text("body") })
    }
    const database = { engine: "sqlite", adapter: "drizzle", schema }
    const reader = createBetterApps({ ...base, provider, database })
    expect(reader.deployment.plan("dev").resources).toEqual(writer.deployment.plan("dev").resources)
    expect(await reader.db.findMany({ model: "notes.note" })).toMatchObject([{ body: "kept" }])
    const storage = provider.binding("storage") as StorageAdapter
    await storage.put("note.txt", new TextEncoder().encode("kept"), { size: 4, contentType: "text/plain" })
    expect(await (await FILES.get("note.txt"))?.text()).toBe("kept")
  } finally {
    await runtime.dispose()
  }
})

it("supports Drizzle generation before the Worker and tables exist", async () => {
  const database = { engine: "sqlite", adapter: "drizzle" }
  const { deployment } = createBetterApps({ ...base, provider: cloudflare(), database })
  expect(deployment.config.database({ schema: {} }).id).toBe("drizzle")
  const offline = createBetterApps({ ...base, provider: cloudflare() })
  await expect(offline.db.findMany({ model: "notes.note" })).rejects.toThrow("DB binding")
})

it("uses the Worker adapters and names a missing secret without leaking other values", () => {
  const provider = cloudflare({
    bindings: () => ({
      BETTER_APPS_WEBHOOK_KEY: "x".repeat(32),
      CLOUDFLARE_API_TOKEN: "fixture",
      CLOUDFLARE_ZONE_ID: "a".repeat(32),
      CLOUDFLARE_ZONE: "example.com",
      CLOUDFLARE_CNAME_TARGET: "customers.example.com"
    })
  })
  expect(provider.binding("rooms")).toHaveProperty("createRooms")
  expect(provider.binding("webhookKey")).toBe("x".repeat(32))
  expect(provider.binding("dns")).toHaveProperty("resolve")
  expect(provider.binding("hostnames")).toHaveProperty("create")
  expect(() => cloudflare().binding("hostnames")).toThrow("CLOUDFLARE_API_TOKEN")
})
