import type { DatabaseAdapter, WriteOperation } from "better-apps"
import { requireDestination } from "./access.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { readDestination } from "./destinations.js"
import type { Parsed } from "./inputs.js"
import { deliveryModel, destinationModel, secretModel, subscriptionModel } from "./schema.js"
import { is, isIn } from "./where.js"

/** The most rows of a log that go in one write, since D1 and SQLite let nobody else write meanwhile. */
export const deletedAtOnce = 500

/** Takes destinations away at once, with their secrets. Runs delete their logs, a part at a time. */
export function toRemovalWrites(destinationIds: readonly string[]): WriteOperation[] {
  const now = new Date()
  return [
    {
      type: "updateMany",
      model: destinationModel,
      where: [isIn("id", destinationIds), is("removedAt", null)],
      update: { status: "disabled", removedAt: now, nextSendTime: now }
    },
    { type: "deleteMany", model: subscriptionModel, where: [isIn("destinationId", destinationIds)] },
    { type: "deleteMany", model: secretModel, where: [isIn("destinationId", destinationIds)] }
  ]
}

/** Deletes a part of a removed destination's log, or the destination once that's gone. Returns whether it's all gone. */
export async function deletePart(db: DatabaseAdapter, destinationId: string): Promise<boolean> {
  const rows = await db.findMany<{ id: string }>({
    model: deliveryModel,
    where: [is("destinationId", destinationId)],
    limit: deletedAtOnce,
    select: ["id"]
  })
  if (rows.length > 0) {
    await db.deleteMany({
      model: deliveryModel,
      where: [
        isIn(
          "id",
          rows.map(({ id }) => id)
        )
      ]
    })
  }
  if (rows.length === deletedAtOnce) {
    return false
  }
  await db.deleteMany({ model: destinationModel, where: [is("id", destinationId)] })
  return true
}

export async function removeDestination(
  config: Config,
  context: Context,
  { destinationId }: Parsed<"destination">
): Promise<void> {
  const { db, emit } = context
  const row = await requireDestination(config, context, destinationId)
  const destination = await readDestination(db, row)
  emit("destination.removed", { destination })
  // Of two people who remove it at the same moment, one does, and the app hears it once.
  if (await db.batchWith({ queries: [], operations: toRemovalWrites([row.id]) })) {
    await deletePart(db, row.id)
  }
}
