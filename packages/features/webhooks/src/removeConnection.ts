import type { WriteOperation } from "better-apps"
import { requireConnection } from "./access.js"
import type { Config } from "./config.js"
import { readConnection } from "./connections.js"
import type { Context } from "./context.js"
import { deletePart } from "./deletePart.js"
import type { Parsed } from "./inputs.js"
import { connectionModel, secretModel } from "./schema.js"
import type { Run } from "./turn.js"
import { hasTime, is, isIn } from "./where.js"

/** Takes connections away at once, with their secrets. Runs delete their logs, a part at a time. */
export function toConnectionRemovalWrites(connectionIds: readonly string[]): WriteOperation[] {
  return [
    {
      type: "updateMany",
      model: connectionModel,
      where: [isIn("id", connectionIds), is("removedAt", null)],
      update: { removedAt: new Date() }
    },
    { type: "deleteMany", model: secretModel, where: [isIn("connectionId", connectionIds)] }
  ]
}

export async function removeConnection(
  config: Config,
  context: Context,
  { connectionId }: Parsed<"connection">
): Promise<void> {
  const { db, emit } = context
  const row = await requireConnection(config, context, connectionId)
  emit("connection.removed", { connection: await readConnection(config, db, row) })
  // Of two people who remove it at the same moment, one does, and the app hears it once.
  if (await db.batchWith({ queries: [], operations: toConnectionRemovalWrites([row.id]) })) {
    await deletePart(db, connectionModel, row.id)
  }
}

/** How many removed connections a run reads at a time. */
const pageSize = 50

/** Deletes the logs of removed connections, those that were removed first before the others. */
export async function deleteRemovedConnections({ tools: { db }, canStart }: Run): Promise<void> {
  while (canStart()) {
    const removed = await db.findMany<{ id: string }>({
      model: connectionModel,
      where: [hasTime("removedAt")],
      sortBy: { field: "removedAt", direction: "asc" },
      limit: pageSize,
      select: ["id"]
    })
    for (const { id } of removed) {
      let isGone = false
      while (!isGone && canStart()) {
        isGone = await deletePart(db, connectionModel, id)
      }
    }
    if (removed.length < pageSize) {
      return
    }
  }
}
