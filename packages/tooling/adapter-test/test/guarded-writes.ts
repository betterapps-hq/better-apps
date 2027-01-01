// Adapted from Better Auth's Kysely and Drizzle PostgreSQL contention tests. See ../README.md and ../LICENSE.
import { setTimeout as delay } from "node:timers/promises"
import type { DatabaseAdapter } from "@better-apps/core"
import pg from "pg"
import { expect, it } from "vite-plus/test"
import { connectionString } from "./postgres.js"

export function guardedWriteTests(open: () => DatabaseAdapter, schemaName: string) {
  const model = "comment"
  const id = [{ field: "id", value: "a" }]
  const guarded = [...id, { field: "body", value: "pending" }]
  const operations = {
    "set-only transition": (db: DatabaseAdapter) =>
      db.incrementOne({ model, where: guarded, increment: {}, set: { body: "stale" } }),
    "non-keyed decrement": (db: DatabaseAdapter) =>
      db.incrementOne({ model, where: [{ field: "score", operator: "gt", value: 0 }], increment: { score: -1 } }),
    "keyed decrement": (db: DatabaseAdapter) =>
      db.incrementOne({
        model,
        where: [...id, { field: "score", operator: "gt", value: 0 }],
        increment: { score: -1 }
      }),
    consume: (db: DatabaseAdapter) => db.consumeOne({ model, where: guarded }),
    "non-keyed consume": (db: DatabaseAdapter) => db.consumeOne({ model, where: [{ field: "body", value: "pending" }] })
  }
  for (const [name, write] of Object.entries(operations)) {
    it(
      "rejects a blocked " + name + " when its guard changes",
      async () => {
        const db = open()
        await db.create({ model, data: { id: "a", subjectId: "s", body: "pending", score: 1 } })
        const blocker = new pg.Client({ connectionString })
        await blocker.connect()
        try {
          await blocker.query("BEGIN")
          await blocker.query(
            `UPDATE ${pg.escapeIdentifier(schemaName)}.comment SET body='claimed', score=0 WHERE id='a'`
          )
          // Inspect actual lock dependencies so a fast or slow client cannot change the interleaving.
          const pending = write(db)
          const settled = Promise.allSettled([pending])
          try {
            const deadline = Date.now() + 5000
            for (;;) {
              const { rowCount } = await blocker.query(
                "SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))"
              )
              if (rowCount) {
                break
              }
              if (Date.now() >= deadline) {
                throw new Error("No competing writer waited for the row lock.")
              }
              await Promise.race([
                delay(10),
                pending.then(() => {
                  throw new Error("Write completed before the row lock was released.")
                })
              ])
            }
            await blocker.query("COMMIT")
            expect(await pending).toBeNull()
            const { rows } = await blocker.query(`SELECT id,body,score FROM ${pg.escapeIdentifier(schemaName)}.comment`)
            expect(rows).toEqual([{ id: "a", body: "claimed", score: 0 }])
          } finally {
            await blocker.query("ROLLBACK")
            await settled
          }
        } finally {
          await blocker.end()
        }
      },
      15000
    )
  }
}
