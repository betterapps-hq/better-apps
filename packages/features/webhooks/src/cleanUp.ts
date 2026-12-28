import type { DatabaseAdapter } from "better-apps"
import type { Config } from "./config.js"
import { eventModel } from "./schema.js"
import { after } from "./times.js"
import { isIn } from "./where.js"

const deletedAtOnce = 100
const partsPerRun = 20

/** Deletes events that are older than the log is kept, with their deliveries and attempts, also those that still wait. */
export async function cleanUp({ retentionMs }: Config, db: DatabaseAdapter): Promise<void> {
  for (let part = 0; part < partsPerRun; part += 1) {
    const old = await db.findMany<{ id: string }>({
      model: eventModel,
      where: [{ field: "createdAt", operator: "lt", value: after(new Date(), -retentionMs) }],
      sortBy: { field: "createdAt", direction: "asc" },
      limit: deletedAtOnce,
      select: ["id"]
    })
    if (old.length > 0) {
      const ids = old.map(({ id }) => id)
      await db.deleteMany({ model: eventModel, where: [isIn("id", ids)] })
    }
    if (old.length < deletedAtOnce) {
      return
    }
  }
}
