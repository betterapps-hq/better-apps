// What booking an open slot once and several times over have in common: who books, for whom, and with whom.
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placesOf } from "./alreadyIn.js"
import type { Host } from "./availability.js"
import { readBooker, type BookInput, type NewBooking } from "./booker.js"
import { logEvent, type Draft } from "./change.js"
import { isPresent, type Engine } from "./engine.js"
import { refuseInput } from "./errors.js"
import { isStaffOf, openEventType, type OpenEventType } from "./eventTypes.js"
import { requireBooking } from "./getAvailability.js"
import { alwaysIn, sizeOf, teamOf, withHost } from "./hosting.js"
import { readOwnOf, sayYes } from "./joinEvent.js"
import { as, readDirectory, withBookings, type BookedEvent, type Directory, type Placed, type ReadOwn } from "./load.js"
import { addBooking, toBooker } from "./newEvent.js"
import { addPlace, hostIds } from "./places.js"
import { requireResources } from "./resourceDays.js"
import { requireAttendees, requireStaff, runHook } from "./rules.js"
import type { EventSettings, EventTypeHostRow, EventTypeSettings } from "./schema.js"

/** What an event keeps of its event type's settings. */
export function settingsOf({
  description: _,
  availabilityMethod: _method,
  durationMinutes: _length,
  recurrence: _rule,
  maxOccurrences: _most,
  isPaused: _paused,
  ...settings
}: EventTypeSettings) {
  return { ...settings, waitlist: null } satisfies EventSettings
}

/** A host of an event type, with what they have on. */
export type PickedHost = Host & EventTypeHostRow

/** Up to this many hosts, all of their numbers are read before one is picked. That's one query for each of them. */
const fewHosts = 4

/**
 * Whose numbers are read before what the hosts have on, so that doesn't have to be read again for whoever is picked:
 * those who host every booking, and all of them when one is picked out of a few.
 */
export function likelyHosts({ row, hosts }: OpenEventType, hostId: string | undefined): string[] {
  const everyone = teamOf(row.settings.availabilityMethod, hosts)
  const team = hostId === undefined ? everyone : withHost(everyone, hostId)
  const always = alwaysIn(team)
  const isPicked = always.length < sizeOf(team)
  return (isPicked && hosts.length <= fewHosts ? hosts : always).map(({ userId }) => userId)
}
/** A booking looks twice when nobody is in its way. After this many looks, it no longer waits for whose turn it is. */
export const patientLooks = 4

/** Whose calendar a booking may go over: anyone's for a manager, and their own for a host. */
function whoseConflicts({ actor }: Engine, { isManager }: OpenEventType, { allowConflicts = false }: BookInput) {
  return allowConflicts ? ({ userId }: Pick<Host, "userId">) => isManager || userId === actor?.userId : null
}

/** The people who aren't in a list of others. */
export const notAmong = (userIds: readonly string[], others: readonly string[]): string[] =>
  userIds.filter((userId) => !others.includes(userId))

/** What someone wants to book, once it's clear that they can. */
export type WantedSlot = {
  opened: OpenEventType
  /** What the app's hook made of the input. */
  input: BookInput
  wanted: NewBooking
  startTime: Date
  isByStaff: boolean
  isForPerson: boolean
  hostId: string | undefined
  /** What it uses, such as a room. */
  resourceIds: readonly string[]
  /** Who can be booked over a conflict. Nobody, without `allowConflicts`. */
  isOver: ((host: Pick<Host, "userId">) => boolean) | null
  /** Everyone whose time has to be free, next to the hosts'. */
  attendeeIds: readonly string[]
  /** The same, without whoever books. */
  others: readonly string[]
  /** What's known about them. */
  known: Directory
  /** Finds the place that whoever it's for has already. */
  readOwn: ReadOwn
  /** Finds the places that the people who come along have already. */
  readPlaces: ReturnType<typeof placesOf>
}

/** Checks who books an event type, for whom and with whom, and runs the app's hook. */
export async function readSlot(
  engine: Engine,
  asked: BookInput & { eventTypeId: string; startTime: Date },
  request: string | null
): Promise<WantedSlot> {
  const { config } = engine
  const isForPerson = asked.person !== undefined
  const opened = await openEventType(engine, asked.eventTypeId)
  const { row } = opened
  const isByStaff = isStaffOf(opened)
  requireBooking(engine, opened)
  requireStaff(isByStaff || !isForPerson, "Only a host or manager can book for someone else.")
  requireStaff(isByStaff || !asked.allowConflicts, "Only a host or manager can book over something else.")
  requireStaff(isByStaff || asked.hostId === undefined, "Only a host or manager can pick a host.")
  requireStaff(isByStaff || asked.resourceIds === undefined, "Only a host or manager can pick other resources.")
  // Over a conflict, it's the caller's own calendar unless they say whose.
  const ownId = opened.isHost && asked.allowConflicts ? engine.actor?.userId : undefined
  requireStaff(
    opened.isManager || !asked.allowConflicts || (asked.hostId ?? ownId) === ownId,
    "Only a manager can book over something in someone else's calendar."
  )
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook<BookInput>(engine, "book", checked, config.inputs.book, { eventType: opened.record })
  const { hostId = ownId, startTime = asked.startTime, attendeeIds = [] } = input
  const additionalFields = keptAdditionalFields(config, input.additionalFields)
  const booker = await readBooker(engine, input, row.orgId)
  if (hostId !== undefined && !opened.hosts.some(({ userId }) => userId === hostId)) {
    refuseInput("They don't host this.", ["hostId"])
  }
  if (attendeeIds.length > 0) {
    await requireAttendees(engine, attendeeIds, row.orgId)
  }
  const { resourceIds = opened.record.resourceIds } = input
  if (input.resourceIds) {
    await requireResources(engine, resourceIds, row.orgId)
  }
  const others = attendeeIds.filter((userId) => userId !== booker.userId)
  return {
    opened,
    input,
    wanted: { booker, additionalFields, idempotencyKey: input.idempotencyKey ?? null, request },
    startTime,
    isByStaff,
    isForPerson,
    hostId,
    resourceIds,
    isOver: whoseConflicts(engine, opened, input),
    attendeeIds,
    others,
    known: await readDirectory(engine, others),
    readOwn: readOwnOf(engine, input, { userId: booker.userId, orgId: row.orgId }),
    readPlaces: placesOf(engine, others)
  }
}

/** The place that someone has in an event already, or was invited to. */
export type PlaceOf = (userId: string, eventId: string) => Placed | undefined

/** Finds the places that some people have in some events. */
export async function readThere(
  engine: Engine,
  eventIds: readonly string[],
  { others, readPlaces }: Pick<WantedSlot, "others" | "readPlaces">
): Promise<PlaceOf> {
  const rowsOf = await readPlaces(others.length > 0 ? eventIds : [])
  const rowOf = (userId: string, eventId: string) => rowsOf(userId).find((row) => row.eventId === eventId)
  const rows = others.flatMap((userId) => eventIds.map((eventId) => rowOf(userId, eventId))).filter(isPresent)
  const placed = new Map((await withBookings(engine, rows)).map((one) => [one.place.id, one]))
  return (userId, eventId) => placed.get(rowOf(userId, eventId)?.id ?? "")
}

/**
 * Gives the people who come along a booking and a place of their own on every date that they don't host. Whoever was
 * invited to one before gets their place there on that booking. Everyone's time is held. Returns each of them once.
 */
export function placeOthers(
  draft: Draft,
  dates: readonly BookedEvent[],
  { others, known }: Pick<WantedSlot, "others" | "known">,
  placeOf: PlaceOf
): BookedEvent[] {
  return others.flatMap((userId) => {
    const theirs = dates.filter((loaded) => !hostIds(loaded).includes(userId))
    const invited = theirs.flatMap((loaded) => {
      const before = placeOf(userId, loaded.event.id)
      return before ? [as(loaded, before)] : []
    })
    invited.forEach((loaded) => sayYes(draft, loaded))
    const others = theirs.filter(({ event }) => !placeOf(userId, event.id))
    if (others.length === 0) {
      return invited.slice(0, 1)
    }
    const booking = addBooking(draft, { ...toBooker(known, userId), isInvited: true })
    const placed = others.map((loaded) => {
      logEvent(draft, loaded.event, "invited", { bookingId: booking.id })
      return addPlace(draft, loaded, booking, { status: "confirmed", takesNumber: true })
    })
    return placed.slice(0, 1)
  })
}
