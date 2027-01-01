import { defineFeature } from "better-apps"
import { sql } from "drizzle-orm"
import { describe, expect, it } from "vite-plus/test"
import { registerCases } from "../../adapter-test/test/selection.js"
import { countsQueries, isSqlite, limitQueries } from "./databases.js"
import { createTestApp } from "./index.js"

const notes = defineFeature({ id: "notes", schema: { note: { fields: { text: { type: "string" } } } } })

function setup(most?: number) {
  const { app, database } = createTestApp({ features: [notes] })
  /** Makes some queries, one after the other. */
  const query = async (times: number) => {
    for (let made = 0; made < times; made += 1) {
      await app.db.count({ model: "notes.note" })
    }
  }
  return { app, database, query, inRequest: limitQueries(database, most) }
}

/** Why a request was refused. Drizzle keeps that as the cause of its own error, but not on D1. */
async function refusal(request: Promise<unknown>): Promise<string> {
  const error = await request.then(
    () => new Error("It wasn't refused."),
    (reason: Error) => reason
  )
  return error.cause instanceof Error ? error.cause.message : error.message
}

const tooMany = "Too many queries for one request."

registerCases(countsQueries, () => {
  describe("limitQueries, where queries are counted", () => {
    it("gives a request's answer and how many queries it took", async () => {
      const { query, inRequest } = setup()
      await query(2)
      const answer = await inRequest(async () => query(3).then(() => "done"))
      expect(answer).toEqual({ result: "done", queries: 3 })
    })

    it("allows a request 1,000 queries, and refuses the next", async () => {
      const { query, inRequest } = setup()
      expect(await inRequest(async () => query(1000))).toMatchObject({ queries: 1000 })
      expect(await refusal(inRequest(async () => query(1001)))).toBe(tooMany)
    })

    it("counts a batch as one", async () => {
      const { app, inRequest } = setup()
      const write = (text: string) => ({ type: "create", model: "notes.note", data: { text } }) as const
      const { queries } = await inRequest(async () => app.db.batch([write("one"), write("two"), write("three")]))
      expect(queries).toBe(1)
    })

    it("takes another limit for every request, or for one", async () => {
      const { query, inRequest } = setup(2)
      expect(await refusal(inRequest(async () => query(3)))).toBe(tooMany)
      expect(await inRequest(async () => query(3), 3)).toMatchObject({ queries: 3 })
      expect(await refusal(inRequest(async () => query(3)))).toBe(tooMany)
    })

    it("counts requests that run at once each by itself", async () => {
      const { query, inRequest } = setup(4)
      const answers = await Promise.all([1, 2, 3, 4].map(async (times) => inRequest(async () => query(times))))
      expect(answers.map(({ queries }) => queries)).toEqual([1, 2, 3, 4])
    })

    it("doesn't limit what a request leaves running after its answer", async () => {
      const { query, inRequest } = setup(1)
      let later = Promise.resolve()
      await inRequest(async () => {
        // A timer only runs once the answer is there.
        later = new Promise<void>((resolve) => setTimeout(resolve)).then(async () => query(5))
      })
      await expect(later).resolves.toBeUndefined()
    })

    it("says how many queries a request made since the last lap", async () => {
      const { query, inRequest } = setup()
      const { result } = await inRequest(async () => {
        await query(2)
        const first = inRequest.lap()
        await query(3)
        return [first, inRequest.lap(), inRequest.lap()]
      })
      expect(result).toEqual([2, 3, 0])
      expect(inRequest.lap()).toBe(0)
    })

    registerCases(isSqlite, () => {
      it("refuses a statement with more values or text than D1 takes", async () => {
        const { database, inRequest } = setup()
        const values = Array.from({ length: 101 }, (_, index) => sql`${index}`)
        expect(
          await refusal(inRequest(async () => database.db.all(sql`SELECT 1 WHERE 1 IN (${sql.join(values, sql`, `)})`)))
        ).toMatch(/^101 values in one statement: SELECT/)
        expect(
          await refusal(inRequest(async () => database.db.all(sql.raw(`SELECT 1 /* ${"a".repeat(100_000)} */`))))
        ).toMatch(/^\d{6} characters in one statement: SELECT/)
      })
    })
  })
})
registerCases(!countsQueries, () => {
  describe("limitQueries, where queries aren't counted", () => {
    it("runs the request without a limit", async () => {
      const { query, inRequest } = setup(1)
      expect(await inRequest(async () => query(3).then(() => "done"))).toEqual({ result: "done", queries: 0 })
    })
  })
})
