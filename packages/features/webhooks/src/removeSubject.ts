import type { RemovalStep } from "./calls"
import type { Config } from "./config"
import type { Context } from "./context"
import { deletedAtOnce } from "./deletePart"
import { eraseEvents } from "./eraseEvents"
import type { Parsed } from "./inputs"
import { eventSubjectModel, type EventSubjectRow } from "./schema"
import { is, isNot } from "./where"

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
