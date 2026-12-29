import type { RemovalStep } from "./calls.js"
import type { Config } from "./config.js"
import type { Context } from "./context.js"
import { deletedAtOnce } from "./deletePart.js"
import type { Parsed } from "./inputs.js"
import { eventModel, eventSubjectModel, type EventSubjectRow } from "./schema.js"
import { is, isIn } from "./where.js"

/**
 * Deletes a part of the events about a record that the app deleted, from the log of every destination. What still waits
 * goes too, so it's never sent.
 */
export async function removeSubject(
  _config: Config,
  { db }: Context,
  { subjectType, subjectId }: Parsed<"subject">
): Promise<RemovalStep> {
  const rows = await db.findMany<Pick<EventSubjectRow, "eventId">>({
    model: eventSubjectModel,
    where: [is("subjectId", subjectId), is("subjectType", subjectType)],
    limit: deletedAtOnce,
    select: ["eventId"]
  })
  if (rows.length > 0) {
    const ids = rows.map(({ eventId }) => eventId)
    await db.deleteMany({ model: eventModel, where: [isIn("id", ids)] })
  }
  return { done: rows.length < deletedAtOnce }
}
