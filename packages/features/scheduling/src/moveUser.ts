import type { Where, WriteOperation } from "better-apps"
import { changeBooking, changePlace } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, findIn, isPresent, type Context } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { makeChange } from "./makeChange.js"
import { readNumbers, takeNextNumbers } from "./numbers.js"
import type { RemovalStep } from "./removePeople.js"
import { attendeeModel, bookingModel, eventModel, logModel, type AttendeeRow, type BookingRow } from "./schema.js"

/** The bookings a part moves, each with all of its dates. */
const movedAtOnce = 10

/** Moves what one account booked to another, such as an anonymous one's to the one they sign up with. */
export async function moveUser(
  config: Config,
  context: Context,
  { fromUserId, toUserId }: Parsed<"moveUser">
): Promise<RemovalStep> {
  const engine = engineOf(config, context)
  const { db } = engine
  return makeChange(engine, async (draft) => {
    await readNumbers(draft, [toUserId])
    const bookings = await db.findMany<BookingRow>({
      model: bookingModel,
      where: [{ field: "userId", value: fromUserId }],
      limit: movedAtOnce
    })
    const ids = bookings.map(({ id }) => id)
    const places = await findIn<AttendeeRow>(db, attendeeModel, "bookingId", ids)
    for (const booking of bookings) {
      changeBooking(draft, booking, { userId: toUserId })
    }
    for (const place of places) {
      changePlace(draft, place, { userId: toUserId, busyNumber: null })
    }
    // One number for all of it, so whoever books something for them at this moment looks again.
    if (places.some(({ busyTo }) => busyTo !== null)) {
      takeNextNumbers(draft, [toUserId])
    }
    if (ids.length > 0) {
      const eventIds = places.map(({ eventId }) => eventId).filter(isPresent)
      const move = (model: string, field: string, where: Where): WriteOperation => ({
        type: "updateMany",
        model,
        where: [where, { field, value: fromUserId }],
        update: { [field]: toUserId }
      })
      draft.first.push(
        move(logModel, "userId", { field: "bookingId", operator: "in", value: ids }),
        move(bookingModel, "endedById", { field: "id", operator: "in", value: ids }),
        move(attendeeModel, "endedById", { field: "eventId", operator: "in", value: eventIds }),
        move(eventModel, "endedById", { field: "id", operator: "in", value: eventIds })
      )
    }
    return { done: bookings.length < movedAtOnce }
  })
}
