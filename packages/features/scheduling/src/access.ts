// Who can see and change bookings and the events they made. A list and a page ask the same way, so they never disagree.
import type { Where } from "better-apps"
import { byStaff, type Draft } from "./change.js"
import { isPresent, membersAmong, orgOf, pagesOf, seenAtOnce, type Engine } from "./engine.js"
import { notFound } from "./errors.js"
import { hostedBy, ofEvent, waysOf } from "./filters.js"
import {
  isBooked,
  loadBooking,
  loadEvent,
  peopleIn,
  readDirectory,
  requestIn,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent
} from "./load.js"
import { isStillOpen, whyNotReschedule } from "./notice.js"
import type { Booking, BookingEvent, EndedBy, ScheduledEvent, Viewer } from "./records.js"
import { canManage } from "./rules.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow
} from "./schema.js"
import { toBooking, toBookingEvent, toEvent } from "./views.js"

const isPlace: Where = { field: "role", value: "attendee" }

/** A booking its own person made, which stays theirs when they aren't in its organization. */
const madeBy = (userId: string): Where => ({
  from: logModel,
  field: "bookingId",
  matches: [
    { field: "type", value: "booked" },
    { field: "changedBy", value: "attendee" },
    { field: "userId", value: userId }
  ]
})

/** The caller's own places. A booking a host made for their user id counts while they're in its organization. */
async function ownPlaces(engine: Engine, orgId: string | undefined, isMember: boolean): Promise<Where[][]> {
  const { actor } = engine
  if (!actor) {
    return []
  }
  const where: Where[] = [isPlace, ...(orgId === undefined ? [] : [{ field: "orgId", value: orgId }])]
  const email = await engine.verifiedEmail()
  const isTheirs: Where[] =
    orgId === undefined || !isMember
      ? [
          { field: "orgId", operator: "in", value: orgId === undefined ? [orgOf(actor), ""] : [""], connector: "OR" },
          { field: "bookingId", matches: [madeBy(actor.userId)], connector: "OR" }
        ]
      : []
  return [
    [...where, { field: "userId", value: actor.userId }, ...isTheirs],
    ...(email === null ? [] : [[...where, { field: "email", value: email }]])
  ]
}

type Looking = {
  /** Which organization's. Without one, it's the one they're acting in, and their own bookings anywhere. */
  orgId?: string | undefined
  /** Only what they host or booked, without what the app's rule lets through. */
  isMine?: boolean | undefined
}

/**
 * Each way in which the caller can see an event that a booking made, or the place of whoever booked it: they host it,
 * they booked it, or the app's rule lets them.
 */
export async function waysToSee(
  engine: Engine,
  rows: "event" | "place",
  { orgId, isMine = false }: Looking = {}
): Promise<Where[][]> {
  const { actor, trusted, config } = engine
  const ofPlace = rows === "place" ? [isPlace] : []
  if (trusted) {
    return isMine ? [] : [[...ofPlace, { field: "orgId", value: orgId ?? "" }]]
  }
  if (!actor) {
    return []
  }
  const org = orgId ?? orgOf(actor)
  const isMember = (await membersAmong(engine, [actor.userId], org)).has(actor.userId)
  const inOrg: Where = { field: "orgId", value: org }
  const hosted = hostedBy([actor.userId])
  const own = await ownPlaces(engine, orgId, isMember)
  const rule = config.options.canViewBooking
  const seen = !isMine && rule && org === orgOf(actor) ? await rule({ actor, orgId: org || null }) : false
  return [
    ...(isMember ? [[...ofPlace, inOrg, rows === "event" ? hosted : ofEvent(hosted)]] : []),
    ...(rows === "place"
      ? own
      : own.map((matches): Where[] => [
          {
            from: attendeeModel,
            field: "eventId",
            matches: [...matches, { field: "status", operator: "in", value: ["confirmed", "pending"] }]
          }
        ])),
    ...waysOf(seen, rows).map((where) => [
      ...ofPlace,
      inOrg,
      { field: "eventTypeId", operator: "ne" as const, value: null },
      ...where
    ])
  ]
}

/** What the caller is to an event. */
export type Standing = {
  isHost: boolean
  isManager: boolean
  isBooker: boolean
  /** Whether it's theirs by the account they're signed in with, and not by a key. */
  hasAccount: boolean
}

export const isStaff = ({ isHost, isManager }: Standing) => isHost || isManager

/** Who does something to an event or a booking: the app, whoever booked, or a host or manager. */
export function whoActs(engine: Engine, booking: BookingRow | null, standing: Standing): Draft["by"] {
  const userId = engine.actor?.userId ?? null
  const isOwn = booking !== null && standing.isBooker && (booking.userId === userId || !isStaff(standing))
  return !engine.trusted && isOwn
    ? { changedBy: "attendee", userId: booking.userId ?? (standing.hasAccount ? userId : null) }
    : byStaff(engine)
}

/** Whether a booking still counts. One that a host made for a user id ends when they leave the organization. */
export async function isStillTheirs(engine: Engine, booking: BookingRow, orgId: string): Promise<boolean> {
  const { userId } = booking
  return (
    userId === null ||
    (await membersAmong(engine, [userId], orgId)).has(userId) ||
    (await engine.db.findOne({
      model: bookingModel,
      where: [{ field: "id", value: booking.id }, madeBy(userId)]
    })) !== null
  )
}

/** Works out what the caller is to events they can see, in the same order. */
export async function standingsIn(
  engine: Engine,
  events: readonly LoadedEvent[],
  directory: Directory,
  { hasKey = false }: { hasKey?: boolean } = {}
): Promise<Standing[]> {
  const { actor } = engine
  const hosting = (loaded: LoadedEvent) => actor !== null && loaded.hosts.some(({ userId }) => userId === actor.userId)
  const orgIds = new Set(events.filter(hosting).map(({ event }) => event.orgId))
  const memberships = new Map(
    await Promise.all(
      Array.from(orgIds, async (orgId) => {
        const userId = actor?.userId ?? ""
        return [orgId, (await membersAmong(engine, [userId], orgId)).has(userId)] as const
      })
    )
  )
  const email = events.some(({ place }) => isPresent(place?.email)) ? await engine.verifiedEmail() : null
  return Promise.all(
    events.map(async (loaded) => {
      const { event, hosts, place } = loaded
      const hasAccount =
        actor !== null &&
        place !== null &&
        (place.userId === null ? email !== null && place.email === email : place.userId === actor.userId)
      return {
        isHost: hosting(loaded) && memberships.get(event.orgId) === true,
        isManager: await canManage(
          engine,
          { event: toEvent(loaded, directory) },
          hosts.map(({ userId }) => userId).filter(isPresent)
        ),
        isBooker: place !== null && (hasKey || hasAccount),
        hasAccount
      }
    })
  )
}

/** Who else than a host can be named to someone who isn't one: nobody, so a front desk's names stay inside. */
function showEndedBy(endedBy: EndedBy | null, hosts: ScheduledEvent["hosts"], standing: Standing): EndedBy | null {
  return endedBy?.type === "user" && !isStaff(standing) && !hosts.some(({ userId }) => userId === endedBy.userId)
    ? { ...endedBy, userId: null, name: null }
    : endedBy
}

type Shown = Pick<ScheduledEvent, "hosts" | "location" | "endedBy" | "hideHostEmail">

/** Takes out what's only for the people in an event, or only for its hosts. */
function showFor<Record extends Shown>(record: Record, standing: Standing, hasPlace: boolean): Record {
  if (isStaff(standing)) {
    return record
  }
  const { hosts, location, endedBy, hideHostEmail } = record
  return {
    ...record,
    location: hasPlace ? location : null,
    endedBy: showEndedBy(endedBy, hosts, standing),
    hosts: hosts.map((host) => ({
      ...host,
      email: hasPlace && !hideHostEmail ? host.email : null,
      timeZone: hasPlace ? host.timeZone : null
    }))
  }
}

/** Someone who gave up their place in something private, or never got one, only sees what it was and when. */
const isOut = (loaded: LoadedEvent, standing: Standing) =>
  standing.isBooker && !isStaff(standing) && isBooked(loaded) && !isStillOpen(loaded)

const withoutDetails = { description: null, data: null }

export function showEvent(loaded: LoadedEvent, directory: Directory, standing: Standing): ScheduledEvent {
  const hasPlace = standing.isBooker && loaded.place?.status === "confirmed"
  const shown = showFor(toEvent(loaded, directory), standing, hasPlace)
  return isOut(loaded, standing) ? { ...shown, ...withoutDetails } : shown
}

export function showBookingEvent(
  engine: Engine,
  loaded: BookedEvent,
  directory: Directory,
  standing: Standing
): BookingEvent {
  const hasPlace = standing.isBooker && loaded.place.status === "confirmed"
  const shown = showFor(
    toBookingEvent(loaded, directory, { now: engine.now, isStaff: isStaff(standing) }),
    standing,
    hasPlace
  )
  if (!standing.isBooker && !isStaff(standing)) {
    return { ...shown, canReschedule: false, canCancel: false }
  }
  return isOut(loaded, standing) ? { ...shown, ...withoutDetails } : shown
}

/** Whether someone can say yes or no to a request. */
const canDecide = ({ place }: LoadedEvent, standing: Standing) => isStaff(standing) && place?.status === "pending"

/** Whether a host asks whoever booked for another time, and it can still be moved. */
const mustAnswer = ({ now }: Engine, loaded: BookedEvent, { isBooker }: Standing) =>
  isBooker && requestIn(loaded.hosts) !== null && whyNotReschedule(loaded, { now, isStaff: false }) === null

function roleOf({ isHost, isBooker }: Pick<Standing, "isHost" | "isBooker">): Viewer["role"] {
  if (isHost) {
    return "host"
  }
  return isBooker ? "attendee" : null
}

export function eventViewer(engine: Engine, loaded: LoadedEvent, directory: Directory, standing: Standing): Viewer {
  const booked = standing.isBooker && isBooked(loaded) ? loaded : null
  const own = booked && toBookingEvent(booked, directory, { now: engine.now, isStaff: isStaff(standing) })
  return {
    bookingId: booked?.booking.id ?? null,
    role: roleOf(standing),
    canBook: false,
    canManage: isStaff(standing),
    canReschedule: own?.canReschedule ?? false,
    canCancel: own?.canCancel ?? false,
    canDecide: canDecide(loaded, standing),
    mustAnswer: booked !== null && mustAnswer(engine, booked, standing)
  }
}

/** A booking, and what the caller is to each of its events. */
export type OpenBooking = LoadedBooking & { standings: Standing[]; directory: Directory; hasKey: boolean }

/** A booking as the caller sees it. */
export type ShownBooking = { booking: Booking; events: BookingEvent[]; viewer: Viewer }

export function showBooking(
  engine: Engine,
  { standings, directory, ...loaded }: Pick<OpenBooking, "booking" | "events" | "standings" | "directory">
): ShownBooking {
  const { booking } = loaded
  const events = loaded.events.map((event, index) => showBookingEvent(engine, event, directory, standings[index]!))
  const has = (test: (standing: Standing, index: number) => boolean) => standings.some(test)
  const isBooker = has((standing) => standing.isBooker)
  return {
    booking: toBooking(loaded),
    events,
    viewer: {
      bookingId: isBooker ? booking.id : null,
      role: roleOf({ isHost: has(({ isHost }) => isHost), isBooker }),
      canBook: false,
      canManage: has(isStaff),
      canReschedule: events.some(({ canReschedule }) => canReschedule),
      canCancel: events.some(({ canCancel }) => canCancel),
      canDecide: has((standing, index) => canDecide(loaded.events[index]!, standing)),
      mustAnswer: has((standing, index) => mustAnswer(engine, loaded.events[index]!, standing))
    }
  }
}

/** Opens a booking for whoever booked it, by their account, their address or its key, its hosts, and who else sees it. */
export async function openBooking(
  engine: Engine,
  { bookingId, key }: { bookingId: string; key?: string | undefined }
): Promise<OpenBooking> {
  const loaded = (await loadBooking(engine, bookingId)) ?? notFound("booking")
  const orgId = loaded.events[0]?.event.orgId ?? ""
  const hasKey = key === loaded.booking.key && (await isStillTheirs(engine, loaded.booking, orgId))
  if (!hasKey && !engine.trusted && !(await seenBookings(engine, [bookingId], orgId)).has(bookingId)) {
    notFound("booking")
  }
  const directory = await readDirectory(engine, [...peopleIn(loaded.events), engine.actor?.userId ?? null])
  return { ...loaded, directory, hasKey, standings: await standingsIn(engine, loaded.events, directory, { hasKey }) }
}

export type OpenEvent = { loaded: LoadedEvent; directory: Directory; standing: Standing }

async function findSeen<Row extends Record<string, unknown>>(
  engine: Engine,
  rows: "event" | "place",
  { field, ids, orgId }: { field: string; ids: readonly string[]; orgId: string }
): Promise<Row[]> {
  const matchAny = await waysToSee(engine, rows, { orgId })
  if (matchAny.length === 0) {
    return []
  }
  const found = await Promise.all(
    pagesOf(ids, seenAtOnce).map(async (value) =>
      engine.db.findMany<Row>({
        model: rows === "event" ? eventModel : attendeeModel,
        where: [{ field, operator: "in", value }],
        matchAny,
        select: [field]
      })
    )
  )
  return found.flat()
}

/** Which of an organization's events the caller can see. */
export async function seenEvents(engine: Engine, ids: readonly string[], orgId: string): Promise<Set<string>> {
  const rows = await findSeen<Pick<EventRow, "id">>(engine, "event", { field: "id", ids, orgId })
  return new Set(rows.map(({ id }) => id))
}

/** Which of an organization's bookings the caller can see. */
export async function seenBookings(engine: Engine, ids: readonly string[], orgId: string): Promise<Set<string>> {
  const rows = await findSeen<Pick<AttendeeRow, "bookingId">>(engine, "place", { field: "bookingId", ids, orgId })
  return new Set(rows.map(({ bookingId }) => bookingId).filter(isPresent))
}

export async function openEvent(engine: Engine, eventId: string): Promise<OpenEvent> {
  const loaded = (await loadEvent(engine, eventId)) ?? notFound("event")
  if (!engine.trusted && !(await seenEvents(engine, [eventId], loaded.event.orgId)).has(eventId)) {
    notFound("event")
  }
  const directory = await readDirectory(engine, [...peopleIn([loaded]), engine.actor?.userId ?? null])
  const [standing] = await standingsIn(engine, [loaded], directory)
  return { loaded, directory, standing: standing! }
}
