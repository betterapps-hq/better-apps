import { adapterTestSchema as schema, runAdapterTests } from "@better-apps/adapter-test"
import { it, describe, expect, beforeAll, beforeEach, afterAll } from "vite-plus/test"
import { featureCase } from "../../../tooling/adapter-test/test/feature-case.js"
import { fullRun } from "../../../tooling/adapter-test/test/feature-performance.js"
import { featureSchema } from "../../../tooling/adapter-test/test/feature-seeds.js"
import { guardedWriteTests } from "../../../tooling/adapter-test/test/guarded-writes.js"
import { jsonMembershipTests, jsonStringFilterTests } from "../../../tooling/adapter-test/test/json-membership.js"
import { outputTransformTests } from "../../../tooling/adapter-test/test/output-transforms.js"
import { relationSchema, relationTests } from "../../../tooling/adapter-test/test/relations.js"
import { registerCases } from "../../../tooling/adapter-test/test/selection.js"
import { providers, enabled, sqlSchemaTests, sqlTests } from "../../../tooling/adapter-test/test/sql.js"
import { prismaFixture, recordingClient } from "../test/generated.js"
import { prismaAdapter, transactionWrite, type PrismaTransaction } from "./index.js"

it("keeps values out of statement text and passes them separately to Prisma", async () => {
  const calls: unknown[][] = []
  const client = recordingClient(calls)
  const db = prismaAdapter(client)({ schema })
  await db.findOne({ model: "comment", where: [{ field: "id", value: "'quoted'" }] })
  expect(calls[0]![0]).not.toContain("quoted")
  expect(calls[0]![1]).toBe("'quoted'")
  expect(
    await db.batchWith({
      operations: [],
      queries: [transactionWrite<PrismaTransaction>(async (tx) => (tx === client ? 0 : 1))]
    })
  ).toBe(true)
  expect(() => db.withTransaction({})).toThrow(/Prisma/)
})
it("uses the declared relation delegate for an eligible lookup and SQL for a compound guard", async () => {
  const calls: unknown[][] = []
  const selections: unknown[] = []
  const client = {
    ...recordingClient(calls),
    _runtimeDataModel: {
      models: {
        Comment: { fields: [{ name: "votes", type: "Reaction", kind: "object" }] },
        Reaction: { fields: [] }
      }
    },
    comment: {
      async findMany(options: unknown) {
        selections.push(options)
        return [{ id: "a", body: "Hi", votes: [{ id: "r", commentId: "a", place: 1, emoji: "yes" }] }]
      }
    }
  }
  const db = prismaAdapter(client)({ schema })
  const query = { model: "comment", select: ["body"], join: { reaction: { limit: 1 } } } as const
  const where = [{ field: "id", value: "a" }]
  expect(await db.findOne({ ...query, where })).toEqual({
    body: "Hi",
    reaction: [{ id: "r", commentId: "a", place: 1, emoji: "yes" }]
  })
  expect(selections).toMatchObject([{ select: { votes: { take: 1 } }, where: { AND: [{ id: "a" }] } }])
  expect(calls).toHaveLength(0)
  expect(await db.findOne({ ...query, where: [...where, { field: "body", value: "other" }] })).toBeNull()
  expect(calls).toHaveLength(1)
  expect(selections).toHaveLength(1)
})
for (const provider of providers) {
  if (!enabled(provider)) {
    continue
  }
  describe(`Prisma on ${provider}`, () => {
    const schemaForRun = fullRun ? featureSchema : relationSchema
    const f = prismaFixture(provider, fullRun ? provider + "-features" : provider, fullRun)
    let fixture: Awaited<ReturnType<typeof f.setup>>
    beforeAll(async () => {
      fixture = await f.setup(schemaForRun)
    }, 90000)
    if (!fullRun) {
      beforeEach(f.clear)
    }
    afterAll(() => fixture?.close(), fullRun ? 120000 : undefined)
    const open = () => fixture.open()
    if (fullRun) {
      return featureCase("prisma-" + provider, open)
    }
    runAdapterTests(it, open)
    outputTransformTests(it, (tables) => fixture.database({ schema: tables }))
    relationTests(open)
    sqlSchemaTests(() => fixture.database)
    jsonStringFilterTests(open, f.schemaName)
    if (provider === "pg" || provider === "cockroachdb" || provider === "mysql") {
      jsonMembershipTests(open, f.schemaName)
    }
    if (f.schemaName) {
      guardedWriteTests(open, f.schemaName)
    }
    registerCases(provider === "sqlite" || provider === "mysql", () => {
      it("preserves JSON strings on both sides of a native join", async () => {
        const db = open()
        for (const [i, metadata] of ["123", "true", "null", '"quoted"', "🐦 東京"].entries()) {
          const commentId = String(i)
          expect(
            await db.create({ model: "comment", data: { id: commentId, subjectId: "s", body: "text", metadata } })
          ).toMatchObject({ metadata })
          await db.create({ model: "reaction", data: { id: commentId, commentId, emoji: "x" } })
          const where = [{ field: "id", value: commentId }]
          expect(await db.findOne({ model: "comment", where })).toMatchObject({ metadata })
          expect(await db.findOne({ model: "comment", where, join: { reaction: true } })).toMatchObject({ metadata })
          expect(await db.findOne({ model: "reaction", where, join: { comment: true } })).toMatchObject({
            comment: { metadata }
          })
        }
      })
    })
    sqlTests("prisma-" + provider, open, (run) => fixture.client.$transaction(run))
  })
}
