import type { Where } from "better-apps"
import { findIn, isPresent, once, readVerifiedEmails, unique, type Engine } from "./engine.js"
import { inSomeOf } from "./filters.js"
import { hasRunOut, notRunOut, partOfIt, type ReadOwn } from "./load.js"
import type { Booker } from "./newEvent.js"
import type { BookingStatus } from "./records.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"

type Named = Pick<Booker, "userId" | "email">

/** Who's in an event, or was asked to come. */
export type Known = { has: (person: Named) => boolean; add: (person: Named) => void }

const accountsOf = (people: readonly Named[]) => unique(people.map(({ userId }) => userId).filter(isPresent))

type Typed = Pick<BookingRow, "id" | "userId" | "email">

/**
 * Finds the bookings of some people by an address that's theirs: the one a host typed, or one that their provider has
 * checked. Whatever someone with an account typed says nothing.
 */
async function readByAddress(
  { db, identity }: Engine,
  people: readonly Named[],
  where: Where[]
): Promise<{ addressOf: (person: Named) => string | null; bookings: Typed[] }> {
  const checked = await readVerifiedEmails(identity, accountsOf(people))
  const addressOf = ({ userId, email }: Named) => (userId === null ? email : (checked.get(userId) ?? null))
  const found = await findIn<Typed>(db, bookingModel, "email", people.map(addressOf).filter(isPresent), where, [
    "id",
    "userId",
    "email"
  ])
  const others = await readVerifiedEmails(
    identity,
    accountsOf(found).filter((userId) => !checked.has(userId))
  )
  others.forEach((email, userId) => checked.set(userId, email))
  return { addressOf, bookings: found.filter((one) => addressOf(one) === one.email) }
}

function knownBy(
  addressOf: (person: Named) => string | null,
  accounts: Iterable<string | null>,
  typed: Iterable<string | null>
): Known {
  const [userIds, addresses] = [new Set(accounts), new Set(typed)]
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

/**
 * Finds out who of some people has a place in each of some events, or was asked to come. Someone with an account is
 * found by that, or by an address that their provider has checked, whatever else their booking says.
 */
export async function readAlreadyIn(
  engine: Engine,
  eventIds: readonly string[],
  people: readonly Named[]
): Promise<(eventId: string, statuses?: readonly BookingStatus[]) => Known> {
  const { db, now } = engine
  const isIn: Where[] = [
    { field: "role", value: "attendee" },
    { field: "status", operator: "in", value: partOfIt },
    ...notRunOut(now)
  ]
  const theirs = [inSomeOf(eventIds), ...isIn]
  const asked = eventIds.length > 0 ? people : []
  const [byAccount, { addressOf, bookings }] = await Promise.all([
    findIn<Pick<AttendeeRow, "eventId" | "userId" | "status">>(db, attendeeModel, "userId", accountsOf(asked), theirs, [
      "eventId",
      "userId",
      "status"
    ]),
    readByAddress(engine, asked, [
      {
        from: attendeeModel,
        field: "bookingId",
        matches: [{ field: "eventId", operator: "in", value: eventIds }, ...isIn]
      }
    ])
  ])
  const emails = new Map(bookings.map(({ id, email }) => [id, email]))
  const byAddress = await findIn<Pick<AttendeeRow, "eventId" | "bookingId" | "status">>(
    db,
    attendeeModel,
    "bookingId",
    emails.keys(),
    theirs,
    ["eventId", "bookingId", "status"]
  )
  return (id, statuses = partOfIt) => {
    const isHere = ({ eventId, status }: Pick<AttendeeRow, "eventId" | "status">) =>
      eventId === id && statuses.some((one) => one === status)
    return knownBy(
      addressOf,
      byAccount.filter(isHere).map(({ userId }) => userId),
      byAddress.filter(isHere).map(({ bookingId }) => emails.get(bookingId ?? "") ?? null)
    )
  }
}

/**
 * Reads the bookings that some people have in a series that's booked as a whole, by their account and by an address.
 */
async function readSeriesBookings(engine: Engine, seriesId: string, people: readonly Named[]) {
  const inSeries = [
    { field: "seriesId", value: seriesId },
    { field: "status", operator: "in" as const, value: partOfIt },
    ...notRunOut(engine.now)
  ]
  const [byAccount, { addressOf, bookings }] = await Promise.all([
    findIn<Typed>(engine.db, bookingModel, "userId", accountsOf(people), inSeries, ["id", "userId", "email"]),
    readByAddress(engine, people, inSeries)
  ])
  return { byAccount, addressOf, byAddress: bookings }
}

/** Finds out who of some people is in a series that's booked as a whole, waits to be let in, or was invited to it. */
export async function readInSeries(engine: Engine, seriesId: string, people: readonly Named[]): Promise<Known> {
  const { byAccount, addressOf, byAddress } = await readSeriesBookings(engine, seriesId, people)
  return knownBy(
    addressOf,
    byAccount.map(({ userId }) => userId),
    byAddress.map(({ email }) => email)
  )
}

/** The booking that someone with an account has in a series that's booked as a whole, or `null`. */
export async function findInSeries(engine: Engine, seriesId: string, userId: string | null): Promise<string | null> {
  if (userId === null) {
    return null
  }
  const { byAccount, byAddress } = await readSeriesBookings(engine, seriesId, [{ userId, email: null }])
  return [...byAccount, ...byAddress][0]?.id ?? null
}

/**
 * Finds out which of some people are the same person, by their account or an address that their provider has checked.
 */
export async function readSamePeople(
  { identity }: Engine,
  people: readonly Named[]
): Promise<(one: Named, other: Named) => boolean> {
  const checked = await readVerifiedEmails(identity, unique(people.map(({ userId }) => userId).filter(isPresent)))
  const addressOf = ({ userId, email }: Named) => (userId === null ? email : (checked.get(userId) ?? null))
  return (one, other) => {
    const address = addressOf(one)
    return (one.userId !== null && one.userId === other.userId) || (address !== null && address === addressOf(other))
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
        : findIn<AttendeeRow>(db, attendeeModel, field, value, [
            inSomeOf(eventIds),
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
