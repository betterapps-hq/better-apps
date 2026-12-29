import type { RemovalStep } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { deletedAtOnce } from "./deletePart.js"
import { eraseEvents } from "./eraseEvents.js"
import type { Parsed } from "./inputs.js"
import { eventSubjectModel, type EventSubjectRow } from "./schema.js"
import { is, isNot } from "./where.js"

/**
 * Erases a part of the events about a record that the app deleted, from the log of every destination. What still waits
 * goes too, so it's never sent.
 */
export async function removeSubject(
  _config: Config,
  { db }: Context,
  { subjectType, subjectId, exceptEventId }: Parsed<"subject">
): Promise<RemovalStep> {
  const rows = await db.findMany<Pick<EventSubjectRow, "eventId">>({
    model: eventSubjectModel,
    where: [
      is("subjectId", subjectId),
      is("subjectType", subjectType),
      ...(exceptEventId === undefined ? [] : [isNot("eventId", exceptEventId)])
    ],
    limit: deletedAtOnce,
    select: ["eventId"]
  })
  await eraseEvents(
    db,
    rows.map(({ eventId }) => eventId)
  )
  return { done: rows.length < deletedAtOnce }
}
