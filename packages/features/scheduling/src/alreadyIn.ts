import { findIn, isPresent, once, readVerifiedEmails, unique, type Engine } from "./engine.js"
import { hasRunOut, notRunOut, partOfIt, type ReadOwn } from "./load.js"
import type { Booker } from "./newEvent.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"

type Named = Pick<Booker, "userId" | "email">

/** Who's in an event, or was asked to come. */
export type Known = { has: (person: Named) => boolean; add: (person: Named) => void }

/**
 * Finds out who of some people has a place in each of some events, or was asked to come. Someone with an account is found
 * by that, or by an address that their provider has checked, whatever else their booking says.
 */
export async function readAlreadyIn(
  { db, identity, now }: Engine,
  eventIds: readonly string[],
  people: readonly Named[]
): Promise<(eventId: string) => Known> {
  const inEvents = [
    { field: "eventId", operator: "in" as const, value: eventIds },
    { field: "role", value: "attendee" },
    { field: "status", operator: "in" as const, value: partOfIt },
    ...notRunOut(now)
  ]
  const accountsOf = (some: readonly Named[]) => unique(some.map(({ userId }) => userId).filter(isPresent))
  const asked = eventIds.length > 0 ? people : []
  const checked = await readVerifiedEmails(identity, accountsOf(asked))
  const addressOf = ({ userId, email }: Named) => (userId === null ? email : (checked.get(userId) ?? null))
  const [byAccount, bookings] = await Promise.all([
    findIn<Pick<AttendeeRow, "eventId" | "userId">>(db, attendeeModel, "userId", accountsOf(asked), inEvents, [
      "eventId",
      "userId"
    ]),
    findIn<Pick<BookingRow, "id" | "userId" | "email">>(
      db,
      bookingModel,
      "email",
      asked.map(addressOf).filter(isPresent),
      [{ from: attendeeModel, field: "bookingId", matches: inEvents }],
      ["id", "userId", "email"]
    )
  ])
  const others = await readVerifiedEmails(
    identity,
    accountsOf(bookings).filter((userId) => !checked.has(userId))
  )
  others.forEach((email, userId) => checked.set(userId, email))
  const emails = new Map(bookings.filter((one) => addressOf(one) === one.email).map(({ id, email }) => [id, email]))
  const byAddress = await findIn<Pick<AttendeeRow, "eventId" | "bookingId">>(
    db,
    attendeeModel,
    "bookingId",
    emails.keys(),
    inEvents,
    ["eventId", "bookingId"]
  )
  return (id) => {
    const isHere = ({ eventId }: Pick<AttendeeRow, "eventId">) => eventId === id
    const userIds = new Set<string | null>(byAccount.filter(isHere).map(({ userId }) => userId))
    const addresses = new Set<string | null>(
      byAddress.filter(isHere).map(({ bookingId }) => emails.get(bookingId ?? "") ?? null)
    )
    return {
      has: (person) => {
        const address = addressOf(person)
        return (person.userId !== null && userIds.has(person.userId)) || (address !== null && addresses.has(address))
      },
      add: (person) => {
        userIds.add(person.userId)
        addresses.add(addressOf(person))
      }
    }
  }
}

/**
 * Reads the places that some people with an account have in some events, the ones with their account first. A host can
 * have invited them by their address, so they're found by that too, when their provider has checked that it's theirs.
 */
export function placesOf(
  { db, identity, now }: Engine,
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
    // A request that ran out is over, also before its timer has saved that.
    const isTheirs = (place: AttendeeRow, isFor: boolean) =>
      isFor && (place.status !== "pending" || !hasRunOut(place, now))
    return (userId) => [
      ...byAccount.filter((place) => isTheirs(place, place.userId === userId)),
      ...byAddress.filter((place) => isTheirs(place, place.email !== null && place.email === emails.get(userId)))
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
