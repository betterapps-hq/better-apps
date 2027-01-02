import type { WriteOperation } from "better-apps"
import { requireDestination } from "./access"
import type { Config } from "./config"
import type { Context } from "./context"
import { deletePart } from "./deletePart"
import { readDestination } from "./destinations"
import type { Parsed } from "./inputs"
import { destinationModel, secretModel, subscriptionModel } from "./schema"
import { is, isIn } from "./where"

/** Takes destinations away at once, with their secrets and tokens. Runs delete their logs, a part at a time. */
export function toRemovalWrites(destinationIds: readonly string[]): WriteOperation[] {
  const now = new Date()
  return [
    {
      type: "updateMany",
      model: destinationModel,
      where: [isIn("id", destinationIds), is("removedAt", null)],
      update: { status: "disabled", encryptedCredentials: null, removedAt: now, nextSendTime: now }
    },
    { type: "deleteMany", model: subscriptionModel, where: [isIn("destinationId", destinationIds)] },
    { type: "deleteMany", model: secretModel, where: [isIn("destinationId", destinationIds)] }
  ]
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
    await deletePart(db, destinationModel, row.id)
  }
}
