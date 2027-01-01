import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { it, expect } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { measureAdapter } from "../../../tooling/adapter-test/test/performance.js"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
import { registerBenchmark } from "../../../tooling/adapter-test/test/selection.js"
import { memoryAdapter } from "./index.js"

if (fullRun) {
  featureCase("memory", () => memoryAdapter()({ schema: featureSchema }))
}
const open = () => memoryAdapter()({ schema })
runAdapterTests(it, open)
outputTransformTests(it, (tables) => memoryAdapter()({ schema: tables }))
relationTests(() => memoryAdapter()({ schema: relationSchema }))
it("uses the supplied generator on create and preserves its id on reread", async () => {
  const db = memoryAdapter({ generateId: () => "fixed" })({ schema })
  const model = "comment"
  const row = await db.create({ model, data: { subjectId: "s", body: "x" } })
  expect(row.id).toBe("fixed")
  expect(await db.findOne({ model, where: [{ field: "id", value: "fixed" }] })).toEqual(row)
})
it("keeps the first row per timestamp across cursor pages", async () => {
  const db = open()
  const model = "comment"
  await db.createMany({
    model,
    data: ["a", "b", "c"].map((id) => ({
      id,
      body: id,
      subjectId: "s",
      createdAt: new Date(id === "c" ? 1000 : 0)
    }))
  })
  const query = { model, distinct: "createdAt", sortBy: { field: "id", direction: "desc" as const }, select: ["id"] }
  expect(await db.findMany(query)).toEqual([{ id: "c" }, { id: "b" }])
  expect(await db.findMany({ ...query, after: { id: "b" } })).toEqual([])
})
registerBenchmark(() => {
  it("measures the shared workload", async () => {
    expect(await measureAdapter(open(), "memory")).toEqual({ parents: 2000, children: 8000 })
  }, 180000)
})
// Better Auth's memory isolation cases adapted to our atomic batch API.
it.each([true, false])("isolates an in-flight batch from concurrent writes (rollback: %s)", async (rollback) => {
  function signal() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { resolve, promise }
  }
  const entered = signal()
  const resume = signal()
  const db = memoryAdapter()({
    schema: {
      item: {
        modelName: "item",
        fields: {
          value: {
            type: "number",
            transform: {
              input: async (value) => {
                if (value === 2) {
                  entered.resolve()
                  await resume.promise
                }
                return value
              }
            }
          }
        }
      }
    }
  })
  const model = "item"
  const where = [{ field: "id", value: "first" }]
  await db.create({ model, data: { id: "first", value: 0 } })
  const pending = db.batch([
    { type: "incrementOne", model, where, increment: { value: 1 } },
    { type: "create", model, data: { id: rollback ? "first" : "last", value: 2 } }
  ])
  await entered.promise
  try {
    expect(await db.findOne({ model, where })).toEqual({ id: "first", value: 0 })
    await db.incrementOne({ model, where, increment: { value: 10 } })
    await db.create({ model, data: { id: "other", value: 3 } })
  } finally {
    resume.resolve()
  }
  const failure = await pending.then(
    () => undefined,
    (error: unknown) => error
  )
  expect(failure).toEqual(rollback ? new Error('Duplicate id in "item".') : undefined)
  expect(await db.findOne({ model, where })).toEqual({ id: "first", value: rollback ? 10 : 11 })
  expect(await db.findOne({ model, where: [{ field: "id", value: "other" }] })).toEqual({ id: "other", value: 3 })
  expect(await db.count({ model })).toBe(rollback ? 2 : 3)
})

it("isolates instances and never exposes stored objects to a caller", async () => {
  const db = open(),
    model = "comment"
  const metadata = { name: "test" }
  const row = await db.create<{ metadata: typeof metadata }>({
    model,
    data: { id: "x", body: "hi", subjectId: "s", metadata }
  })
  metadata.name = "in"
  row.metadata.name = "out"
  expect((await db.findOne({ model, where: [] }))?.metadata).toEqual({ name: "test" })
  expect(await open().count({ model })).toBe(0)
})
it("rejects missing references and duplicate compound keys", async () => {
  const db = open(),
    model = "reaction",
    data = { commentId: "a", emoji: "up", place: 1 }
  await expect(db.create({ model, data })).rejects.toThrow(/reference/)
  await db.create({ model: "comment", data: { id: "a", subjectId: "s", body: "abc" } })
  await db.create({ model, data })
  await expect(db.create({ model, data })).rejects.toThrow(/Duplicate/)
  expect(await db.count({ model })).toBe(1)
})
it("filters in memory with dates, lists and literal string patterns", async () => {
  const db = open(),
    model = "comment"
  await db.createMany({
    model,
    data: ["Beta", "Alpha", "Gamma"].map((body, i) => ({ id: String(i), body, score: i, subjectId: "s" }))
  })
  const filter = async (operator: import("@better-apps/core").WhereOperator, value: string | string[]) =>
    db.count({ model, where: [{ field: "body", operator, mode: "insensitive", value }] })
  expect(await filter("in", ["beta", "gamma"])).toBe(2)
  expect(await filter("not_in", ["alpha"])).toBe(2)
  expect(await filter("starts_with", "g")).toBe(1)
  expect(await filter("ends_with", "ta")).toBe(1)
  expect(await filter("lt", "b")).toBe(1)
  expect(await filter("gt", "b")).toBe(2)
  expect(await filter("gte", "beta")).toBe(2)
  expect(await filter("lte", "beta")).toBe(2)
  expect(await filter("ne", "gamma")).toBe(2)
  expect(
    await db.updateMany({
      model,
      where: [{ field: "createdAt", operator: "gt", value: new Date(0) }],
      update: { score: 5 }
    })
  ).toBe(3)
  expect(await db.deleteMany({ model, where: [{ field: "score", value: 5 }] })).toBe(3)
})

it("seeks both directions and discards the index only for committed changes", async () => {
  const db = open(),
    model = "comment"
  const entry = (id: string) => ({ id, subjectId: "s", body: id })
  await db.createMany({ model, data: ["e", "b", "a", "d"].map(entry) })
  const page = async (direction: "asc" | "desc", id: string, offset = 0) =>
    (
      await db.findMany({ model, sortBy: { field: "id", direction }, after: { id }, offset, limit: 2, select: ["id"] })
    ).map((row) => row.id)
  expect(await page("asc", "c")).toEqual(["d", "e"])
  expect(await page("desc", "e", 1)).toEqual(["b", "a"])
  expect(await page("desc", "a")).toEqual([])
  await expect(
    db.batch([
      { type: "create", model, data: entry("c") },
      { type: "create", model, data: entry("b") }
    ])
  ).rejects.toThrow(/Duplicate/)
  expect(await page("asc", "b")).toEqual(["d", "e"])
  await db.create({ model, data: entry("c") })
  expect(await page("asc", "b")).toEqual(["c", "d"])
  await db.deleteMany({ model, where: [{ field: "id", value: "c" }] })
  expect(await page("desc", "d")).toEqual(["b", "a"])
})

it("keeps reference lookups in insertion order across moves and cascades", async () => {
  const db = open(),
    model = "reaction"
  await db.createMany({ model: "comment", data: ["a", "b"].map((id) => ({ id, body: id, subjectId: "s" })) })
  await db.createMany({
    model,
    data: ["a", "b", "a"].map((commentId, i) => ({ id: String(i), emoji: "x", commentId, place: i }))
  })
  const related = async (value: string[]) =>
    (await db.findMany({ model, where: [{ field: "commentId", operator: "in", value }] })).map((row) => row.id)
  expect(await related(["b", "a", "b"])).toEqual(["0", "1", "2"])
  await db.update({ model, where: [{ field: "id", value: "0" }], update: { commentId: "b" } })
  expect(await related(["b"])).toEqual(["0", "1"])
  await db.deleteMany({ model: "comment", where: [{ field: "id", value: "b" }] })
  expect(await related(["b", "a"])).toEqual(["2"])
})
