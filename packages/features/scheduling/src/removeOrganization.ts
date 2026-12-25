import type { WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import { engineOf, isPresent, unique, type Context } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { keepNumbers } from "./numbers.js"
import { pagesOf } from "./pagesOf.js"
import type { RemovalStep } from "./removePeople.js"
import { attendeeModel, bookingModel, eventModel, eventTypeModel, type AttendeeRow } from "./schema.js"

/** The rows a part deletes, and what goes with them. */
const deletedAtOnce = 20
/** The people a part takes out of them. Each can leave a number, a message and a booking. */
const peopleAtOnce = 100
/** The rows that go in one statement. D1 takes 100 values in it. */
const idsAtOnce = 80

/** Deletes a part of an organization's events with their bookings, or of its event types. */
export async function removeOrganization(
  config: Config,
  context: Context,
  { orgId }: Parsed<"removeOrganization">
): Promise<RemovalStep> {
  const engine = engineOf(config, context)
  const { db, emit } = engine
  const page = async (model: string) =>
    (
      await db.findMany<{ id: string }>({
        model,
        where: [{ field: "orgId", value: orgId }],
        limit: deletedAtOnce,
        select: ["id"]
      })
    ).map(({ id }) => id)
  const remove = (model: string, ids: readonly string[]): WriteOperation[] =>
    pagesOf(ids, idsAtOnce).map((value) => ({
      type: "deleteMany",
      model,
      where: [{ field: "id", operator: "in", value }]
    }))

  const eventIds = await page(eventModel)
  if (eventIds.length > 0) {
    const gone = await db.findMany<AttendeeRow>({
      model: attendeeModel,
      where: [{ field: "eventId", operator: "in", value: eventIds }],
      limit: peopleAtOnce
    })
    const bookingIds = unique(gone.map(({ bookingId }) => bookingId).filter(isPresent))
    const numbers = await keepNumbers(engine, gone)
    // An event goes once nobody is left in it, so one with very many people takes several parts.
    const emptied = gone.length < peopleAtOnce ? eventIds : []
    emptied.forEach((eventId) => emit("event.removed", { eventId, orgId }))
    bookingIds.forEach((bookingId) => emit("booking.removed", { bookingId, orgId }))
    const places = gone.map(({ id }) => id)
    await db.batch([
      ...remove(attendeeModel, places),
      ...remove(eventModel, emptied),
      ...remove(bookingModel, bookingIds),
      ...numbers
    ])
    return { done: false }
  }
  const eventTypeIds = await page(eventTypeModel)
  eventTypeIds.forEach((eventTypeId) => emit("eventType.removed", { eventTypeId, orgId }))
  if (eventTypeIds.length === deletedAtOnce) {
    await db.batch(remove(eventTypeModel, eventTypeIds))
    return { done: false }
  }
  emit("organization.removed", { orgId })
  await db.batch(remove(eventTypeModel, eventTypeIds))
  return { done: true }
}
