import { findIn, isPresent, once, readVerifiedEmails, type Engine } from "./engine.js"
import { notRunOut, partOfIt, type ReadOwn } from "./load.js"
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

/**
 * Reads the places that some people with an account have in some events, the ones with their account first. A host can
 * have invited them by their address, so they're found by that too, when their provider has checked that it's theirs.
 */
export function placesOf(
  { db, identity }: Engine,
  userIds: readonly string[]
): (eventIds: readonly string[]) => Promise<(userId: string) => AttendeeRow[]> {
  const readEmails = once(async () => readVerifiedEmails(identity, userIds))
  return async (eventIds) => {
    const emails = eventIds.length > 0 ? await readEmails() : new Map<string, string>()
    const read = async (field: "userId" | "email", value: string[]) =>
      value.length === 0
        ? []
        : findIn<AttendeeRow>(db, attendeeModel, "eventId", eventIds, [
            { field, operator: "in", value },
            { field: "role", value: "attendee" },
            { field: "status", operator: "in", value: partOfIt }
          ])
    const [byAccount, byAddress] = await Promise.all([
      read("userId", [...userIds]),
      read("email", [...emails.values()])
    ])
    return (userId) => [
      ...byAccount.filter((place) => place.userId === userId),
      ...byAddress.filter(({ email }) => email !== null && email === emails.get(userId))
    ]
  }
}

/** Reads the places that someone has in some events. Without an account, nobody knows which are theirs. */
export function placesOfOne(engine: Engine, userId: string | null): ReadOwn {
  if (userId === null) {
    return async () => []
  }
  const read = placesOf(engine, [userId])
  return async (events) => (await read(events.map(({ id }) => id)))(userId)
}

/** The account of whoever made a booking. One made without signing in is the caller's when it has their address. */
export async function accountOf(
  { actor, verifiedEmail }: Engine,
  { userId, email }: BookingRow
): Promise<string | null> {
  const isCallers = userId === null && email !== null && email === (await verifiedEmail())
  return isCallers ? (actor?.userId ?? null) : userId
}
