import assert from "node:assert/strict"
import type { DatabaseAdapter, Row } from "@better-apps/core"
import { runModel } from "../../../features/approval-workflows/src/schema.js"
import { commentModel, threadModel } from "../../../features/comments/src/schema.js"
import { createFeatureDataset, seedFeatures } from "./feature-seeds.js"

export const fullRun = process.env.BETTER_APPS_PERF === "1"

let dataset: ReturnType<typeof createFeatureDataset> | undefined

/** Measure the same verified data on every client. Exclude fixture generation, DDL and correctness checks. */
export async function measureFeatures(db: DatabaseAdapter, name: string) {
  const tenants = await (dataset ??= createFeatureDataset())
  const totals = new Map<string, number>()
  for (const { rows } of tenants) {
    for (const [model, items] of Object.entries(rows)) {
      totals.set(model, (totals.get(model) ?? 0) + items.length)
    }
  }
  const start = performance.now()
  await seedFeatures(db, tenants)
  const insertMs = Math.round(performance.now() - start)
  for (const [model, count] of totals) {
    assert.equal(await db.count({ model }), count, model)
  }
  const threads = tenants.flatMap((t) => t.rows[threadModel]).sort((a, b) => a.id.localeCompare(b.id))
  const times: Record<string, { medianMs: number; p95Ms: number }> = {}
  async function sample<T>(label: string, run: (i: number) => Promise<T>, check: (result: T, i: number) => void) {
    const values: number[] = []
    for (let n = 0; n < 45; n++) {
      const i = (n * 271) % (threads.length - 51)
      const before = performance.now()
      const result = await run(i)
      const ms = performance.now() - before
      check(result, i)
      if (n >= 5) {
        values.push(ms)
      }
    }
    values.sort((a, b) => a - b)
    const percentile = (p: number) => Number(values[Math.ceil(values.length * p) - 1]!.toFixed(4))
    times[label] = { medianMs: percentile(0.5), p95Ms: percentile(0.95) }
  }
  const point = (i: number) => ({ model: threadModel, where: [{ field: "id", value: threads[i]!.id }] })
  const page = (i: number) => ({
    model: threadModel,
    sortBy: { field: "id", direction: "asc" as const },
    after: { id: threads[i]!.id },
    limit: 50
  })
  function checkPage(rows: Row[], i: number) {
    assert.deepEqual(
      rows.map((row) => row.id),
      threads.slice(i + 1, i + 51).map((t) => t.id)
    )
  }
  await sample(
    "point",
    (i) => db.findOne(point(i)),
    (row, i) => assert.equal(row?.id, threads[i]!.id)
  )
  await sample("page", (i) => db.findMany({ ...page(i), select: ["id"] }), checkPage)
  await sample(
    "join",
    (i) => db.findMany({ ...page(i), join: { [commentModel]: { limit: 20 } } }),
    (rows, i) => {
      checkPage(rows, i)
      for (const [j, row] of rows.entries()) {
        const comments = row[commentModel] as Row[]
        assert.equal(comments.length, threads[i + j + 1]!.commentCount)
        assert.ok(comments.every((c) => c.threadId === row.id))
      }
    }
  )
  await sample(
    "increment",
    (i) => db.incrementOne({ ...point(i), increment: { commentCount: 1 } }),
    (row, i) => assert.equal(row?.commentCount, threads[i]!.commentCount + 1)
  )
  if (name.endsWith("-mssql") || name === "prisma-mongodb" || name === "prisma-objectid") {
    const runs = tenants[0]!.rows[runModel]
    const closed = runs.find((run) => run.activeKey === null)!
    const active = runs.find((run) => run.activeKey !== null)!
    await assert.rejects(
      db.update({
        model: runModel,
        where: [{ field: "id", value: closed.id }],
        update: { activeKey: active.activeKey }
      }),
      /unique|duplicate|2601|P2002/i
    )
  }
  const result = {
    name,
    models: totals.size,
    rows: [...totals.values()].reduce((a, b) => a + b, 0),
    insertMs,
    ...times
  }
  process.stdout.write("FEATURE_PERF " + JSON.stringify(result) + "\n")
  return result
}
