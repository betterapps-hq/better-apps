import assert from "node:assert/strict"
import * as fc from "fast-check"
import { expect, it } from "vite-plus/test"
import { memoryAdapter } from "../../../adapters/database-memory/src/index.js"
import { isSafeSelector } from "../../../features/anchors/src/index.js"
import { commentModel, threadModel } from "../../../features/comments/src/schema.js"
import { parseMentions } from "../../../features/mentions/src/tokens.js"
import { reactionModel } from "../../../features/reactions/src/schema.js"
import { testDatabase } from "../../testing/src/database.js"
import { featureSchema as schema, createFeatureDataset, seedFeatures } from "../test/feature-seeds.js"
import { registerBenchmark } from "../test/selection.js"

const options = { seed: 42, organizations: 2, usersPerOrganization: 7, threadsPerOrganization: 12 }

it("replays a tenant independently and loads every feature's rows", async () => {
  const tenants = await createFeatureDataset(options)
  const [first] = await createFeatureDataset({ ...options, organizations: 1 })
  expect(tenants[0]).toEqual(first)
  const db = memoryAdapter()({ schema })
  await seedFeatures(db, tenants)
  for (const model of Object.keys(first!.rows) as (keyof (typeof tenants)[number]["rows"])[]) {
    const count = tenants.reduce((sum, t) => sum + t.rows[model].length, 0)
    expect(count).toBeGreaterThan(0)
    expect(await db.count({ model })).toBe(count)
  }
})

it("reads seeded threads with their comments in one SQLite statement", async () => {
  const tenants = await createFeatureDataset(options)
  const database = testDatabase()
  const db = database({ schema })
  await seedFeatures(db, tenants)
  const statements: string[] = []
  database.onStatement((sql) => {
    statements.push(sql)
  })
  const threads = await db.findMany({
    model: threadModel,
    select: ["id", "commentCount"],
    join: { [commentModel]: true }
  })
  expect(statements).toHaveLength(1)
  expect(threads).toHaveLength(options.organizations * options.threadsPerOrganization)
  for (const thread of threads) {
    expect(thread[commentModel]).toHaveLength(Number(thread.commentCount))
  }
})
it("rolls back the organization when a reaction is duplicated", async () => {
  const tenants = await createFeatureDataset(options)
  const reactions = tenants[0]!.rows[reactionModel]
  reactions.push({ ...reactions[0]!, id: "duplicate" })
  const db = memoryAdapter()({ schema })
  await expect(seedFeatures(db, tenants)).rejects.toThrow(/Duplicate key/)
  expect(await db.count({ model: threadModel })).toBe(0)
})
it("preserves tenant boundaries, references, counts and dates over many seeds", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer(),
      fc.integer({ min: 1, max: 8 }),
      fc.integer({ min: 0, max: 6 }),
      async (seed, usersPerOrganization, threadsPerOrganization) => {
        const tenants = await createFeatureDataset({ ...options, seed, usersPerOrganization, threadsPerOrganization })
        for (const { orgId, users, rows, rooms } of tenants) {
          const threads = rows[threadModel],
            comments = rows[commentModel]
          assert.equal(threads.length, threadsPerOrganization)
          for (const thread of threads) {
            const items = comments.filter((c) => c.threadId === thread.id)
            assert.equal(items.length, thread.commentCount)
            assert.equal(items[0]!.authorId, thread.createdBy)
            assert.equal(items.at(-1)!.createdAt.getTime(), thread.lastActivityAt.getTime())
            assert.ok(items.every((c) => c.orgId === orgId && users.includes(c.authorId)))
            if (thread.anchorKind) {
              assert.ok(isSafeSelector((thread.anchor as { selector: string }).selector))
            }
          }
          for (const reaction of rows[reactionModel]) {
            const item = comments.find((c) => c.id === reaction.subjectId)!
            assert.equal(item.orgId, reaction.orgId)
            assert.ok(users.includes(reaction.userId))
            assert.ok(reaction.createdAt >= item.createdAt)
          }
          for (const mention of rows["mentions.mention"]) {
            const message = comments.find((c) => c.id === mention.subjectId)!
            assert.ok(parseMentions(message.text).includes(mention.userId) && users.includes(mention.userId))
            assert.equal(message.threadId, mention.groupId)
          }
          for (const room of rooms) {
            assert.ok(threads.some((t) => t.subjectId === room.subjectId))
            assert.ok(room.people.every((p) => users.includes(p.userId!)))
          }
          for (const file of rows["attachments.attachment"]) {
            assert.ok(comments.some((c) => c.id === file.subjectId))
          }
          for (const link of rows["shortLinks.link"]) {
            assert.equal(link.clicks, rows["shortLinks.click"].filter((click) => click.linkId === link.id).length)
            assert.equal(link.scope, rows["domains.domain"][0]!.primaryOf)
          }
          for (const run of rows["workflows.run"]) {
            assert.equal(run.lastNumber, rows["workflows.log"].filter((l) => l.runId === run.id).length)
            assert.equal(!!run.activeKey, run.state === "running")
          }
          for (const event of rows["scheduling.event"]) {
            assert.ok(event.endTime > event.startTime)
            assert.ok(
              rows["scheduling.eventAttendee"].some(
                (a) => a.eventId === event.id && a.role === "host" && users.includes(a.userId!)
              )
            )
          }
          for (const delivery of rows["webhooks.delivery"]) {
            assert.equal(
              rows["webhooks.attempt"].filter((a) => a.deliveryId === delivery.id).length,
              delivery.attemptCount
            )
          }
        }
      }
    ),
    { seed: 97, numRuns: 30 }
  )
}, 30000)
it("rejects missing members and invalid sizes", async () => {
  await expect(createFeatureDataset({ ...options, usersPerOrganization: 0 })).rejects.toThrow(/user/)
  await expect(createFeatureDataset({ ...options, organizations: -1 })).rejects.toThrow(/organizations/)
})
registerBenchmark(() => {
  it("loads the full feature dataset into SQLite", async () => {
    const tenants = await createFeatureDataset()
    const db = testDatabase()({ schema })
    const start = performance.now()
    await seedFeatures(db, tenants)
    const elapsed = performance.now() - start
    const totals = new Map<string, number>()
    for (const { rows } of tenants) {
      for (const [model, items] of Object.entries(rows)) {
        totals.set(model, (totals.get(model) ?? 0) + items.length)
      }
    }
    for (const [model, count] of totals) {
      expect(await db.count({ model })).toBe(count)
    }
    expect(await db.findMany({ model: threadModel, limit: 50, join: { [commentModel]: true } })).toHaveLength(50)
    process.stdout.write(
      JSON.stringify({
        models: totals.size,
        rows: [...totals.values()].reduce((a, b) => a + b, 0),
        insertMs: Math.round(elapsed)
      }) + "\n"
    )
  }, 180000)
})
