import { isStaff, openBooking, type OpenBooking } from "./access.js"
import {
  openStarts,
  readDays,
  readPlaces,
  readPlacesOf,
  readSchedules,
  type Asking,
  type Bookable,
  type Host,
  type Reading,
  type Places,
  type Whereabouts
} from "./availability.js"
import type { EventTypeTimesInput } from "./callInputs.js"
import type { Config } from "./config.js"
import { engineOf, findIn, membersAmong, requireActor, unique, type Context, type Engine } from "./engine.js"
import { forbid, notFound, refuseInput } from "./errors.js"
import { isStaffOf, openEventTypes, readHosts, whyNotOpenNow, type OpenEventType } from "./eventTypes.js"
import { freeTimes, readFree, requireColleagues } from "./freeTimes.js"
import { alwaysIn, longestAgo, sizeOf, teamOf, withHost } from "./hosting.js"
import type { Parsed } from "./inputs.js"
import { loadPeople, readDirectory, type BookedEvent } from "./load.js"
import { minute } from "./localTime.js"
import { notAllowed, refuse } from "./notice.js"
import { holdWithout, hostIds } from "./places.js"
import { intersect, isWithin, type Range } from "./ranges.js"
import type { Slot } from "./records.js"
import { requireResources } from "./resourceDays.js"
import { readResourceIds } from "./resourceLinks.js"
import { requireAttendees, requireStaff, runHook } from "./rules.js"
import {
  eventTypeHostModel,
  eventTypeModel,
  type EventRow,
  type EventTypeHostRow,
  type EventTypeRow
} from "./schema.js"
import { findShared, isInWindow, readAlreadyThere, seatsToMove, type Shared } from "./seats.js"
import { toEventType } from "./views.js"

/** Who hosts, by which of their schedules, and when they last had a turn. */
export type HostRef = { userId: string; scheduleId: string | null; lastTurnAt: Date | null }

type Hosting<Ref> = {
  orgId: string
  hosts: readonly Ref[]
  /** Reads who they are by now, at the same time as the rest. */
  readAgain?: () => Promise<Ref[]>
}

/** Adds each host's hours, what they have on around some time, and whether they're still in the organization. */
export async function readHostDays<Ref extends HostRef>(
  engine: Engine,
  { orgId, hosts, readAgain }: Hosting<Ref>,
  time: Range,
  reading?: Reading
): Promise<(Ref & Host)[]> {
  const userIds = hosts.map(({ userId }) => userId)
  const [current, members, schedulesOf, daysOf] = await Promise.all([
    readAgain ? readAgain() : hosts,
    membersAmong(engine, userIds, orgId),
    readSchedules(engine, userIds),
    readDays(engine, userIds, time, reading)
  ])
  if (current.some(({ userId }) => !userIds.includes(userId))) {
    // Someone was added since, so what they have on isn't known yet.
    return readHostDays(engine, { orgId, hosts: current }, time, reading)
  }
  return current.map((host) => ({
    ...host,
    ...schedulesOf(host),
    ...daysOf(host.userId),
    isMember: members.has(host.userId)
  }))
}

/** Refuses someone who can see an event type and can't book it. */
export function requireBooking(engine: Engine, { canBook }: Pick<OpenEventType, "canBook">): void {
  if (!canBook) {
    requireActor(engine)
    refuse(notAllowed)
  }
}

/** How long an event is, in minutes. */
export const minutesIn = ({ startTime, endTime }: Pick<EventRow, "startTime" | "endTime">): number =>
  (endTime.getTime() - startTime.getTime()) / minute

/** An event that moves, by its own copy of the settings, so it doesn't matter what became of its event type. */
export const bookableOf = (event: EventRow, places: Places): Bookable => ({
  eventTypeId: event.eventTypeId,
  settings: event.settings,
  durationMinutes: minutesIn(event),
  places
})

/** An event type, for a new booking. */
export const bookableAs = ({ id, settings }: EventTypeRow, places: Places): Bookable => ({
  eventTypeId: id,
  settings,
  durationMinutes: settings.durationMinutes,
  places
})

/** Where an event type is, with what it uses unless someone says something else. */
export const whereaboutsOf = (
  { row, record }: Pick<OpenEventType, "row" | "record">,
  resourceIds: readonly string[] = record.resourceIds
): Whereabouts => ({ orgId: row.orgId, scheduleId: row.scheduleId, resourceIds })

/** The hosts of an event, with the schedules their event type books them by. */
export async function hostsOf(
  engine: Engine,
  { event, hosts }: Pick<BookedEvent, "event" | "hosts">
): Promise<HostRef[]> {
  const rows = event.eventTypeId
    ? await findIn<EventTypeHostRow>(engine.db, eventTypeHostModel, "eventTypeId", [event.eventTypeId])
    : []
  return hosts.flatMap(({ userId }) => {
    const row = rows.find((host) => host.userId === userId)
    return userId === null ? [] : [{ userId, scheduleId: row?.scheduleId ?? null, lastTurnAt: row?.lastTurnAt ?? null }]
  })
}

/** One of a booking's events. With only one there's no need to say which. */
export function eventIn(opened: OpenBooking, eventId: string | undefined): { loaded: BookedEvent; index: number } {
  if (eventId === undefined && opened.events.length > 1) {
    refuseInput("This booking has several dates. Say which one with `eventId`.", ["eventId"])
  }
  const index = eventId === undefined ? 0 : opened.events.findIndex(({ event }) => event.id === eventId)
  const loaded = opened.events[index]
  return loaded ? { loaded, index } : notFound("event")
}

type Asked = Pick<EventTypeTimesInput<Date>, "from" | "to" | "hostId" | "resourceIds" | "attendeeIds">

type Open = {
  eventTypeId: string
  /** When its hosts are free for a new event. */
  starts: readonly number[]
  /** Events that are there already. */
  shared: readonly Shared[]
  /** How many seats it takes. */
  seats: number
  /** How many of those it takes no seat for in an event that's there, or in a new one. */
  seatsIn?: (eventId: string | null) => number
  asking: Asking
}

/** The slots of an event type: an event with seats left where there is one, and otherwise a new one. */
function toSlots({ settings, durationMinutes }: Bookable, open: Open): Slot[] {
  const { eventTypeId, starts, shared, seats, seatsIn = () => 0, asking } = open
  const found = new Map<number, Slot>()
  for (const { event, seats: seatsLeft } of shared) {
    const { startTime, endTime } = event
    if (seatsLeft + seatsIn(event.id) >= seats && !found.has(startTime.getTime()) && isInWindow({ event }, asking)) {
      found.set(startTime.getTime(), { startTime, endTime, eventTypeId, seatsLeft })
    }
  }
  if (settings.capacity !== null && settings.capacity + seatsIn(null) < seats) {
    return [...found.values()]
  }
  for (const start of starts) {
    if (!found.has(start)) {
      const endTime = new Date(start + durationMinutes * minute)
      found.set(start, { startTime: new Date(start), endTime, eventTypeId, seatsLeft: settings.capacity ?? 1 })
    }
  }
  return [...found.values()]
}

/** When a booking can move to, whatever became of its event type. */
async function slotsToMove(
  engine: Engine,
  opened: OpenBooking,
  { eventId, eventTypeIds, from, to, hostId }: Asked & { eventId: string | undefined; eventTypeIds: readonly string[] }
): Promise<Slot[]> {
  const { loaded, index } = eventIn(opened, eventId)
  const standing = opened.standings[index]!
  if (!isStaff(standing) && !standing.isBooker) {
    requireActor(engine)
    forbid("You can't move this booking.")
  }
  requireStaff(hostId === undefined || isStaff(standing), "Only a host or manager can pick a host.")
  const { event } = loaded
  if (event.eventTypeId === null || eventTypeIds.some((id) => id !== event.eventTypeId)) {
    refuseInput("That isn't what was booked.", ["eventTypeId"])
  }
  const eventTypeId = event.eventTypeId
  if (hostId !== undefined && !hostIds(loaded).includes(hostId)) {
    return []
  }
  const time = { start: from.getTime(), end: to.getTime() }
  const whole = { start: time.start, end: time.end + minutesIn(event) * minute }
  const hasSeats = event.settings.capacity !== null
  const isAlone = !hasSeats || (await holdWithout(engine, loaded, [loaded])) === null
  // It keeps its hosts and its resources, so all of them have to be free. While others keep the old time, that's still on.
  const [hosts, places, shared] = await Promise.all([
    hostsOf(engine, loaded).then(async (refs) =>
      readHostDays(engine, { orgId: event.orgId, hosts: refs }, whole, { leaveOut: isAlone ? [event] : [] })
    ),
    readPlacesOf(engine, loaded, whole, { isAlone }),
    findShared(engine, hasSeats ? [eventTypeId] : [], time, { hostIds: hostIds(loaded) })
  ])
  const asking = { now: engine.now, isStaff: isStaff(standing) }
  const others = shared.filter((one) => one.event.id !== event.id)
  const seats = seatsToMove(loaded, isAlone)
  // Someone who comes along and is in one of them already takes no other seat there.
  const nearlyFull = seats > 1 ? others.filter((one) => one.seats < seats).map((one) => one.event.id) : []
  const people = nearlyFull.length > 0 ? await loadPeople(engine, loaded) : []
  const thereIn = await readAlreadyThere(
    engine,
    nearlyFull,
    people.filter((one) => one.place.id !== loaded.place.id)
  )
  const bookable = bookableOf(event, places)
  return toSlots(bookable, {
    eventTypeId,
    starts: openStarts(bookable, { fixed: hosts, groups: [] }, time, asking),
    shared: others,
    seats,
    seatsIn: (id) => (id === null ? 0 : thereIn(id).count),
    asking
  })
}

async function slotsToBook(
  engine: Engine,
  opened: readonly OpenEventType[],
  { from, to, hostId, resourceIds, attendeeIds = [] }: Asked
): Promise<Slot[]> {
  const time = { start: from.getTime(), end: to.getTime() }
  const open = opened.filter((eventType) => whyNotOpenNow(eventType, engine.now) === null)
  // Each person's days are read once, also when they host several of these.
  const userIds = open.flatMap(({ hosts }) => hosts.map(({ userId }) => userId))
  const longest = Math.max(0, ...open.map(({ row }) => row.settings.durationMinutes))
  const whole = { start: time.start, end: time.end + longest * minute }
  const withSeats = open.filter(({ row }) => row.settings.capacity !== null).map(({ row }) => row.id)
  const others = attendeeIds.filter((userId) => userId !== engine.actor?.userId)
  const [schedulesOf, placesOf, daysOf, shared, freeAtFirst, ...members] = await Promise.all([
    readSchedules(engine, userIds),
    readPlaces(
      engine,
      open.map((eventType) => whereaboutsOf(eventType, resourceIds)),
      whole
    ),
    readDays(engine, userIds, whole),
    findShared(engine, withSeats, time, { hostId, resourceIds }),
    attendeeIds.length === 0 ? null : readFree(engine, attendeeIds, whole),
    ...open.map(async ({ row, hosts }) =>
      membersAmong(
        engine,
        hosts.map(({ userId }) => userId),
        row.orgId
      )
    )
  ])
  // A host can have made an event longer than its event type says, and then it can end after all of that.
  const lastEnd = Math.max(whole.end, ...shared.map(({ event }) => event.endTime.getTime()))
  const freeOf =
    freeAtFirst && lastEnd > whole.end
      ? await readFree(engine, attendeeIds, { start: whole.start, end: lastEnd })
      : freeAtFirst
  // Someone who comes along and hosts an event that's there has it on already, and takes no seat in it.
  const hostedBy = new Map(shared.map((one) => [one.event.id, new Set(one.hostIds)]))
  const allFree = freeOf ? attendeeIds.map(freeOf).reduce(intersect) : null
  const isFreeFor = ({ event }: Shared) =>
    freeOf === null ||
    attendeeIds.every(
      (userId) =>
        hostedBy.get(event.id)?.has(userId) ||
        isWithin(freeOf(userId), { start: event.startTime.getTime(), end: event.endTime.getTime() })
    )
  return open.flatMap((eventType, index) => {
    const { row } = eventType
    const bookable = bookableAs(row, placesOf(whereaboutsOf(eventType, resourceIds)))
    const team = teamOf(
      row.settings.availabilityMethod,
      eventType.hosts.map((host) => ({
        ...host,
        ...schedulesOf(host),
        ...daysOf(host.userId),
        isMember: members[index]?.has(host.userId) === true
      }))
    )
    const isAsked = hostId === undefined || eventType.hosts.some(({ userId }) => userId === hostId)
    if (!isAsked) {
      return []
    }
    const asking = { now: engine.now, isStaff: isStaffOf(eventType) }
    const startsOf = (asked: typeof team) => (sizeOf(asked) === 0 ? [] : openStarts(bookable, asked, time, asking))
    const isFair = row.settings.availabilityMethod === "maxFairness" && hostId === undefined
    const fair = isFair ? startsOf(longestAgo(team)) : []
    // When the half whose turn it is has nothing in that time, everyone's slots are shown.
    const starts = fair.length > 0 ? fair : startsOf(hostId === undefined ? team : withHost(team, hostId))
    const lasts = bookable.durationMinutes * minute
    const always = new Set(alwaysIn(hostId === undefined ? team : withHost(team, hostId)).map(({ userId }) => userId))
    return toSlots(bookable, {
      eventTypeId: row.id,
      starts: allFree ? starts.filter((start) => isWithin(allFree, { start, end: start + lasts })) : starts,
      shared: shared.filter((one) => one.event.eventTypeId === row.id && isFreeFor(one)),
      seats: 1 + others.length,
      seatsIn: (eventId) => {
        const hosting = eventId === null ? always : hostedBy.get(eventId)
        return others.filter((userId) => hosting?.has(userId)).length
      },
      asking
    })
  })
}

/** An event type for a hook, also one that whoever booked can't see any more. */
async function recordsOf(engine: Engine, eventTypeIds: readonly string[]) {
  const [rows, hosts, resourceIdsOf] = await Promise.all([
    findIn<EventTypeRow>(engine.db, eventTypeModel, "id", eventTypeIds),
    readHosts(engine, eventTypeIds),
    readResourceIds(engine.db, "eventType", eventTypeIds)
  ])
  const directory = await readDirectory(
    engine,
    hosts.map(({ userId }) => userId)
  )
  return rows.map((row) =>
    toEventType(
      row,
      { hosts: hosts.filter(({ eventTypeId }) => eventTypeId === row.id), resourceIds: resourceIdsOf(row.id) },
      directory
    )
  )
}

const listOf = (eventTypeId: string | readonly string[]) =>
  typeof eventTypeId === "string" ? [eventTypeId] : eventTypeId

async function ofEventTypes(
  engine: Engine,
  asked: Parsed<"getAvailability">,
  eventTypeIds: readonly string[]
): Promise<Slot[]> {
  const { config } = engine
  const { bookingId, key } = asked
  if (bookingId === undefined && (asked.eventId !== undefined || key !== undefined)) {
    refuseInput("Say which booking moves with `bookingId`.", ["bookingId"])
  }
  const booking = bookingId === undefined ? null : await openBooking(engine, { bookingId, key })
  const opened = booking ? [] : await openEventTypes(engine, eventTypeIds)
  const requireEveryone = async (attendeeIds: readonly string[] | undefined) =>
    Promise.all(
      attendeeIds
        ? unique(opened.map(({ row }) => row.orgId)).map(async (orgId) => requireAttendees(engine, attendeeIds, orgId))
        : []
    )
  for (const eventType of opened) {
    requireBooking(engine, eventType)
    requireStaff(
      asked.hostId === undefined || isStaffOf(eventType),
      "Only a host or manager can ask about one host's times."
    )
    requireStaff(
      asked.resourceIds === undefined || isStaffOf(eventType),
      "Only a host or manager can ask about other resources."
    )
  }
  await requireEveryone(asked.attendeeIds)
  const hasHook = config.options.hooks?.before?.getAvailability !== undefined
  const input = await runHook(engine, "getAvailability", asked, config.inputs.getAvailability, {
    eventTypes: booking && hasHook ? await recordsOf(engine, eventTypeIds) : opened.map(({ record }) => record)
  })
  if (hasHook) {
    await requireEveryone(input.attendeeIds)
  }
  const { resourceIds = [] } = input
  await Promise.all(opened.map(async ({ row }) => requireResources(engine, resourceIds, row.orgId)))
  return booking
    ? slotsToMove(engine, booking, { ...input, eventId: input.eventId, eventTypeIds })
    : slotsToBook(engine, opened, input)
}

async function ofPeople(engine: Engine, asked: Parsed<"getAvailability">): Promise<Slot[]> {
  await requireColleagues(engine, asked)
  const { config } = engine
  const input = await runHook(engine, "getAvailability", asked, config.inputs.getAvailability, { eventTypes: [] })
  return freeTimes(engine, input)
}

export async function getAvailability(
  config: Config,
  context: Context,
  asked: Parsed<"getAvailability">
): Promise<{ slots: Slot[] }> {
  const engine = engineOf(config, context)
  const { eventTypeId } = asked
  const slots =
    eventTypeId === undefined ? await ofPeople(engine, asked) : await ofEventTypes(engine, asked, listOf(eventTypeId))
  return { slots: slots.sort((a, b) => a.startTime.getTime() - b.startTime.getTime()) }
}
