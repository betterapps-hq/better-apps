import { generateSchema } from "@better-apps/cli"
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { isSqlite } from "@better-apps/testing/database"
import { drizzle as drizzleMysql } from "drizzle-orm/mysql-proxy"
import { drizzle as drizzlePg } from "drizzle-orm/pg-proxy"
import { describe, expect, it } from "vite-plus/test"
import { setup } from "../test/app.js"
import { attachments, memoryStorage } from "./index.js"

describe("the attachments tables", () => {
  it.skipIf(!isSqlite)("find a person's files and attachments by index when they go to another user", async () => {
    const { api, database } = setup()
    const statements: string[] = []
    const stop = database.onStatement((sql) => void statements.push(sql))
    await api.moveUser({ userId: "solo", toUserId: "bob" })
    stop()
    const updates = statements.filter((sql) => sql.startsWith('update "btapAttachments'))
    const plans = updates.flatMap((sql) => database.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all())
    expect(plans.map(({ detail }) => detail)).toEqual([
      expect.stringContaining("INDEX btapAttachmentsFile_owner_createdAt_idx (owner=?)"),
      expect.stringContaining("INDEX btapAttachmentsFile_createdBy_status_idx (createdBy=?)"),
      expect.stringContaining("INDEX btapAttachmentsAttachment_createdBy_idx (createdBy=?)")
    ])
  })

  it.each([
    [
      "PostgreSQL",
      drizzleAdapter(
        drizzlePg(async () => ({ rows: [] })),
        { provider: "pg" }
      )
    ],
    [
      "MySQL",
      drizzleAdapter(
        drizzleMysql(async () => ({ rows: [] })),
        { provider: "mysql" }
      )
    ]
  ])("store sizes over 2 GB on %s", async (_, database) => {
    const feature = attachments({ storage: memoryStorage(), subjects: { invoice: {} } })
    const { code } = await generateSchema({ database, features: [feature] })
    expect(code).toMatch(/size: bigint\(["']size["'], \{ mode: ["']number["'] \}\)\.notNull\(\)/)
  })

  it("read a size over 2 GB back as a number", async () => {
    const { api, as, app } = setup({ maxSize: 5_000_000_000 })
    const size = 3_000_000_000
    const { file } = await api.createUpload(
      { subjectType: "booking", name: "film.mp4", contentType: "video/mp4", size },
      as("bob")
    )
    expect(await app.db.findOne({ model: "attachments.file", where: [{ field: "id", value: file.id }] })).toMatchObject(
      {
        size
      }
    )
  })
})
