import type { WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import { engineOf, isPresent, unique, type Context, type Engine } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { keepNumbers } from "./numbers.js"
import { pagesOf } from "./pagesOf.js"
import type { RemovalStep } from "./removePeople.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  eventTypeModel,
  resourceModel,
  scheduleModel,
  seriesModel,
  type AttendeeRow,
  type EventRow
} from "./schema.js"

/** The rows a part deletes, and what goes with them. */
const deletedAtOnce = 20
/** The people a part takes out of them. Each can leave a number, a message and a booking. */
const peopleAtOnce = 100
/** The rows that go in one statement. D1 takes 100 values in it. */
const idsAtOnce = 80

/** The bookings that only had some places that go. One with more dates goes with the last of them. */
async function endedWith({ db }: Engine, gone: readonly AttendeeRow[]): Promise<string[]> {
  const bookingIds = unique(gone.map(({ bookingId }) => bookingId).filter(isPresent))
  if (bookingIds.length === 0) {
    return []
  }
  const others = await db.findMany<Pick<AttendeeRow, "bookingId">>({
    model: attendeeModel,
    where: [
      { field: "bookingId", operator: "in", value: bookingIds },
      { field: "id", operator: "not_in", value: gone.map(({ id }) => id) }
    ],
    distinct: "bookingId",
    select: ["bookingId"]
  })
  return bookingIds.filter((id) => !others.some(({ bookingId }) => bookingId === id))
}

/**
 * Deletes a part of an organization's events with their bookings, or once those are gone of its series, its event types,
 * its resources and its locations' hours.
 */
export async function removeOrganization(
  config: Config,
  context: Context,
  { orgId }: Parsed<"removeOrganization">
): Promise<RemovalStep> {
  const engine = engineOf(config, context)
  const { db, emit } = engine
  const page = async <Row extends { id: string }>(model: string, select: (keyof Row & string)[]) =>
    db.findMany<Row>({ model, where: [{ field: "orgId", value: orgId }], limit: deletedAtOnce, select })
  const idsIn = async (model: string) => (await page<{ id: string }>(model, ["id"])).map(({ id }) => id)
  const remove = (model: string, ids: readonly string[]): WriteOperation[] =>
    pagesOf(ids, idsAtOnce).map((value) => ({
      type: "deleteMany",
      model,
      where: [{ field: "id", operator: "in", value }]
    }))

  const events = await page<Pick<EventRow, "id" | "lastNumber">>(eventModel, ["id", "lastNumber"])
  if (events.length > 0) {
    const gone = await db.findMany<AttendeeRow>({
      model: attendeeModel,
      where: [{ field: "eventId", operator: "in", value: events.map(({ id }) => id) }],
      limit: peopleAtOnce
    })
    const [bookingIds, numbers] = await Promise.all([endedWith(engine, gone), keepNumbers(engine, gone)])
    // An event goes once nobody is left in it, so one with very many people takes several parts.
    const emptied = gone.length < peopleAtOnce ? events : []
    emptied.forEach(({ id: eventId }) => emit("event.removed", { eventId, orgId }))
    bookingIds.forEach((bookingId) => emit("booking.removed", { bookingId, orgId }))
    const places = gone.map(({ id }) => id)
    await db.batch([
      ...remove(attendeeModel, places),
      // One that someone has booked since then stays for the next part, or their booking would be left without it.
      ...emptied.map(({ id, lastNumber }): WriteOperation => ({
        type: "deleteMany",
        model: eventModel,
        where: [
          { field: "id", value: id },
          { field: "lastNumber", value: lastNumber }
        ]
      })),
      ...remove(bookingModel, bookingIds),
      ...numbers
    ])
    return { done: false }
  }
  const seriesIds = await idsIn(seriesModel)
  if (seriesIds.length > 0) {
    seriesIds.forEach((seriesId) => emit("series.removed", { seriesId, orgId }))
    // The next part looks for events again, since one of these could have got its next date meanwhile.
    await db.batch(remove(seriesModel, seriesIds))
    return { done: false }
  }
  // Each of these can only go once nothing of the one before it is left, since that can point to it.
  const models = [eventTypeModel, resourceModel, scheduleModel]
  const ids = await Promise.all(models.map(idsIn))
  const [eventTypeIds = []] = ids
  const hasMore = ids.map((some) => some.length === deletedAtOnce)
  const isDone = !hasMore.includes(true)
  eventTypeIds.forEach((eventTypeId) => emit("eventType.removed", { eventTypeId, orgId }))
  if (isDone) {
    emit("organization.removed", { orgId })
  }
  await db.batch(
    models.flatMap((model, index) => (hasMore.slice(0, index).includes(true) ? [] : remove(model, ids[index] ?? [])))
  )
  return { done: isDone }
}
