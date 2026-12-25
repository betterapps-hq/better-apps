import { findIn, isPresent, type Engine } from "./engine.js"
import { notRunOut, partOfIt } from "./load.js"
import type { Booker } from "./newEvent.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"

/** Finds out who of some people has a place in an event, or was asked to come, by their account or address. */
export async function readAlreadyIn(
  { db, now }: Engine,
  eventId: string,
  people: readonly Pick<Booker, "userId" | "email">[]
): Promise<{ userIds: Set<string | null>; emails: Set<string | null> }> {
  const inEvent = [
    { field: "eventId", value: eventId },
    { field: "role", value: "attendee" },
    { field: "status", operator: "in" as const, value: partOfIt },
    ...notRunOut(now)
  ]
  const [places, bookings] = await Promise.all([
    findIn<Pick<AttendeeRow, "userId">>(
      db,
      attendeeModel,
      "userId",
      people.map(({ userId }) => userId).filter(isPresent),
      inEvent,
      ["userId"]
    ),
    findIn<Pick<BookingRow, "email">>(
      db,
      bookingModel,
      "email",
      people.map(({ email }) => email).filter(isPresent),
      [{ from: attendeeModel, field: "bookingId", matches: inEvent }],
      ["email"]
    )
  ])
  return {
    userIds: new Set(places.map(({ userId }) => userId)),
    emails: new Set(bookings.map(({ email }) => email))
  }
}
