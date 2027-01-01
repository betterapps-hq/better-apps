import { expect, it } from "vite-plus/test"
import { compareTests } from "../scripts/upstream-changes.js"

const suites = [
  { include: ["packages/core/**/*.test.ts"], review: ["factory.test.ts"] },
  { include: ["e2e/adapter/test/drizzle*/**/*.ts"], review: ["drizzle-adapter.test.ts"] }
]
function tree(entries: Record<string, string>) {
  return { truncated: false, tree: Object.entries(entries).map(([path, sha]) => ({ type: "blob", path, sha })) }
}

it("reports new, changed and removed upstream tests even if no forked source changed", () => {
  const base = tree({
    "packages/core/a.test.ts": "old",
    "packages/core/stable.test.ts": "same",
    "e2e/adapter/test/drizzle-adapter/old.ts": "removed"
  })
  const target = tree({
    "packages/core/a.test.ts": "new",
    "packages/core/stable.test.ts": "same",
    "packages/core/src/new.test.ts": "created",
    "packages/core/src/index.ts": "unrelated"
  })
  expect(compareTests(suites, base, target)).toEqual([
    {
      review: ["factory.test.ts"],
      changes: ["changed packages/core/a.test.ts", "added packages/core/src/new.test.ts"]
    },
    { review: ["drizzle-adapter.test.ts"], changes: ["removed e2e/adapter/test/drizzle-adapter/old.ts"] }
  ])
  expect(compareTests(suites, target, target)).toEqual([])
})

it("refuses to treat an incomplete GitHub tree as a set of deleted tests", () => {
  const complete = tree({ "packages/core/a.test.ts": "abc" })
  const partial = { truncated: true, tree: [] }
  expect(() => compareTests(suites, complete, partial)).toThrow(/incomplete/)
  expect(() => compareTests(suites, partial, complete)).toThrow(/incomplete/)
})
