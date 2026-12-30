import { drizzleAdapter } from "@better-apps/database-drizzle"
import { defineFeature, getFeatureTables, type DatabaseAdapterFactory } from "better-apps"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql-proxy"
import { drizzle } from "drizzle-orm/pg-proxy"
import { drizzle as drizzleSqlite } from "drizzle-orm/sqlite-proxy"
import { describe, expect, it } from "vite-plus/test"
import { generateSchema, generateTables } from "./index.js"

const comments = defineFeature({
  id: "comments",
  schema: {
    comment: {
      fields: {
        subjectType: { type: "string", required: true },
        subjectId: { type: "string", required: true },
        body: { type: "string", required: true },
        createdAt: { type: "date", required: true }
      },
      indexes: [{ fields: ["subjectType", "subjectId"] }]
    }
  }
})
const database = drizzleAdapter(
  drizzle(async () => ({ rows: [] })),
  { provider: "pg" }
)

describe("generateSchema", () => {
  it("generates a Drizzle schema with only feature tables", async () => {
    const { code, fileName } = await generateSchema({ database, features: [comments] })
    expect(fileName).toBe("./better-apps-schema.ts")
    expect(code).toContain('export const btapCommentsComment = pgTable(\n  "btap_comments_comment",')
    expect(code).toContain('index("btapCommentsComment_subjectType_subjectId_idx")')
    expect(code).toContain('export const btapEvent = pgTable(\n  "btap_event",')
    expect(code).not.toMatch(/export const (user|session|account|verification) =/)
  })

  it("follows the adapter's provider and naming", async () => {
    const sqlite = drizzleAdapter(
      drizzleSqlite(async () => ({ rows: [] })),
      { provider: "sqlite", camelCase: true }
    )
    const { code } = await generateSchema({ database: sqlite, features: [comments] })
    expect(code).toContain('export const btapCommentsComment = sqliteTable(\n  "btapCommentsComment",')
    expect(code).toContain('subjectType: text("subjectType")')
  })

  it("generates tables that are known already", async () => {
    const tables = getFeatureTables([comments])
    expect(await generateTables({ database, tables })).toEqual(await generateSchema({ database, features: [comments] }))
  })

  it("writes MySQL lists and JSON without the mode Drizzle's MySQL columns don't take", async () => {
    const mysql = drizzleAdapter(
      drizzleMysql(async () => ({ rows: [] })),
      { provider: "mysql" }
    )
    const notes = defineFeature({
      id: "notes",
      schema: { note: { fields: { tags: { type: "string[]" }, data: { type: "json" } } } }
    })
    const { code } = await generateSchema({ database: mysql, features: [notes] })
    expect(code).toContain('tags: text("tags")')
    expect(code).toContain('data: json("data")')
    expect(code).not.toContain("mode")
    expect((await generateSchema({ database: mysql, features: [comments] })).code).toContain(
      'export const btapCommentsComment = mysqlTable(\n  "btap_comments_comment",'
    )
  })

  it("makes MySQL's columns as long as their index allows", async () => {
    const text = { type: "string" } as const
    const fields = { a: text, b: text, c: text, d: text, e: text, note: text, at: { type: "date" } } as const
    const columnsWith = async (...indexes: [string, ...string[]][]) => {
      const places = defineFeature({
        id: "places",
        schema: { place: { fields, indexes: indexes.map((each) => ({ fields: each })) } }
      })
      const { code } = await generateSchema({
        database: drizzleAdapter(
          drizzleMysql(async () => ({ rows: [] })),
          { provider: "mysql" }
        ),
        features: [places]
      })
      const lengths = code?.matchAll(/(\w+): varchar\([^)]*length: (\d+)/g) ?? []
      return Object.fromEntries([...lengths].map(([, name, length]) => [name, Number(length)]))
    }
    // The other columns of an index don't count, and `note`, without one, is text of any length.
    expect(await columnsWith(["a", "b", "c", "at"])).toEqual({ id: 36, a: 255, b: 255, c: 255 })
    expect(await columnsWith(["a", "b", "c", "d"])).toEqual({ id: 36, a: 191, b: 191, c: 191, d: 191 })
    expect(await columnsWith(["a", "b", "c", "d", "e"], ["a"])).toEqual({
      id: 36,
      a: 153,
      b: 153,
      c: 153,
      d: 153,
      e: 153
    })
  })

  it("names unsupported adapters", async () => {
    const custom = (() => ({ id: "custom" })) as unknown as DatabaseAdapterFactory
    await expect(generateSchema({ database: custom, features: [comments] })).rejects.toThrow(
      'can\'t generate a schema for the "custom" adapter'
    )
  })
})
