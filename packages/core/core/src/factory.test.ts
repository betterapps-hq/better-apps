import { describe, expect, it, vi } from "vite-plus/test"
import { createDriver } from "../../../adapters/database-memory/src/driver.js"
import { runAdapterTests, adapterTestSchema as schema } from "../../../tooling/adapter-test/src/index.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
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
outputTransformTests(it, (tables) => open(tables).db)

// Better Auth factory regressions. The public adapter uses logical names even when another model owns the physical name.
it("resolves a mapped table whose name is another model's logical key", async () => {
  const { db } = open({
    person: { modelName: "account", fields: { name: { type: "string", fieldName: "display" } } },
    account: { modelName: "identity", fields: { name: { type: "string" } } },
    token: {
      modelName: "tokens",
      fields: { holder: { type: "string", fieldName: "ownerId", references: { model: "person", field: "id" } } }
    }
  })
  await db.create({ model: "person", data: { id: "one", name: "Ada" } })
  await db.create({ model: "account", data: { id: "one", name: "Other" } })
  await db.create({ model: "token", data: { id: "t", holder: "one" } })
  expect(
    await db.findOne({ model: "token", where: [{ field: "holder", value: "one" }], join: { person: true } })
  ).toEqual({ id: "t", holder: "one", person: { id: "one", name: "Ada" } })
  expect(await db.findOne({ model: "person", where: [{ field: "name", value: "Ada" }] })).toEqual({
    id: "one",
    name: "Ada"
  })
})
it("prefers logical field names over another field's mapped column and rejects unknown selections", async () => {
  const { db } = open({
    item: {
      modelName: "items",
      fields: { name: { type: "string", fieldName: "label" }, label: { type: "string", fieldName: "caption" } }
    }
  })
  await db.create({ model: "item", data: { id: "x", name: "Ada", label: "Owner" } })
  const query = { model: "item", where: [{ field: "id", value: "x" }] }
  expect(await db.findOne({ ...query, select: ["label"] })).toEqual({ label: "Owner" })
  expect(await db.findMany({ ...query, select: ["caption", "label"] })).toEqual([{ label: "Owner" }])
  await expect(db.findOne({ ...query, select: ["missing"] })).rejects.toThrow('no "missing" field')
})
it("never backfills defaults on reads or transforms unselected values", async () => {
  const fallback = vi.fn<() => string>(() => "new")
  const transform = vi.fn<() => string>(() => "transformed")
  const { db, driver } = open({
    item: {
      modelName: "items",
      fields: {
        fixed: { type: "string", required: false, defaultValue: "fixed" },
        dynamic: { type: "string", required: false, defaultValue: fallback },
        secret: { type: "string", fieldName: "token", transform: { output: transform } }
      }
    }
  })
  await driver.create({ table: "items", data: { id: "x", fixed: null, dynamic: null, token: "private" } })
  // A driver may overfetch. The factory must still omit the unselected field and skip its transform.
  const raw = { id: "x", fixed: null, dynamic: null, token: "private" }
  vi.spyOn(driver, "findOne").mockResolvedValueOnce(raw)
  vi.spyOn(driver, "findMany").mockResolvedValueOnce([raw])
  const input = { model: "item", where: [{ field: "id", value: "x" }], select: ["fixed", "dynamic"] }
  expect(await db.findOne(input)).toEqual({ fixed: null, dynamic: null })
  expect(await db.findMany(input)).toEqual([{ fixed: null, dynamic: null }])
  expect(fallback).not.toHaveBeenCalled()
  expect(transform).not.toHaveBeenCalled()
  expect(await db.findOne({ ...input, select: ["secret"] })).toEqual({ secret: "transformed" })
})
it("maps guard, increment, set and consumed fields in both directions", async () => {
  const { db, driver } = open({
    item: {
      modelName: "items",
      fields: { score: { type: "number", fieldName: "points" }, status: { type: "string", fieldName: "state" } }
    }
  })
  await driver.create({ table: "items", data: { id: "x", points: 2, state: "pending" } })
  const model = "item"
  const request = {
    model,
    where: [{ field: "status", value: "pending" }],
    increment: { score: -1 },
    set: { status: "used" }
  }
  const expected = { id: "x", score: 1, status: "used" }
  expect(await db.incrementOne(request)).toEqual(expected)
  expect(await db.incrementOne(request)).toBeNull()
  expect(await db.consumeOne({ model, where: [{ field: "status", value: "used" }] })).toEqual(expected)
  expect(await db.count({ model })).toBe(0)
})
it("rejects inherited and unknown secondary predicates before a write", async () => {
  const { db, driver } = open()
  const update = vi.spyOn(driver, "updateMany")
  for (const field of ["missing", "toString", "constructor", "__proto__"]) {
    await expect(
      db.updateMany({
        model: "comment",
        where: [
          { field: "id", value: "a" },
          { field, value: "x" }
        ],
        update: { score: 1 }
      })
    ).rejects.toThrow(/field/)
  }
  expect(update).not.toHaveBeenCalled()
})
it("propagates failed guarded writes instead of reporting a miss", async () => {
  const { db, driver } = open()
  const target = { model: "comment", where: [{ field: "id", value: "a" }] }
  const error = new Error("driver unavailable")
  vi.spyOn(driver, "incrementOne").mockRejectedValue(error)
  vi.spyOn(driver, "consumeOne").mockRejectedValue(error)
  await expect(db.incrementOne({ ...target, increment: { score: 1 } })).rejects.toBe(error)
  await expect(db.consumeOne(target)).rejects.toBe(error)
})
// Adapted from Better Auth's factory regressions in commit 2b9aaa7 (see the adapter audit).
describe("conflicting counter writes", () => {
  const target = { model: "verification", where: [{ field: "id", value: "token" }] }
  function setup() {
    return open({
      verification: {
        modelName: "verification",
        fields: {
          attempts: { type: "number", fieldName: "attempt_count", onUpdate: () => 0 },
          value: { type: "string" }
        }
      }
    })
  }

  it.each(["attempts", "attempt_count"])("rejects incrementing and setting %s before writing", async (field) => {
    const { db, driver } = setup()
    const write = vi.spyOn(driver, "incrementOne")
    await expect(db.incrementOne({ ...target, increment: { [field]: 1 }, set: { attempts: 5 } })).rejects.toThrow(
      `cannot both increment and set "${field}"`
    )
    expect(write).not.toHaveBeenCalled()
  })

  it("increments a field whose onUpdate value would set the same column", async () => {
    const { db, driver } = setup()
    await db.create({ model: target.model, data: { id: "token", attempts: 2, value: "old" } })
    const write = vi.spyOn(driver, "incrementOne")
    const result = await db.incrementOne({
      ...target,
      increment: { attempts: 1 },
      set: { attempts: undefined, value: "next" }
    })
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ increment: { attempt_count: 1 }, set: { value: "next" } })
    )
    expect(result).toEqual({ id: "token", attempts: 3, value: "next" })
  })

  it("rejects a conflicting assignment in either batch before dispatching earlier writes", async () => {
    const { db, driver } = setup()
    const batch = vi.spyOn(driver, "batch")
    const conditional = vi.spyOn(driver, "batchWith")
    const first = { type: "update", ...target, update: { value: "changed" } } as const
    const conflict = { type: "incrementOne", ...target, increment: { attempts: 0 }, set: { attempts: null } } as const
    const operations = [first, conflict]
    await expect(db.batch(operations)).rejects.toThrow(/cannot both increment and set "attempts"/)
    await expect(db.batchWith({ queries: [], operations })).rejects.toThrow(/cannot both increment and set "attempts"/)
    expect(batch).not.toHaveBeenCalled()
    expect(conditional).not.toHaveBeenCalled()
  })
})
it.each([Number.NaN, Infinity, -Infinity])("rejects a non-finite delta of %s before writing", async (delta) => {
  const { db, driver } = open()
  const model = "comment"
  const where = [{ field: "id", value: "a" }]
  await db.create({ model, data: { id: "a", subjectId: "s", body: "Hi", score: 1 } })
  const write = vi.spyOn(driver, "incrementOne")
  await expect(db.incrementOne({ model, where, increment: { score: delta } })).rejects.toThrow(/score.*finite/)
  expect(write).not.toHaveBeenCalled()
  expect((await db.findOne({ model, where }))?.score).toBe(1)
})
it("rejects a set-only transition when a transform removes its only assignment", async () => {
  const { db, driver } = open({
    item: {
      modelName: "item",
      fields: { status: { type: "string", required: false, transform: { input: () => undefined } } }
    }
  })
  await driver.create({ table: "item", data: { id: "a", status: "pending" } })
  const write = vi.spyOn(driver, "incrementOne")
  const where = [{ field: "id", value: "a" }]
  await expect(db.incrementOne({ model: "item", where, increment: {}, set: { status: "approved" } })).rejects.toThrow(
    /at least one field/
  )
  expect(write).not.toHaveBeenCalled()
  expect(await db.findOne({ model: "item", where })).toEqual({ id: "a", status: "pending" })
})
describe("field input transforms", () => {
  it("lets a transform fill missing create values without replacing explicit nulls or defaults", async () => {
    const { db } = open({
      item: {
        modelName: "item",
        fields: {
          status: {
            type: "string",
            fieldName: "state",
            required: false,
            transform: { input: async (value) => (value === undefined ? "pending" : value) }
          },
          source: {
            type: "string",
            defaultValue: () => "web",
            transform: { input: (value) => String(value).toUpperCase() }
          }
        }
      }
    })
    const rows = await db.createMany({
      model: "item",
      data: [{ id: "a" }, { id: "b", status: undefined }, { id: "c", status: null }]
    })
    expect(rows).toEqual([
      { id: "a", status: "pending", source: "WEB" },
      { id: "b", status: "pending", source: "WEB" },
      { id: "c", status: null, source: "WEB" }
    ])
  })

  it("lets a transform supply a value before the onUpdate insert safeguard", async () => {
    const { db } = open({
      item: {
        modelName: "item",
        fields: {
          status: {
            type: "string",
            required: false,
            onUpdate: () => "changed",
            transform: { input: (value) => (value === undefined ? "new" : value) }
          }
        }
      }
    })
    expect(await db.create({ model: "item", data: { id: "a" } })).toEqual({ id: "a", status: "new" })
  })

  it("skips missing fields on partial updates but transforms an undefined onUpdate result", async () => {
    const { db, driver } = open({
      item: {
        modelName: "item",
        fields: {
          name: { type: "string" },
          status: { type: "string", transform: { input: () => "reset" } },
          edited: { type: "string", onUpdate: () => undefined, transform: { input: (value) => value ?? "changed" } }
        }
      }
    })
    await driver.create({ table: "item", data: { id: "a", name: "old", status: "approved" } })
    const row = await db.update({ model: "item", where: [{ field: "id", value: "a" }], update: { name: "new" } })
    expect(row).toEqual({ id: "a", name: "new", status: "approved", edited: "changed" })
  })
})

describe("updates after input transforms", () => {
  const target = { model: "item", where: [{ field: "id", value: "a" }] }
  async function seeded() {
    const { db, driver } = open({
      item: {
        modelName: "item",
        fields: {
          status: {
            type: "string",
            fieldName: "state",
            required: false,
            transform: { input: async (value) => (value === "ignore" ? undefined : value) }
          },
          score: { type: "number" },
          edited: { type: "boolean", onUpdate: () => true }
        }
      }
    })
    await db.create({ model: "item", data: { id: "a", status: "pending", score: 1, edited: false } })
    return { db, driver }
  }
  it("keeps real increments and explicit nulls when omitted fields are mapped", async () => {
    const { db } = await seeded()
    expect(await db.incrementOne({ ...target, increment: { score: -1 }, set: { status: "ignore" } })).toEqual({
      id: "a",
      status: "pending",
      score: 0,
      edited: true
    })
    expect(await db.update({ ...target, update: { status: "ignore", score: 2 } })).toMatchObject({
      status: "pending",
      score: 2
    })
    expect(await db.incrementOne({ ...target, increment: {}, set: { status: null } })).toMatchObject({
      status: null,
      score: 2
    })
  })
  it("does not treat an automatic onUpdate value as the requested change", async () => {
    const { db } = await seeded()
    const update = { status: "ignore" }
    await expect(db.update({ ...target, update })).rejects.toThrow(/at least one field/)
    await expect(db.updateMany({ ...target, update })).rejects.toThrow(/at least one field/)
    await expect(db.incrementOne({ ...target, increment: {} })).rejects.toThrow(/at least one field/)
    await expect(db.incrementOne({ ...target, increment: {}, set: update })).rejects.toThrow(/at least one field/)
    expect(await db.findOne(target)).toMatchObject({ status: "pending", edited: false })
  })
  it("validates all writes before dispatching ordinary and conditional batches", async () => {
    const { db, driver } = await seeded()
    const batch = vi.spyOn(driver, "batch")
    const conditional = vi.spyOn(driver, "batchWith")
    const first = { type: "update", ...target, update: { score: 10 } } as const
    const invalid = {
      type: "incrementOne",
      ...target,
      increment: { score: Infinity },
      set: { status: "done" }
    } as const
    const dropped = { type: "incrementOne", ...target, increment: {}, set: { status: "ignore" } } as const
    await expect(db.batch([first, invalid])).rejects.toThrow(/finite/)
    await expect(db.batchWith({ queries: [], operations: [first, dropped] })).rejects.toThrow(/at least one field/)
    expect(batch).not.toHaveBeenCalled()
    expect(conditional).not.toHaveBeenCalled()
    expect(await db.findOne(target)).toMatchObject({ status: "pending", score: 1, edited: false })
  })
})
it.each([Number.NaN, Infinity])("rejects a non-finite update count of %s", async (count) => {
  const { db, driver } = open()
  vi.spyOn(driver, "updateMany").mockResolvedValue(count)
  await expect(
    db.updateMany({ model: "comment", where: [{ field: "id", value: "a" }], update: { score: 1 } })
  ).rejects.toThrow(/count|finite/i)
})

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
