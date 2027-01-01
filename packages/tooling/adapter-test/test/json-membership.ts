import type { DatabaseAdapter } from "@better-apps/core"
import pg from "pg"
import { expect, it, onTestFinished } from "vite-plus/test"
import { connectionString } from "./postgres.js"

// Generated tables use jsonb. Existing PostgreSQL tables may use json, which has no equality operator.
async function usePlainJson(schema: string) {
  const client = new pg.Client({ connectionString })
  const alter = `ALTER TABLE ${pg.escapeIdentifier(schema)}.comment ALTER COLUMN metadata TYPE`
  await client.connect()
  onTestFinished(async () => {
    try {
      await client.query(alter + " jsonb USING metadata::jsonb")
    } finally {
      await client.end()
    }
  })
  await client.query(alter + " json USING metadata::json")
}

export function jsonStringFilterTests(open: () => DatabaseAdapter, postgresSchema?: string) {
  it.each([
    { operator: "eq", value: "ADA", ids: ["0"] },
    { operator: "ne", value: "ADA", ids: ["1", "2", "3"] },
    { operator: "in", value: ["ADA", "1"], ids: ["0", "1"] },
    { operator: "not_in", value: ["ADA", "1"], ids: ["2", "3"] },
    { operator: "in", value: ["ada", "1", "a", "b", "c"], ids: ["0", "1"] },
    { operator: "eq", value: "1", ids: ["1"], schema: postgresSchema }
  ] as const)("compares top-level JSON strings with case-insensitive $operator $value", async (sample) => {
    if ("schema" in sample && sample.schema) {
      await usePlainJson(sample.schema)
    }
    const { operator, value, ids } = sample
    const db = open()
    const model = "comment"
    await db.createMany({
      model,
      data: ["Ada", "1", 1, "Adams", null, "ADA"].map((metadata, i) => ({
        id: String(i),
        subjectId: i === 5 ? "outside" : "s",
        body: "Hi",
        metadata
      }))
    })
    const rows = await db.findMany({
      model,
      where: [
        { field: "subjectId", value: "s" },
        { field: "metadata", operator, value, mode: "insensitive" }
      ],
      select: ["id"],
      sortBy: { field: "id", direction: "asc" }
    })
    expect(rows.map((row) => row.id)).toEqual(ids)
  })
}

export function jsonMembershipTests(open: () => DatabaseAdapter, postgresSchema?: string) {
  const model = "comment"
  const strings = { kind: "string", value: ["a", "1"], other: 1 }
  it.each([
    strings,
    { kind: "number", value: [1, 2], other: "1" },
    { kind: "array", value: [[1, 2], ["a"]], other: [2, 1] },
    { kind: "object", value: [{ a: 1 }, { a: 2 }], other: { a: "1" } },
    ...(postgresSchema ? [{ ...strings, kind: "string on a PostgreSQL json column", schema: postgresSchema }] : [])
  ])("compares each top-level JSON $kind in membership filters independently", async (sample) => {
    if ("schema" in sample) {
      await usePlainJson(sample.schema)
    }
    const { value, other } = sample
    const db = open()
    await db.createMany({
      model,
      data: [...value, other, null, value[1]].map((metadata, i) => ({
        id: String(i),
        subjectId: i === 4 ? "outside" : "s",
        body: "Hi",
        metadata
      }))
    })
    const ids = async (operator: "in" | "not_in") => {
      const rows = await db.findMany({
        model,
        where: [
          { field: "subjectId", value: "s" },
          { field: "metadata", operator, value }
        ],
        select: ["id"],
        sortBy: { field: "id", direction: "asc" }
      })
      return rows.map((row) => row.id)
    }
    expect(await ids("in")).toEqual(["0", "1"])
    expect(await ids("not_in")).toEqual(["2"])
  })
}
