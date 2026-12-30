import { isSqlite } from "@better-apps/testing"
import { describe, expect, it } from "vite-plus/test"
import { setup } from "../test/app.js"
import { threadModel } from "./index.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const

/** How SQLite finds the threads each statement needs, for every statement that runs while `run` does. */
async function threadLookups({ database }: ReturnType<typeof setup>, run: () => Promise<unknown>) {
  const statements: string[] = []
  const stop = database.onStatement((sql) => void statements.push(sql))
  await run()
  stop()
  return statements
    .flatMap((sql) => database.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all())
    .map(({ detail }) => String(detail))
    .filter((detail) => new RegExp(`^(SCAN|SEARCH) ${threadModel}\\b`).test(detail))
}

describe.skipIf(!isSqlite)("the threads table's indexes", () => {
  type Api = ReturnType<typeof setup>["api"]
  type As = ReturnType<typeof setup>["as"]

  it.each<[string, (api: Api, as: As) => Promise<unknown>]>([
    [
      "counting",
      async (api, as) => api.countThreads({ subjectType: "invoice", subjectIds: ["inv-1", "inv-2"] }, as("ada"))
    ],
    ["moving", async (api) => api.moveSubject({ ...onInvoice, toOrgId: "globex" })],
    ["removing", async (api) => api.removeSubject(onInvoice)],
    ["recounting", async (api) => api.recountThreads(onInvoice)]
  ])("find a record's threads without reading other records' when %s", async (_, run) => {
    const app = setup()
    await app.api.createThread({ ...onInvoice, comment: { body: "Hi" } }, app.as("bob"))
    const lookups = await threadLookups(app, async () => run(app.api, app.as))
    expect(lookups).toContainEqual(expect.stringContaining("(subjectType=? AND subjectId=?"))
    // Writes that follow find the page's threads by id.
    expect(lookups.filter((lookup) => !/\((subjectType=\? AND subjectId=\?|id=\?)/.test(lookup))).toEqual([])
  })

  it.each([
    ["lastActivityAt", "comment_thread_by_activity"],
    ["createdAt", "comment_thread_by_creation"]
  ] as const)("list a record's threads in their organization by %s", async (sort, index) => {
    const app = setup()
    expect(await threadLookups(app, async () => app.api.listThreads({ ...onInvoice, sort }, app.as("ada")))).toEqual([
      `SEARCH ${threadModel} USING INDEX ${index} (subjectType=? AND subjectId=? AND orgId=?)`
    ])
  })
})
