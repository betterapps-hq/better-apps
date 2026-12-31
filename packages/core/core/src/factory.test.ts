import { expect, it, vi } from "vite-plus/test"
import { createDriver } from "../../../adapters/database-memory/src/driver.js"
import { runAdapterTests, adapterTestSchema as schema } from "../../../tooling/adapter-test/src/index.js"
import { createAdapterFactory, type JoinOption, type DatabaseSchema } from "./adapter.js"

const config = {
  id: "test",
  options: {},
  getLimits: () => ({ queriesPerRequest: 1000 }),
  supportsArrays: false,
  supportsJSON: true,
  generateId: () => crypto.randomUUID()
}
function open(tables: DatabaseSchema = schema) {
  const driver = createDriver(tables)
  const db = createAdapterFactory(config, driver)({ schema: tables })
  return { db, driver }
}

runAdapterTests(it, () => open().db)

it("loads simultaneous unique and collection joins by their mapped column names", async () => {
  const { db } = open({
    person: { modelName: "people", fields: { name: { type: "string" } } },
    profile: {
      modelName: "profiles",
      fields: {
        owner: { type: "string", fieldName: "personId", unique: true, references: { model: "person", field: "id" } }
      }
    },
    post: {
      modelName: "posts",
      fields: {
        author: { type: "string", fieldName: "authorId", required: false, references: { model: "person", field: "id" } }
      }
    }
  })
  await db.createMany({
    model: "person",
    data: [
      { id: "a", name: "Ada" },
      { id: "b", name: "Ben" }
    ]
  })
  await db.create({ model: "profile", data: { id: "p", owner: "a" } })
  await db.createMany({ model: "post", data: [{ id: "x", author: "a" }, { id: "y" }] })
  expect(
    await db.findMany({
      model: "person",
      select: ["name"],
      sortBy: { field: "name", direction: "asc" },
      join: { profile: true, post: true }
    })
  ).toEqual([
    { name: "Ada", profile: { id: "p", owner: "a" }, post: [{ id: "x", author: "a" }] },
    { name: "Ben", profile: null, post: [] }
  ])
  expect(
    await db.findOne({ model: "post", where: [{ field: "id", value: "y" }], select: ["id"], join: { person: true } })
  ).toEqual({ id: "y", person: null })
})

it("batches join keys across parents and never issues a query for an empty page", async () => {
  const { db, driver } = open()
  const find = vi.spyOn(driver, "findMany")
  const input = { model: "comment", join: { reaction: true } }
  expect(await db.findMany(input)).toEqual([])
  expect(find).toHaveBeenCalledTimes(1)
  await db.createMany({
    model: "comment",
    data: Array.from({ length: 501 }, (_, i) => ({ id: String(i), subjectId: "s", body: "x" }))
  })
  find.mockClear()
  const rows = await db.findMany(input)
  expect(rows).toHaveLength(501)
  expect(find).toHaveBeenCalledTimes(3)
})
it("rejects ambiguous relationships and invalid join limits before reading", async () => {
  const { db, driver } = open({
    ...schema,
    dual: {
      modelName: "dual",
      fields: { a: schema.reaction!.fields.commentId!, b: schema.reaction!.fields.commentId! }
    }
  })
  const read = vi.spyOn(driver, "findMany")
  const invalid: JoinOption[] = [{ dual: true }, { comment: true }, { unknown: true }, { reaction: { limit: -1 } }]
  for (const join of invalid) {
    await expect(db.findMany({ model: "comment", join })).rejects.toThrow(/reference|join/i)
  }
  expect(read).not.toHaveBeenCalled()
})
it("validates cursor fields, projections and guards before updates", async () => {
  const { db } = open(),
    model = "comment"
  expect(db.limits?.queriesPerRequest).toBe(1000)
  await expect(db.findMany({ model, after: {} })).rejects.toThrow(/sort/)
  await expect(db.findMany({ model, sortBy: { field: "id", direction: "asc" }, after: {} })).rejects.toThrow(/cursor/)
  await expect(db.update({ model, where: [], update: {} })).rejects.toThrow(/condition/)
  await expect(
    db.incrementOne({ model, where: [{ field: "id", value: "x" }], increment: { body: 1 } })
  ).rejects.toThrow(/number/)
  await expect(db.findMany({ model, select: ["unknown"] })).rejects.toThrow(/unknown/)
  await expect(db.create({ model, data: { missing: 1 } })).rejects.toThrow(/missing/)
  await expect(db.findMany({ model: "unknown" })).rejects.toThrow(/unknown/)
  await expect(db.findMany({ model, where: [{ field: "body", matches: [] }] })).rejects.toThrow(/reference/)
  await expect(
    db.findMany({ model, where: [{ field: "metadata", path: "k", operator: "in", value: 1 }] })
  ).rejects.toThrow(/list/)
  await expect(db.findMany({ model, where: [{ field: "body", path: "k", value: "v" }] })).rejects.toThrow(/json/)
  await expect(db.findMany({ model, where: [{ field: "body", operator: "in", value: 1 }] })).rejects.toThrow(/list/)
  expect(await db.batch([])).toEqual([])
  expect(await db.findMany({ model, matchAny: [] })).toEqual([])
  expect(await db.createMany({ model, data: [] })).toEqual([])
})
