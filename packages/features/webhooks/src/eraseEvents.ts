// Erases what was sent about something that the app deleted.
import type { DatabaseAdapter, Where } from "better-apps"
import { deliveryModel, eventModel, eventSubjectModel, type EventRow } from "./schema.js"
import { isIn, isNot } from "./where.js"

/** What an erased event's row still says, next to its id and times. */
const erased: Pick<EventRow, "type" | "orgId" | "author" | "data"> = { type: "", orgId: null, author: null, data: null }

/** Holds for the events that weren't erased. */
export const isKept: Where = isNot("type", "")

/**
 * Erases events with their deliveries, so what still waits is never sent. Their ids stay until the log is cleaned up:
 * core hands over an event again when another of its handlers failed, and it would go out once more if nobody knew it.
 */
export async function eraseEvents(db: DatabaseAdapter, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) {
    return
  }
  await db.batch([
    { type: "updateMany", model: eventModel, where: [isIn("id", ids)], update: erased },
    { type: "deleteMany", model: deliveryModel, where: [isIn("eventId", ids)] },
    { type: "deleteMany", model: eventSubjectModel, where: [isIn("eventId", ids)] }
  ])
}
