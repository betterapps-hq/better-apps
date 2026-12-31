import assert from "node:assert/strict"
import * as fc from "fast-check"
import { it, expect } from "vite-plus/test"
import { createDataset } from "../test/dataset.js"

const options = { seed: 42, subjects: 10, authors: 5, comments: 50, reactions: 120, distribution: "skewed" } as const

it("replays a dataset independently of other seeds and caller edits", () => {
  const first = createDataset(options)
  const second = createDataset({ ...options, seed: 43 })
  expect(second.comments).not.toEqual(first.comments)
  const replay = createDataset(options)
  expect(replay).toEqual(first)
  first.comments[0]!.createdAt.setTime(0)
  expect(replay.comments[0]!.createdAt.getTime()).toBeGreaterThan(0)
})

it("supports an empty dataset and rejects impossible sizes and relationships", () => {
  expect(createDataset({ ...options, subjects: 0, authors: 0, comments: 0, reactions: 0 })).toEqual({
    comments: [],
    reactions: []
  })
  for (const changes of [{ subjects: 0 }, { authors: 0 }, { comments: 0 }, { comments: -1 }, { reactions: 1.5 }]) {
    expect(() => createDataset({ ...options, ...changes })).toThrow(RangeError)
  }
})

it("creates both quiet and popular comments in the skewed workload", () => {
  const sizes = { ...options, comments: 500, reactions: 2000 }
  const skewed = createDataset(sizes)
  const uniform = createDataset({ ...sizes, distribution: "uniform" })
  const counts = (rows: typeof skewed.reactions) => {
    const map = new Map<string, number>()
    for (const row of rows) {
      map.set(row.commentId, (map.get(row.commentId) ?? 0) + 1)
    }
    return map
  }
  const hot = counts(skewed.reactions)
  expect(hot.size).toBeLessThan(sizes.comments)
  expect(Math.max(...hot.values())).toBeGreaterThan(5 * Math.max(...counts(uniform.reactions).values()))
})

it("keeps references, unique keys and edit dates valid across seeds and sizes", () => {
  fc.assert(
    fc.property(
      fc.record({
        seed: fc.integer(),
        subjects: fc.integer({ min: 1, max: 20 }),
        authors: fc.integer({ min: 1, max: 20 }),
        comments: fc.integer({ min: 1, max: 60 }),
        reactions: fc.integer({ min: 0, max: 200 }),
        distribution: fc.constantFrom("uniform", "skewed")
      }),
      (config) => {
        const { comments, reactions } = createDataset(config)
        const ids = comments.map((row) => row.id)
        assert.equal(new Set(ids).size, config.comments)
        assert.equal(comments.length, config.comments)
        assert.deepEqual(ids, [...ids].sort())
        assert.ok(new Set(comments.map((row) => row.authorName)).size <= config.authors)
        assert.ok(new Set(comments.map((row) => row.subjectId)).size <= config.subjects)
        for (const row of comments) {
          assert.ok(row.createdAt.getUTCFullYear() === 2025)
          assert.ok(!row.updatedAt || row.createdAt <= row.updatedAt)
        }
        assert.equal(reactions.length, config.reactions)
        assert.equal(new Set(reactions.map((row) => row.id)).size, config.reactions)
        const parents = new Set(ids)
        const places = new Set<string>()
        for (const row of reactions) {
          assert.ok(parents.has(row.commentId))
          places.add(row.commentId + ":" + row.place)
        }
        assert.equal(places.size, config.reactions)
      }
    ),
    { seed: 42, numRuns: 100 }
  )
})
