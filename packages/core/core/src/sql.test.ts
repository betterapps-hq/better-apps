import { expect, it } from "vite-plus/test"
import { adapterTestSchema as schema } from "../../../tooling/adapter-test/src/index.js"
import { sqlAdapter, type SqlConnection } from "./sql.js"

function capture(matched = 1) {
  const calls: { sql: string; parameters: unknown[] }[] = []
  const client: SqlConnection = {
    client: {},
    async query(sql, parameters) {
      calls.push({ sql, parameters })
      return [{ id: "winner" }]
    },
    async execute(sql, parameters) {
      calls.push({ sql, parameters })
      return matched
    },
    transaction: (run) => run(client),
    bind: () => client
  }
  return { calls, client }
}

it("keeps the indexed MySQL id bare and binds the complete guard before reading the winner", async () => {
  const { calls, client } = capture()
  const db = sqlAdapter("test", client, { provider: "mysql" })({ schema })
  const id = "winner"
  await db.incrementOne({
    model: "comment",
    where: [
      { field: "id", value: id },
      { field: "score", value: 0 }
    ],
    increment: { score: 1 }
  })
  expect(calls).toHaveLength(2)
  expect(calls[0]!.sql).toContain("t0.`id`=? COLLATE utf8mb4_bin")
  expect(calls[0]!.parameters.slice(-3)).toEqual([1, id, 0])
  expect(calls[1]!.parameters).toEqual([id])
})

it("binds repeated SQLite cursor values after the filter, including literal search text", async () => {
  const { calls, client } = capture()
  const db = sqlAdapter("test", client, { provider: "sqlite" })({ schema })
  const text = "A'_%"
  await db.findMany({
    model: "comment",
    where: [{ field: "body", operator: "ends_with", value: text }],
    sortBy: [
      { field: "score", direction: "asc" },
      { field: "id", direction: "desc" }
    ],
    after: { score: 7, id: "id" },
    offset: 1
  })
  expect(calls[0]!.sql).not.toContain(text)
  expect(calls[0]!.parameters).toEqual([text, text, 7, 7, "id", 1])
})

it.each(["mysql", "sqlite"] as const)("rejects a PostgreSQL namespace on %s", (provider) => {
  expect(() => sqlAdapter("test", capture().client, { provider, schemaName: "other" })).toThrow(/schemaName/)
})

it("rechecks related rows after locking a MySQL target and skips readback if the guard fails", async () => {
  const { client, calls } = capture(0)
  const db = sqlAdapter("test", client, { provider: "mysql" })({ schema })
  const result = await db.update({
    model: "comment",
    where: [{ field: "commentId", from: "reaction", matches: [{ field: "emoji", value: "yes" }] }],
    update: { body: "changed" }
  })
  expect(result).toBeNull()
  expect(calls).toHaveLength(2)
  expect(calls[0]!.sql).toContain("FOR UPDATE")
  expect(calls[1]!.sql).toContain("EXISTS")
  expect(calls[1]!.parameters.slice(-2)).toEqual(["yes", "winner"])
})
