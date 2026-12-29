// Deletes what can be long a part at a time.
import type { DatabaseAdapter, Where } from "better-apps"
import { connectionModel, deliveryModel, destinationModel, receivedEventModel } from "./schema.js"
import { is, isIn } from "./where.js"

/** The most rows that go in one write, since D1 and SQLite let nobody else write meanwhile. */
export const deletedAtOnce = 500

/** Deletes up to 500 rows that match. Returns whether those were all of them. */
export async function deleteSome(db: DatabaseAdapter, model: string, where: readonly Where[]): Promise<boolean> {
  const rows = await db.findMany<{ id: string }>({ model, where, limit: deletedAtOnce, select: ["id"] })
  if (rows.length > 0) {
    const ids = rows.map(({ id }) => id)
    await db.deleteMany({ model, where: [isIn("id", ids)] })
  }
  return rows.length < deletedAtOnce
}

const logs = {
  [destinationModel]: { model: deliveryModel, field: "destinationId" },
  [connectionModel]: { model: receivedEventModel, field: "connectionId" }
}

/**
 * Deletes a part of the log of a destination or connection that was removed, or that itself once its log is gone.
 * Returns whether it's all gone.
 */
export async function deletePart(db: DatabaseAdapter, model: keyof typeof logs, id: string): Promise<boolean> {
  const log = logs[model]
  if (!(await deleteSome(db, log.model, [is(log.field, id)]))) {
    return false
  }
  await db.deleteMany({ model, where: [is("id", id)] })
  return true
}
