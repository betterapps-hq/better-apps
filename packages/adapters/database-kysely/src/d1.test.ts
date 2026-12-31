import { adapterTestSchema, runAdapterTests } from "@better-apps/adapter-test"
import { generateTables } from "@better-apps/cli"
import { CompiledQuery, Kysely } from "kysely"
import { Miniflare } from "miniflare"
import { beforeAll, afterAll, beforeEach, it, expect } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { d1Adapter, d1Dialect, type D1Binding } from "./index.js"

const schema = fullRun ? featureSchema : adapterTestSchema
let runtime: Miniflare
let binding: D1Binding
const open = () => d1Adapter(binding)({ schema })
beforeAll(async () => {
  runtime = new Miniflare({
    workers: [
      {
        config: {
          name: "adapter",
          compatibilityDate: "2026-12-01",
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } },
          env: { DB: { type: "d1", id: "adapter" } }
        }
      }
    ]
  })
  binding = await runtime.getD1Database("DB")
  const { code } = await generateTables({ database: d1Adapter(binding), tables: schema })
  await binding.batch(
    code!
      .split(";")
      .filter((s) => s.trim())
      .map((s) => binding.prepare(s))
  )
})
if (!fullRun) {
  beforeEach(async () => {
    await binding.batch(["reaction", "comment"].map((t) => binding.prepare("DELETE FROM " + t)))
  })
}
afterAll(async () => runtime.dispose())
if (fullRun) {
  featureCase("kysely-d1", open)
} else {
  runAdapterTests(it, open)
}
it.runIf(process.env.BETTER_APPS_BENCH === "1")(
  "measures the shared workload",
  async () => {
    expect(await measureAdapter(open(), "kysely-d1")).toEqual({ parents: 2000, children: 8000 })
  },
  180000
)
it("batches compiled application writes and rejects interactive transactions", async () => {
  const db = open()
  expect(db.limits?.queriesPerRequest).toBe(1000)
  expect(() => db.withTransaction({})).toThrow(/atomic batch/)
  const client = new Kysely({ dialect: d1Dialect(binding) })
  await expect(client.transaction().execute(async () => true)).rejects.toThrow(/atomic batch/)
  await client.destroy()
  const queries = [CompiledQuery.raw("DELETE FROM comment WHERE id=?", ["a"])]
  const operations = [{ type: "create", model: "comment", data: { id: "b", body: "ok", subjectId: "x" } }] as const
  expect(await db.batchWith({ queries, operations })).toBe(false)
  await db.create({ model: "comment", data: { ...operations[0].data, id: "a" } })
  expect(await db.batchWith({ queries, operations })).toBe(true)
  expect(await db.count({ model: "comment" })).toBe(1)
})
it("keeps large inserts and join filters below the D1 parameter limit", async () => {
  const db = open()
  const data = Array.from({ length: 120 }, (_, i) => ({ id: String(i), body: "ok", subjectId: "x" }))
  const results = await db.batch([{ type: "createMany", model: "comment", data }])
  expect(results).toEqual([120])
  expect(
    await db.findMany({ model: "comment", where: [{ field: "id", operator: "in", value: data.map((r) => r.id) }] })
  ).toHaveLength(120)
})

it("rejects empty and uncompiled conditional batches before applying any writes", async () => {
  const db = open()
  await expect(db.batchWith({ queries: [], operations: [] })).rejects.toThrow(/requires a write/)
  await expect(db.batchWith({ queries: [{}], operations: [] })).rejects.toThrow(/compiled Kysely/)
})
it("exposes D1 tables through Kysely introspection", async () => {
  const client = new Kysely({ dialect: d1Dialect(binding) })
  try {
    const tables = await client.introspection.getTables()
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(["comment", "reaction"]))
  } finally {
    await client.destroy()
  }
})

it("verifies the live schema on D1", async () => {
  expect(await open().verifySchema!()).toEqual([])
})
