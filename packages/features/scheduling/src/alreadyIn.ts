import { findIn, isPresent, type Engine } from "./engine.js"
import { notRunOut, partOfIt } from "./load.js"
import type { Booker } from "./newEvent.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"

/** The accounts and addresses of people who are in an event. */
type Known = { userIds: Set<string | null>; emails: Set<string | null> }

type Named = Pick<Booker, "userId" | "email">

export const isAmong = ({ userIds, emails }: Known, { userId, email }: Named): boolean =>
  (userId !== null && userIds.has(userId)) || (email !== null && emails.has(email))

/** Finds out who of some people has a place in each of some events, or was asked to come, by account or address. */
export async function readAlreadyIn(
  { db, now }: Engine,
  eventIds: readonly string[],
  people: readonly Named[]
): Promise<(eventId: string) => Known> {
  const inEvents = [
    { field: "eventId", operator: "in" as const, value: eventIds },
    { field: "role", value: "attendee" },
    { field: "status", operator: "in" as const, value: partOfIt },
    ...notRunOut(now)
  ]
  const asked = eventIds.length > 0 ? people : []
  const [byAccount, bookings] = await Promise.all([
    findIn<Pick<AttendeeRow, "eventId" | "userId">>(
      db,
      attendeeModel,
      "userId",
      asked.map(({ userId }) => userId).filter(isPresent),
      inEvents,
      ["eventId", "userId"]
    ),
    findIn<Pick<BookingRow, "id" | "email">>(
      db,
      bookingModel,
      "email",
      asked.map(({ email }) => email).filter(isPresent),
      [{ from: attendeeModel, field: "bookingId", matches: inEvents }],
      ["id", "email"]
    )
  ])
  const emails = new Map(bookings.map(({ id, email }) => [id, email]))
  const byAddress = await findIn<Pick<AttendeeRow, "eventId" | "bookingId">>(
    db,
    attendeeModel,
    "bookingId",
    emails.keys(),
    inEvents,
    ["eventId", "bookingId"]
  )
  const inEvent =
    (id: string) =>
    ({ eventId }: Pick<AttendeeRow, "eventId">) =>
      eventId === id
  return (eventId) => ({
    userIds: new Set(byAccount.filter(inEvent(eventId)).map(({ userId }) => userId)),
    emails: new Set(byAddress.filter(inEvent(eventId)).map(({ bookingId }) => emails.get(bookingId ?? "") ?? null))
  })
}
