import type { WriteOperation } from "better-apps"
import type { Config } from "./config.js"
import { engineOf, findIn, isPresent, unique, type Context, type Engine } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { numberRow, onlyNumbers } from "./numbers.js"
import { pagesOf } from "./pagesOf.js"
import type { RemovalStep } from "./removePeople.js"
import { attendeeModel, bookingModel, eventModel, eventTypeModel, type AttendeeRow } from "./schema.js"

/** The rows a part deletes, and what goes with them. */
const deletedAtOnce = 20
/** The rows that only keep a number and go in one statement. D1 takes 100 values in it. */
const forgottenAtOnce = 80

/** The rows that keep people's last numbers, once these are gone. Someone can still be booked somewhere else. */
async function keepNumbers({ db, now }: Engine, gone: readonly AttendeeRow[]): Promise<WriteOperation[]> {
  const kept = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "userId",
    gone.map(({ userId }) => userId).filter(isPresent),
    onlyNumbers
  )
  const highest = new Map<string, number>()
  for (const { userId, busyNumber } of [...gone, ...kept]) {
    if (userId !== null && busyNumber !== null) {
      highest.set(userId, Math.max(busyNumber, highest.get(userId) ?? 0))
    }
  }
  const isHighest = ({ userId, busyNumber }: AttendeeRow) => busyNumber === highest.get(userId ?? "")
  const missing = [...highest].filter(([userId]) => !kept.some((row) => row.userId === userId && isHighest(row)))
  const old = kept.filter((row) => !isHighest(row)).map(({ id }) => id)
  return [
    ...pagesOf(old, forgottenAtOnce).map((value) => ({
      type: "deleteMany" as const,
      model: attendeeModel,
      where: [{ field: "id", operator: "in" as const, value }]
    })),
    ...(missing.length > 0
      ? [
          {
            type: "createMany" as const,
            model: attendeeModel,
            data: missing.map(([userId, busyNumber]) => numberRow(userId, busyNumber, now))
          }
        ]
      : [])
  ]
}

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
    ids.length === 0 ? [] : [{ type: "deleteMany", model, where: [{ field: "id", operator: "in", value: ids }] }]

  const eventIds = await page(eventModel)
  if (eventIds.length > 0) {
    const gone = await findIn<AttendeeRow>(db, attendeeModel, "eventId", eventIds)
    const bookingIds = unique(gone.map(({ bookingId }) => bookingId).filter(isPresent))
    const numbers = await keepNumbers(engine, gone)
    eventIds.forEach((eventId) => emit("event.removed", { eventId, orgId }))
    bookingIds.forEach((bookingId) => emit("booking.removed", { bookingId, orgId }))
    // A number can only be kept once the row that had it is gone.
    await db.batch([...remove(eventModel, eventIds), ...remove(bookingModel, bookingIds), ...numbers])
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
