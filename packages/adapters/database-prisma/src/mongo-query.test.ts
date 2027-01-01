import { adapterTestSchema as schema } from "@better-apps/adapter-test"
import { it, expect } from "vite-plus/test"
import { prismaAdapter, transactionWrite } from "./index.js"

function recordingMongo() {
  const pipelines: unknown[][] = []
  const writes: unknown[] = []
  const row = { id: "a", body: "one", subjectId: "s", score: 1, authorName: "A" }
  let rows: object[] = [{ _id: "a", author: "A", score: 1 }]
  const delegate = {
    async aggregateRaw({ pipeline }: { pipeline: unknown[] }) {
      pipelines.push(pipeline)
      return rows
    },
    async create(args: object) {
      writes.push(args)
      return row
    },
    async createMany(args: object) {
      writes.push(args)
    },
    async update(args: object) {
      writes.push(args)
      return row
    },
    async updateMany(args: object) {
      writes.push(args)
      return { count: 1 }
    },
    async delete(args: object) {
      writes.push(args)
      return row
    },
    async deleteMany(args: object) {
      writes.push(args)
      return { count: 1 }
    }
  }
  const tx = { comment: delegate, reaction: delegate }
  const client = {
    ...tx,
    async $transaction<T>(run: (ctx: object) => Promise<T>) {
      return run(tx)
    }
  }
  const db = prismaAdapter(client, { provider: "mongodb" })({ schema })
  return {
    db,
    client,
    tx,
    pipelines,
    writes,
    setRows: (value: object[]) => {
      rows = value
    }
  }
}

const model = "comment"

it("keeps counter types and literal assignments in the atomic update and returns null on a stale guard", async () => {
  const commands: object[] = []
  const database = {
    ...recordingMongo().client,
    async $runCommandRaw(command: object) {
      commands.push(command)
      return { value: null, ok: 1 }
    }
  }
  const db = prismaAdapter(database, { provider: "mongodb" })({ schema })
  const row = await db.incrementOne({
    model,
    where: [{ field: "score", operator: "lt", value: 3 }],
    increment: { views: 2, score: 1 },
    set: { authorName: "$body" }
  })
  expect(row).toBeNull()
  expect(commands).toMatchObject([
    {
      update: [
        {
          $set: {
            author: { $literal: "$body" },
            score: { $add: [{ $ifNull: ["$score", 0] }, 1] },
            views: { $add: [{ $ifNull: ["$views", 0] }, { $numberLong: "2" }] }
          }
        }
      ]
    }
  ])
})

it("applies the entire increment guard in one command and never replays an uncertain result", async () => {
  const commands: object[] = []
  const database = {
    async $transaction(): Promise<never> {
      throw new Error("Unexpected transaction")
    },
    async $runCommandRaw(command: object) {
      commands.push(command)
      throw new Error("Lost response")
    }
  }
  const db = prismaAdapter(database, { provider: "mongodb" })({ schema })
  await expect(
    db.incrementOne({
      model,
      where: [
        { field: "authorName", value: "A" },
        { field: "score", operator: "lt", value: 3 }
      ],
      increment: { score: 1 }
    })
  ).rejects.toThrow("Lost response")
  expect(commands).toMatchObject([
    { findAndModify: "comment", query: { $and: [{ author: { $eq: "A" } }, { score: { $lt: 3 } }] }, new: true }
  ])
})

it("retries a transient MongoDB conflict only for an internal guarded write", async () => {
  const { client, db, tx, writes } = recordingMongo()
  let attempts = 0
  const conflict = Object.assign(new Error("write conflict"), { code: "P2034" })
  client.$transaction = async (run) => {
    if (++attempts === 1) {
      throw conflict
    }
    return run(tx)
  }
  await db.incrementOne({ model, where: [{ field: "id", value: "a" }], increment: { score: 1 } })
  expect(attempts).toBe(2)
  expect(writes).toHaveLength(1)
  attempts = 0
  await expect(db.batchWith({ queries: [transactionWrite(async () => 1)], operations: [] })).rejects.toBe(conflict)
  expect(attempts).toBe(1)
})

it("reports required scalar fields omitted from the Prisma model mapping", async () => {
  const { client } = recordingMongo()
  const database = {
    ...client,
    _runtimeDataModel: {
      models: {
        Comment: {
          dbName: "comment",
          fields: [
            { name: "id", dbName: "_id", isRequired: true },
            { name: "tenant", dbName: "tenant_id", isRequired: true, kind: "scalar" },
            { name: "computed", isRequired: true, hasDefaultValue: true },
            { name: "timestamp", isRequired: true, isUpdatedAt: true },
            { name: "owner", isRequired: true, kind: "object" },
            { name: "labels", isRequired: true, isList: true },
            { name: "optional", isRequired: false }
          ]
        }
      }
    },
    async $runCommandRaw(command: Record<string, unknown>) {
      return { cursor: { firstBatch: command.listIndexes ? [] : [{ name: "comment" }] } }
    }
  }
  const db = prismaAdapter(database, { provider: "mongodb" })({
    schema: { comment: { modelName: "comment", fields: {} } }
  })
  expect(await db.verifySchema!()).toEqual(["Unexpected required Prisma field comment.tenant_id."])
})

it("treats a dollar-prefixed range boundary as text", async () => {
  const { db, pipelines } = recordingMongo()
  await db.findMany({ model, where: [{ field: "authorName", operator: "gt", value: "$body", mode: "insensitive" }] })
  expect(JSON.stringify(pipelines)).toContain(JSON.stringify({ $strcasecmp: ["$author", { $literal: "$body" }] }))
})

it("only accepts a partial unique index covering all non-null keys of the declared type", async () => {
  const { client } = recordingMongo()
  const check = async (partialFilterExpression: object, failure?: string) => {
    const database = {
      ...client,
      _runtimeDataModel: {
        models: {
          Comment: {
            fields: [
              { name: "id", dbName: "_id" },
              { name: "name", dbName: "alias" }
            ]
          }
        }
      },
      async $runCommandRaw(command: Record<string, unknown>) {
        if (command.listIndexes && failure) {
          throw new Error(failure)
        }
        if (command.aggregate) {
          const terms = Object.entries(partialFilterExpression).map(([k, predicate]) => ({
            k,
            rules: Object.entries(predicate).map(([k, v]) => ({ k, v }))
          }))
          return { cursor: { firstBatch: [{ key: { alias: 1 }, unique: true, terms }] } }
        }
        const index = { key: { alias: 1 }, unique: true, partialFilterExpression }
        return { cursor: { firstBatch: command.listIndexes ? [index] : [{ name: "comment" }] } }
      }
    }
    const adapter = prismaAdapter(database, { provider: "mongodb" })({
      schema: {
        comment: {
          modelName: "comment",
          fields: { name: { type: "string", fieldName: "alias", required: false, unique: true } }
        }
      }
    })
    return adapter.verifySchema!()
  }
  expect(await check({ alias: { $type: "string" } })).toEqual([])
  expect(await check({ alias: { $type: "string" } }, "Unknown tagged value")).toEqual([])
  await expect(check({}, "Permission denied")).rejects.toThrow("Permission denied")
  for (const filter of [
    { alias: { $type: "number" } },
    { alias: { $type: "string", $gt: "m" } },
    { alias: { $type: "string" }, active: true },
    {}
  ]) {
    expect(await check(filter)).toEqual(["Missing unique index on comment (alias)."])
    expect(await check(filter, "Unknown tagged value")).toEqual(["Missing unique index on comment (alias)."])
  }
})
const where = [{ field: "id", value: "a" }]
it("uses mapped keys and treats user text as literal data in MongoDB expressions", async () => {
  const { db, pipelines } = recordingMongo()
  const found = await db.findMany({
    model,
    where: [
      { field: "authorName", operator: "contains", mode: "insensitive", value: "a.*" },
      { field: "metadata", path: "$key", value: "$value" },
      { field: "subjectId", operator: "in", value: ["a", "b"], connector: "OR" },
      { field: "body", operator: "not_in", value: ["none"], mode: "insensitive", connector: "OR" }
    ],
    select: ["authorName"]
  })
  expect(found).toEqual([{ authorName: "A" }])
  expect(pipelines[0]).toEqual([
    {
      $match: {
        $and: [
          { $or: [{ author: { $regex: "a\\.\\*", $options: "i" } }] },
          {
            $expr: {
              $cond: [
                { $eq: [{ $type: "$metadata" }, "object"] },
                { $in: [{ $getField: { field: { $literal: "$key" }, input: "$metadata" } }, { $literal: ["$value"] }] },
                false
              ]
            }
          },
          { $or: [{ subject_id: { $in: ["a", "b"] } }, { $nor: [{ body: { $regex: "^none$", $options: "i" } }] }] }
        ]
      }
    },
    { $project: { _id: 0, author: 1 } }
  ])
})
it("selects distinct documents before applying the cursor and offset", async () => {
  const { db, pipelines } = recordingMongo()
  await db.findMany({
    model,
    matchAny: [where, [{ field: "commentId", from: "reaction", matches: [{ anyOf: [where] }] }]],
    distinct: "subjectId",
    sortBy: [
      { field: "score", direction: "desc" },
      { field: "id", direction: "asc" }
    ],
    after: { score: 1, id: "b" },
    offset: 1,
    limit: 3
  })
  expect(pipelines[0]![0]).toMatchObject({
    $lookup: { from: "reaction", localField: "_id", foreignField: "comment_id" }
  })
  expect(pipelines[0]!.slice(-4)).toEqual([
    { $match: { $or: [{ score: { $lt: 1 } }, { score: { $eq: 1 }, _id: { $gt: "b" } }] } },
    { $sort: { score: -1, _id: 1 } },
    { $skip: 1 },
    { $limit: 3 }
  ])
})
it("decodes extended JSON dates, large integers and grouped values", async () => {
  const { db, setRows } = recordingMongo()
  const now = new Date()
  setRows([{ _id: "a", created_at: { $date: now.toISOString() }, views: { $numberLong: "9876543210" } }])
  expect(await db.findOne({ model, where })).toMatchObject({ id: "a", createdAt: now, views: 9876543210 })
  setRows([{ _id: { author: "A" }, n: 3, m0: 5 }])
  expect(await db.countGroups({ model, groupBy: ["authorName"], min: ["score"] })).toEqual([
    { group: { authorName: "A" }, count: 3, min: { score: 5 } }
  ])
  expect(await db.count({ model })).toBe(3)
  setRows([])
  expect(await db.count({ model })).toBe(0)
  expect(await db.update({ model, where, update: { body: "no" } })).toBeNull()
})
it("uses generated Prisma delegate fields for writes and the caller's transaction for a batch", async () => {
  const { db, writes, tx } = recordingMongo()
  const data = { id: "a", body: "one", subjectId: "s", authorName: "A", views: 1 }
  expect((await db.create({ model, data })).authorName).toBe("A")
  expect(writes[0]).toMatchObject({ data: { authorName: "A", views: 1n } })
  const result = await db.batch([
    { type: "createMany", model, data: [data] },
    { type: "incrementOne", model, where, increment: { score: 1 } },
    { type: "updateMany", model, where, update: { authorName: "B" } },
    { type: "deleteMany", model, where }
  ])
  expect(result).toEqual([1, expect.objectContaining({ id: "a" }), 1, 1])
  expect(writes[2]).toMatchObject({ where: { id: "a" }, data: { score: { increment: 1 } } })
  expect(writes[3]).toMatchObject({ where: { id: { in: ["a"] } }, data: { authorName: "B" } })
  expect(writes[4]).toEqual({ where: { id: { in: ["a"] } } })
  expect(await db.batchWith({ queries: [transactionWrite(async (c) => (c === tx ? 1 : 0))], operations: [] })).toBe(
    true
  )
  await expect(db.withTransaction(tx).batch([{ type: "create", model, data }])).rejects.toThrow(/nested/)
})

it("maps only the configured models and their references to ObjectId", async () => {
  const { client, pipelines, writes, setRows } = recordingMongo()
  const db = prismaAdapter(client, { provider: "mongodb", objectId: ["comment"] })({ schema })
  const id = "0123456789abcdef12345678"
  setRows([{ _id: "reaction", comment_id: { $oid: id }, __relation_0: [{ _id: { $oid: id } }] }])
  const rows = await db.findMany({
    model: "reaction",
    where: [{ field: "commentId", value: id.toUpperCase() }],
    join: { comment: true }
  })
  expect(rows).toMatchObject([{ id: "reaction", commentId: id, comment: { id } }])
  expect(JSON.stringify(pipelines)).toContain('"$oid":"' + id + '"')
  await db.create({ model, data: { subjectId: "one", body: "text" } })
  expect(writes[0]).toMatchObject({ data: { id: expect.stringMatching(/^[a-f0-9]{24}$/) } })
  await expect(db.findMany({ model, where })).rejects.toThrow(/24 hexadecimal/)
  setRows([{ _id: { $oid: id } }])
  await db.consumeOne({ model, where: [{ field: "id", value: id }] })
  expect(writes[1]).toEqual({ where: { id } })
  setRows([])
  expect(await db.consumeOne({ model, where: [{ field: "id", value: id }] })).toBeNull()
})
it("reports missing collections, mapped fields, indexes and incompatible id storage", async () => {
  const { client } = recordingMongo()
  const database = {
    ...client,
    _runtimeDataModel: { models: { Comment: { fields: [{ name: "id", dbName: "_id" }] } } },
    async $runCommandRaw(command: Record<string, unknown>) {
      if (command.listIndexes) {
        return { cursor: { firstBatch: [{ key: { score: 1, id: 1 }, sparse: true }] } }
      }
      const { name } = command.filter as { name: string }
      return { cursor: { firstBatch: name === "comment" ? [{ name }] : [] } }
    }
  }
  const db = prismaAdapter(database, { provider: "mongodb", objectId: true })({
    schema: { ...schema, comment: { ...schema.comment!, indexes: [{ fields: ["score"] }] } }
  })
  expect(await db.verifySchema!()).toEqual(
    expect.arrayContaining([
      "Missing collection reaction.",
      "Incompatible ObjectId mapping for comment.id.",
      "Missing mapped Prisma field comment.body.",
      expect.stringContaining("Missing index on comment")
    ])
  )
  await expect(prismaAdapter(client, { provider: "mongodb" })({ schema }).verifySchema!()).rejects.toThrow(
    /runCommandRaw/
  )
})
