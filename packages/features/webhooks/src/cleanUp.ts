// Deletes what's older than the log is kept, a part at a time.
import type { Where } from "better-apps"
import { eventModel, receivedEventModel } from "./schema.js"
import { after, dayMs } from "./times.js"
import type { Run } from "./turn.js"
import { isBefore, isIn, isNot } from "./where.js"

const deletedAtOnce = 100
const partsPerRun = 20
/** How much longer something that still waits for the app's code is kept: longer than all of its tries take. */
const extraMs = 4 * dayMs

/** Deletes the oldest rows that match, up to 2,000 in one run. */
async function deleteOld({ tools: { db }, canStart }: Run, model: string, where: Where[]): Promise<void> {
  for (let part = 0; part < partsPerRun && canStart(); part += 1) {
    const old = await db.findMany<{ id: string }>({
      model,
      where,
      sortBy: { field: "createdAt", direction: "asc" },
      limit: deletedAtOnce,
      select: ["id"]
    })
    if (old.length > 0) {
      const ids = old.map(({ id }) => id)
      await db.deleteMany({ model, where: [isIn("id", ids)] })
    }
    if (old.length < deletedAtOnce) {
      return
    }
  }
}

/** Deletes old events with their deliveries and attempts, also those that still wait. */
export async function cleanUp(run: Run): Promise<void> {
  await deleteOld(run, eventModel, [isBefore("createdAt", after(new Date(), -run.config.retentionMs))])
}

/** Deletes what came in long ago. What still waits stays longer, in case its source is back in the code. */
export async function cleanUpReceived(run: Run): Promise<void> {
  const oldest = after(new Date(), -run.config.retentionMs)
  await deleteOld(run, receivedEventModel, [
    isBefore("createdAt", oldest),
    { anyOf: [[isNot("status", "pending")], [isBefore("createdAt", after(oldest, -extraMs))]] }
  ])
}
