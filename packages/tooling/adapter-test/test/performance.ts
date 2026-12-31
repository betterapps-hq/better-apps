import assert from "node:assert/strict"
import type { DatabaseAdapter, Row } from "@better-apps/core"

const workload = {
  seed: 42,
  subjects: 100,
  authors: 300,
  comments: 2000,
  reactions: 8000,
  distribution: "skewed"
} as const
const samples = 40

/** An opt-in workload for a fresh database. Check the results before reporting timings. */
export async function measureAdapter(db: DatabaseAdapter, name: string) {
  const model = "comment"
  const { createDataset } = await import("./dataset.js")
  const { comments: entries, reactions: children } = createDataset(workload)
  const byComment = new Map<string, number>()
  for (const { commentId } of children) {
    byComment.set(commentId, (byComment.get(commentId) ?? 0) + 1)
  }
  const id = (i: number) => entries[i]!.id
  const start = performance.now()
  for (const [table, items] of [
    [model, entries],
    ["reaction", children]
  ] as const) {
    for (let i = 0; i < items.length; i += 500) {
      await db.createMany({ model: table, data: items.slice(i, i + 500) })
    }
  }
  const insert = Math.round(performance.now() - start)
  assert.equal(await db.count({ model: "reaction" }), children.length)
  const results: Record<string, number[]> = {}
  async function sample(label: string, run: (i: number) => Promise<void>) {
    const times: number[] = []
    for (let i = 0; i < samples + 5; i++) {
      const before = performance.now()
      await run((i * 271) % 1500)
      if (i >= 5) {
        times.push(performance.now() - before)
      }
    }
    times.sort((a, b) => a - b)
    results[label] = [0.5, 0.95].map((p) => Number(times[Math.ceil(p * samples) - 1]!.toFixed(3)))
  }
  await sample("point", async (i) => {
    const row = await db.findOne({ model, where: [{ field: "id", value: id(i) }] })
    assert.equal(row?.id, id(i))
  })
  await sample("page", async (i) => {
    const rows = await db.findMany({
      model,
      sortBy: { field: "id", direction: "asc" },
      after: { id: id(i) },
      limit: 50,
      select: ["id"]
    })
    assert.equal(rows.length, 50)
    assert.equal(rows[0]!.id, id(i + 1))
  })
  await sample("join", async (i) => {
    const rows = await db.findMany<{ id: string; reaction: Row[] }>({
      model,
      sortBy: { field: "id", direction: "asc" },
      after: { id: id(i) },
      limit: 50,
      join: { reaction: { limit: children.length } }
    })
    assert.equal(rows.length, 50)
    for (const row of rows) {
      assert.equal(row.reaction.length, byComment.get(row.id) ?? 0)
      assert.ok(row.reaction.every((child) => child.commentId === row.id))
    }
  })
  await sample("increment", async (i) => {
    const row = await db.incrementOne({ model, where: [{ field: "id", value: id(i) }], increment: { score: 1 } })
    assert.equal(row?.score, entries[i]!.score + 1)
  })
  process.stdout.write("BENCH " + JSON.stringify({ name, workload, insert, ...results }) + "\n")
  return { parents: await db.count({ model }), children: await db.count({ model: "reaction" }) }
}
