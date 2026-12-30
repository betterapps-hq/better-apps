// Who can see and change events and bookings. A list and a page ask the same way, so they never disagree.
import type { Where } from "better-apps"
import { byStaff, type Draft } from "./change.js"
import type { OneOrMore } from "./data.js"
import {
  findIn,
  isPresent,
  listSize,
  membersAmong,
  orgOf,
  readOwnEmail,
  refuseHidden,
  unique,
  type Engine
} from "./engine.js"
import { notFound } from "./errors.js"
import {
  asList,
  hostedBy,
  inSomeOf,
  isNewBooking,
  ofEvent,
  seriesHostedBy,
  startingAt,
  waysOf,
  withDate,
  type FilteredRows
} from "./filters.js"
import {
  askingIn,
  wholeSeriesOf,
  isBooked,
  isInWhole,
  isMadeByHost,
  isPartOfIt,
  loadAround,
  loadBooking,
  loadEvent,
  partOfIt,
  peopleIn,
  readDirectory,
  requestIn,
  type BookedEvent,
  type Directory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type Placed,
  type ReadOwn
} from "./load.js"
import {
  isStillOpen,
  nothingToBook,
  toBookRights,
  whyNotEnter,
  whyNotLeave,
  whyNotReschedule,
  whyNotWait
} from "./notice.js"
import { pagesOf } from "./pagesOf.js"
import type { Booking, BookingEvent, EndedBy, Host, ScheduledEvent, Viewer } from "./records.js"
import { canManage, couldManage } from "./rules.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  seriesModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type LogRow,
  type SeriesRow
} from "./schema.js"
import { schedulingSubjectTypes } from "./subjectTypes.js"
import { toBooking, toBookingEvent, toEvent, toHost, toRights, toSeries } from "./views.js"
import { waitlistCloses } from "./waitlistTime.js"

const isPlace: Where = { field: "role", value: "attendee" }

/**
 * A place in an organization, by its event. An index finds everything an organization has ahead by the place's own, and
 * a database without statistics takes that one, also when someone's own places are far fewer.
 */
export const inOrgOf = (orgId: string): Where => ofEvent({ field: "orgId", value: orgId })

/** A booking its own person made, which stays theirs when they aren't in its organization. */
const madeBy = (userId: string): Where => ({
  from: logModel,
  field: "bookingId",
  matches: [isNewBooking, { field: "changedBy", value: "attendee" }, { field: "userId", value: userId }]
})

/** The caller's own places. A booking a host made for their user id counts while they're in its organization. */
export async function ownPlaces(engine: Engine, orgId: string | undefined, isMember: boolean): Promise<Where[][]> {
  const { actor } = engine
  if (!actor) {
    return []
  }
  const where: Where[] = [isPlace, ...(orgId === undefined ? [] : [inOrgOf(orgId)])]
  const email = await readOwnEmail(engine)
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

/**
 * Reads the caller's places in some events that they still have. Without an `orgId`, it's as in a list without one. The
 * places in a very large series follow its events a moment later when it moves. `isForPage` goes by when they start, so
 * it can miss those.
 */
export function ownPlacesIn(
  engine: Engine,
  orgId: string | undefined,
  { isForPage = false }: { isForPage?: boolean } = {}
): ReadOwn {
  return async (events) => {
    const { actor, db } = engine
    if (!actor || events.length === 0) {
      return []
    }
    const isMember = orgId !== undefined && (await membersAmong(engine, [actor.userId], orgId)).has(actor.userId)
    const ways = await ownPlaces(engine, orgId, isMember)
    // For a page of events, this finds someone's rows around that time, and not all they ever had.
    const starts = events.map(({ startTime }) => startTime.getTime())
    const around: Where[] = isForPage
      ? [
          { field: "startTime", operator: "gte", value: new Date(Math.min(...starts)) },
          { field: "startTime", operator: "lte", value: new Date(Math.max(...starts)) }
        ]
      : []
    const pages = pagesOf(
      events.map(({ id }) => id),
      listSize
    )
    const found = await Promise.all(
      ways.flatMap((where) =>
        pages.map(async (value) =>
          db.findMany<AttendeeRow>({
            model: attendeeModel,
            where: [inSomeOf(value), { field: "status", operator: "in", value: partOfIt }, ...around, ...where]
          })
        )
      )
    )
    return found.flat()
  }
}

/** What the lists are made of. */
export type SeenRows = Exclude<FilteredRows, "eventType">

/**
 * Each way in which someone can see the events or series that hosts made in an organization, besides being in one, and
 * whether they can see all of those.
 */
async function waysToSeeOpen(
  { actor, config }: Engine,
  rows: "event" | "series",
  orgId: string
): Promise<{ ways: Where[][]; isAll: boolean }> {
  const isInOrg = orgId !== "" && orgOf(actor) === orgId
  const rule = config.options.canView
  const seen = rule ? await rule({ actor, orgId: orgId || null, type: rows }) : isInOrg
  const byHost: Where[] = [
    { field: "orgId", value: orgId },
    { field: "eventTypeId", value: null }
  ]
  const ways: Where[][] = [
    ...(seen === true ? [] : [[...byHost, { field: "settings", path: "isPublic", value: true }]]),
    ...(actor && orgId === "" ? [[...byHost, { field: "createdBy", value: actor.userId }]] : []),
    ...waysOf(seen, rows).map((where) => [...byHost, ...where])
  ]
  return { ways, isAll: seen === true }
}

/**
 * What someone hosts in an organization. Whoever gets the new dates of a series is a host of all of it, and it's theirs
 * with one date. What says whose it is comes with what they host, so that's found first.
 */
function hostedRows(userId: string, rows: SeenRows, { orgId, isMine }: { orgId: string; isMine: boolean }): Where[][] {
  const inOrg: Where = { field: "orgId", value: orgId }
  const hostedSeries = seriesHostedBy([userId])
  if (rows === "series") {
    return [hostedSeries, withDate(hostedBy([userId]))].map((where) => [inOrg, where])
  }
  const hosted = [hostedBy([userId], [inOrgOf(orgId)])]
  // A list of events reads the organization's calendar anyway. So its dates are found there, since a database with few
  // series would read every event it has otherwise. Bookings are found by the series, so nobody else's are read.
  const dates: Where[] =
    rows === "event"
      ? [inOrg, { field: "seriesId", matches: [hostedSeries] }]
      : [{ field: "seriesId", matches: [hostedSeries, inOrg] }]
  const events = isMine ? [hosted] : [hosted, dates]
  return events.map((where) => (rows === "event" ? where : [isPlace, ofEvent(...where)]))
}

/** What someone has a place in, out of the conditions that find their places. */
function rowsWith(matches: Where[], rows: SeenRows): Where[] {
  const inEvent: Where = {
    from: attendeeModel,
    field: "eventId",
    matches: [...matches, { field: "status", operator: "in", value: partOfIt }]
  }
  switch (rows) {
    case "place":
      return matches
    case "series":
      return [withDate(inEvent)]
    default:
      return [inEvent]
  }
}

/**
 * The ways to find what's asked for in an organization by an index, for what starts at some time. Every row matches one
 * of them, and each says that it's in the organization.
 */
export type WaysIn = (orgId: string, starts: readonly Where[]) => Where[][]

type Looking = {
  /** Which organization's. Without one, it's the one they're acting in, and their own bookings anywhere. */
  orgId?: string | undefined
  /** Only what they host or are in, without what's public and what the app's rules let through. */
  isMine?: boolean | undefined
  /** Whether it's about events that are named, or the dates of series that are. */
  isNamed?: boolean | undefined
  /** Whether it's only about what has an event type, or only about what hosts made without one. */
  hasEventType?: boolean | undefined
  /**
   * Whether it's only about what the caller can know the place of. The database leaves out most of the rest, and what
   * someone is told of each row has the last word.
   */
  isPlaced?: boolean | undefined
}

const isPublicPlace: Where = { field: "settings", path: "isLocationPublic", value: true }

/**
 * Each way in which the caller can see an event, a series, or someone's place: they host it, they're in it, or the
 * app's rules let them. What a booking made is only for the people in it, and whoever can see the booking. The answer
 * takes conditions on when the events start, which are the same for every way. It also takes the ways to find what's
 * asked for, instead of going through everything that an organization has. Someone who can see all of that needs no other
 * way to see it, which keeps the query short for an admin.
 */
export async function waysToSee(
  engine: Engine,
  rows: SeenRows,
  { orgId, isMine = false, isNamed = false, hasEventType, isPlaced = false }: Looking = {}
): Promise<(starts?: readonly Where[], waysIn?: WaysIn) => Where[][]> {
  const { actor, trusted, config } = engine
  const ofPlace = rows === "place" ? [isPlace] : []
  const inWhole: WaysIn = (value) => [[rows === "place" && isNamed ? inOrgOf(value) : { field: "orgId", value }]]
  if (trusted) {
    return (starts = [], waysIn = inWhole) =>
      isMine ? [] : waysIn(orgId ?? "", starts).map((where) => startingAt(rows, [...ofPlace, ...where], starts))
  }
  const org = orgId ?? orgOf(actor)
  // One rule is for what hosts made, and the other for what has an event type. Without any of a kind, its rule can't
  // let anything through.
  const isOpen = rows !== "place" && !isMine && hasEventType !== true
  const open = isOpen ? await waysToSeeOpen(engine, rows, org) : { ways: [], isAll: true }
  // Whoever can't be a manager only knows where their own are, and the public ones. Someone's bookings are few.
  const isToldLess = isPlaced && rows !== "place" && !couldManage(engine, org)
  const told = isToldLess ? [isPublicPlace] : []
  const openWays = open.ways.map((where) => [...where, ...told])
  if (!actor) {
    return (starts = []) => openWays.map((where) => startingAt(rows, where, starts))
  }
  const isMember = (await membersAmong(engine, [actor.userId], org)).has(actor.userId)
  const isBooked = rows === "place" || hasEventType !== false
  const rule = isBooked && !isMine && org === orgOf(actor) ? config.options.canViewBooking : undefined
  const seen = rule ? await rule({ actor, orgId: org || null }) : false
  const seesAll = !isMine && !isToldLess && (seen === true || !isBooked) && open.isAll
  // Without an organization to look in, it's about their own places in any.
  const own = seesAll && orgId !== undefined ? [] : await ownPlaces(engine, orgId, isMember)
  const hosted = isMember && !seesAll ? hostedRows(actor.userId, rows, { orgId: org, isMine }) : []
  const waysWith = (starts: readonly Where[], waysIn: WaysIn | undefined) => [
    // What someone hosts is few, unless it's about one series with a lot of people.
    ...(waysIn && isNamed ? hosted.flatMap((where) => waysIn(org, starts).map((way) => [...where, ...way])) : hosted),
    ...own.map((matches) => rowsWith(matches, rows)),
    ...waysOf(seen, rows).flatMap((where) =>
      (waysIn ?? inWhole)(org, starts).map((way): Where[] => [
        ...ofPlace,
        ...(rows === "place" ? [] : [{ field: "eventTypeId", operator: "ne" as const, value: null }]),
        ...where,
        ...told,
        ...way
      ])
    ),
    ...openWays
  ]
  return (starts = [], waysIn) => waysWith(starts, waysIn).map((where) => startingAt(rows, where, starts))
}

/** What the caller is to an event. */
export type Standing = {
  isHost: boolean
  isManager: boolean
  isBooker: boolean
  /** Whether it's theirs by the account they're signed in with, and not by a key. */
  hasAccount: boolean
}

export const isStaff = ({ isHost, isManager }: Pick<Standing, "isHost" | "isManager">) => isHost || isManager

/** Who does something to an event or a booking: the app, whoever booked, or a host or manager. */
export function whoActs(engine: Engine, booking: BookingRow | null, standing: Standing): Draft["by"] {
  const userId = engine.actor?.userId ?? null
  const isOwn = booking !== null && standing.isBooker && (booking.userId === userId || !isStaff(standing))
  return !engine.trusted && isOwn
    ? { changedBy: "attendee", userId: booking.userId ?? (standing.hasAccount ? userId : null) }
    : byStaff(engine)
}

/**
 * Whether a booking still counts. One that a host made for a user id ends when they leave the organization, and one of
 * someone whose data was removed is nobody's, so a link they kept doesn't open it.
 */
export async function isStillTheirs(engine: Engine, booking: BookingRow, orgId: string): Promise<boolean> {
  const { userId, name, email } = booking
  if (userId === null) {
    return name !== null || email !== null
  }
  return (
    (await membersAmong(engine, [userId], orgId)).has(userId) ||
    (await engine.db.findOne({
      model: bookingModel,
      where: [{ field: "id", value: booking.id }, madeBy(userId)]
    })) !== null
  )
}

/**
 * Which of some people nothing counts for any more: a host added them by user id, and they've left the organization.
 */
export async function whoLeft(engine: Engine, people: readonly Placed[], orgId: string): Promise<Placed[]> {
  const userIds = people.map(({ booking }) => booking.userId).filter(isPresent)
  const members = await membersAmong(engine, userIds, orgId)
  const unsure = people.filter(({ booking: { userId } }) => userId !== null && !members.has(userId))
  const own = await findIn<Pick<LogRow, "bookingId" | "userId">>(
    engine.db,
    logModel,
    "bookingId",
    unsure.map(({ booking }) => booking.id),
    [isNewBooking, { field: "changedBy", value: "attendee" }],
    ["bookingId", "userId"]
  )
  return unsure.filter(
    ({ booking }) => !own.some(({ bookingId, userId }) => bookingId === booking.id && userId === booking.userId)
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
  const hosting = ({ hosts, series }: LoadedEvent) =>
    actor !== null &&
    (hosts.some(({ userId }) => userId === actor.userId) || series?.hostIds.includes(actor.userId) === true)
  const orgIds = new Set(events.filter(hosting).map(({ event }) => event.orgId))
  const memberships = new Map(
    await Promise.all(
      Array.from(orgIds, async (orgId) => {
        const userId = actor?.userId ?? ""
        return [orgId, (await membersAmong(engine, [userId], orgId)).has(userId)] as const
      })
    )
  )
  const email = events.some(({ place }) => isPresent(place?.email)) ? await readOwnEmail(engine) : null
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

/** Whether someone can know who booked an event. The people who were asked along can't, unless they host it. */
const seesMaker = ({ maker, place }: LoadedEvent, standing: Standing) =>
  isStaff(standing) || !standing.isBooker || (maker !== null && place?.id === maker.place.id)

/**
 * Who ended something, for someone who isn't a host or manager. A `user` is named when they host it, so a front desk's
 * names stay inside, and an attendee when it's the caller, or someone whose booking they can see.
 */
function showEndedBy(
  endedBy: EndedBy | null,
  hosts: readonly Pick<Host, "userId">[],
  seesWho: boolean
): EndedBy | null {
  const isHidden =
    endedBy?.type === "user" ? !hosts.some(({ userId }) => userId === endedBy.userId) : endedBy !== null && !seesWho
  return endedBy && isHidden ? { ...endedBy, userId: null, name: null } : endedBy
}

/** Where something is: the place as text, and what it uses, such as a room. */
type Placement = Pick<ScheduledEvent, "location" | "resourceIds">

/** Where something is, for someone who's told that: whoever has a place in it, or everyone when it `isLocationPublic`. */
export const placementFor = (
  { location, resourceIds, isLocationPublic }: Placement & Pick<ScheduledEvent, "isLocationPublic">,
  hasPlace = false
): Placement => (hasPlace || isLocationPublic ? { location, resourceIds } : { location: null, resourceIds: [] })

/**
 * Whether something belongs in a list of what uses some resources. What the caller isn't told doesn't, or they could
 * find out where something is by asking for each room.
 */
export const showsOneOf = ({ resourceIds }: Pick<Placement, "resourceIds">, asked: OneOrMore<string> | undefined) =>
  asked === undefined || asList(asked).some((id) => resourceIds.includes(id))

type Shown = Placement & Pick<ScheduledEvent, "hosts" | "isLocationPublic" | "endedBy" | "hideHostEmail">

/** Takes out where something is and how to reach its hosts, for someone who has no place in it. */
export function hideFor(
  { hosts, hideHostEmail, ...where }: Omit<Shown, "endedBy">,
  hasPlace: boolean
): Placement & Pick<ScheduledEvent, "hosts"> {
  return {
    ...placementFor(where, hasPlace),
    hosts: hosts.map((host) => ({
      ...host,
      email: hasPlace && !hideHostEmail ? host.email : null,
      timeZone: hasPlace ? host.timeZone : null
    }))
  }
}

/** Takes out what's only for the people in an event, or only for its hosts. */
function showFor<Record extends Shown>(
  record: Record,
  standing: Standing,
  { hasPlace, seesWho }: { hasPlace: boolean; seesWho: boolean }
): Record {
  if (isStaff(standing)) {
    return record
  }
  return { ...record, ...hideFor(record, hasPlace), endedBy: showEndedBy(record.endedBy, record.hosts, seesWho) }
}

/** Someone who gave up their place in something private, or never got one, only sees what it was and when. */
const isOut = (loaded: LoadedEvent, standing: Standing) =>
  standing.isBooker && !isStaff(standing) && isBooked(loaded) && !isStillOpen(loaded)

const withoutDetails = { description: null, metadata: null }

/** Whether someone gets to know where it is: they have a place, one is held for them, or they were asked to come. */
export const knowsWhere = ({ status }: Pick<AttendeeRow, "status">): boolean =>
  status === "confirmed" || status === "offered" || status === "invited"

const hasPlaceIn = ({ place }: LoadedEvent, { isBooker }: Standing) => isBooker && place !== null && knowsWhere(place)

export function showEvent(loaded: LoadedEvent, directory: Directory, standing: Standing): ScheduledEvent {
  const seesWho = seesMaker(loaded, standing)
  const shown = showFor(toEvent(loaded, directory), standing, { hasPlace: hasPlaceIn(loaded, standing), seesWho })
  return {
    ...shown,
    ...(!isMadeByHost(loaded.event) && isOut(loaded, standing) ? withoutDetails : {}),
    booking: seesWho ? shown.booking : null
  }
}

export function showBookingEvent(
  engine: Engine,
  loaded: BookedEvent,
  directory: Directory,
  standing: Standing
): BookingEvent {
  const { event, place } = loaded
  const shown = showFor(
    toBookingEvent(loaded, directory, { now: engine.now, isStaff: isStaff(standing) }),
    standing,
    // Their own place says who ended it, and the whole event only when they can see who booked that.
    { hasPlace: hasPlaceIn(loaded, standing), seesWho: !isPartOfIt(place) || seesMaker(loaded, standing) }
  )
  if (!standing.isBooker && !isStaff(standing)) {
    return { ...shown, canReschedule: false, canCancel: false }
  }
  const isForAnyone = isMadeByHost(event) && event.settings.isPublic
  return isOut(loaded, standing) && !isForAnyone ? { ...shown, ...withoutDetails } : shown
}

/**
 * Whether something waits for someone's answer: an invitation, a place from the waitlist, or a host who asks for
 * another time.
 */
export function mustAnswer({ now }: Engine, loaded: BookedEvent, { isBooker }: Pick<Standing, "isBooker">): boolean {
  const { event, hosts, place, booking } = loaded
  if (!isBooker) {
    return false
  }
  const isAhead = event.status === "scheduled" && event.startTime > now
  if (place.status === "offered") {
    return isAhead
  }
  return booking.isInvited
    ? place.status === "invited" && place.answer === null && isAhead
    : requestIn(hosts) !== null && whyNotReschedule(loaded, { now, isStaff: false }) === null
}

export function roleOf({ isHost, isBooker }: Pick<Standing, "isHost" | "isBooker">): Viewer["role"] {
  if (isHost) {
    return "host"
  }
  return isBooker ? "attendee" : null
}

export function eventViewer(engine: Engine, { loaded, standing, canBook }: OpenEvent): Viewer {
  const { event, crowd } = loaded
  const asking = { now: engine.now, isStaff: isStaff(standing) }
  const own = standing.isBooker && isBooked(loaded) && isStillOpen(loaded) ? loaded : null
  const { canReschedule, canCancel } = own ? toRights(own, asking) : { canReschedule: false, canCancel: false }
  const rights = toBookRights(whyNotEnter(loaded, engine.now, { isByStaff: asking.isStaff }), {
    isAllowed: canBook,
    // With an invitation they get their place by booking too.
    isIn: own !== null && own.place.status !== "invited",
    isWholeOnly: isInWhole(loaded)
  })
  const waiting = { crowd, closes: waitlistCloses(loaded) }
  return {
    bookingId: own?.booking.id ?? null,
    role: roleOf({ isHost: standing.isHost, isBooker: own !== null }),
    ...rights,
    canJoinWaitlist:
      rights.cannotBookReason === "full" && whyNotWait(event.settings.waitlist, waiting, engine.now) === null,
    canManage: isStaff(standing),
    canReschedule,
    canCancel,
    canDecide: isStaff(standing) && !isInWhole(loaded) && event.status === "scheduled" && askingIn(crowd) > 0,
    mustAnswer: own !== null && mustAnswer(engine, own, standing)
  }
}

/** A booking, and what the caller is to each of its events. */
export type OpenBooking = LoadedBooking & {
  standings: Standing[]
  /**
   * What the caller is to the series, when it's booked as a whole. That counts for what's about the booking, so a
   * stand-in who hosts one of its dates doesn't let people in or take them off.
   */
  inSeries: Standing | null
  directory: Directory
  hasKey: boolean
}

/** What the caller is to everything a booking is for: the series as a whole, or each of its dates. */
export const standingsFor = ({ inSeries, standings }: Pick<OpenBooking, "inSeries" | "standings">): Standing[] =>
  inSeries ? [inSeries] : standings

/** Works out what the caller is to some series, by their ids. */
export async function seriesStandings(
  engine: Engine,
  all: readonly LoadedSeries[],
  directory: Directory
): Promise<Map<string, Pick<Standing, "isHost" | "isManager">>> {
  const { actor } = engine
  const isIn = ({ hostIds }: LoadedSeries) => actor !== null && hostIds.includes(actor.userId)
  const orgIds = unique(all.filter(isIn).map(({ series }) => series.orgId))
  const memberships = await Promise.all(
    orgIds.map(async (orgId) => (await membersAmong(engine, [actor?.userId ?? ""], orgId)).size > 0)
  )
  const isMember = (orgId: string) => memberships[orgIds.indexOf(orgId)] === true
  return new Map(
    await Promise.all(
      all.map(async (loaded) => {
        const { id, orgId } = loaded.series
        const isManager = await canManage(engine, { series: toSeries(loaded, directory) }, loaded.hostIds)
        return [id, { isHost: isIn(loaded) && isMember(orgId), isManager }] as const
      })
    )
  )
}

/** Adds what the caller is to the series that each of some bookings is for, when that's booked as a whole. */
export async function withSeries<Opened extends Pick<OpenBooking, "booking" | "events" | "standings">>(
  engine: Engine,
  bookings: readonly Opened[],
  directory: Directory
): Promise<(Opened & Pick<OpenBooking, "inSeries">)[]> {
  const allSeries = new Map(bookings.map(wholeSeriesOf).flatMap((one) => (one ? [[one.series.id, one]] : [])))
  const known = await seriesStandings(engine, [...allSeries.values()], directory)
  return bookings.map((opened) => {
    const [standing] = opened.standings
    const inSeries = known.get(wholeSeriesOf(opened)?.series.id ?? "")
    return { ...opened, inSeries: standing && inSeries ? { ...standing, ...inSeries } : null }
  })
}

/** A booking as the caller sees it. */
export type ShownBooking = { booking: Booking; events: BookingEvent[]; viewer: Viewer }

/** What the caller can do with a booking of a series as a whole. Its dates only say what's about them. */
function memberViewer(engine: Engine, { booking, events }: LoadedBooking, standing: Standing): Viewer {
  const { isHost, isBooker } = standing
  const isStaffHere = isStaff(standing)
  const asking = { now: engine.now, isStaff: isStaffHere }
  const series = events[0]?.series?.series
  const isOpen = series?.status === "scheduled" && isPartOfIt(booking)
  const canCancel = isOpen && whyNotLeave({ booking, series, events }, asking) === null
  return {
    bookingId: isBooker ? booking.id : null,
    role: roleOf({ isHost, isBooker }),
    ...nothingToBook,
    canManage: isStaffHere,
    canReschedule: false,
    canCancel: canCancel && (isBooker || isStaffHere),
    canDecide: isOpen && isStaffHere && booking.status === "pending",
    mustAnswer: events.some((event) => mustAnswer(engine, event, standing))
  }
}

export function showBooking(
  engine: Engine,
  { standings, inSeries, directory, ...loaded }: Omit<OpenBooking, "hasKey">
): ShownBooking {
  const { booking } = loaded
  const events = loaded.events.map((event, index) => showBookingEvent(engine, event, directory, standings[index]!))
  const record = toBooking(loaded, directory)
  if (inSeries) {
    const hosts = (loaded.events[0]?.series?.hostIds ?? []).map((userId) => toHost(directory, userId))
    const endedBy = isStaff(inSeries) ? record.endedBy : showEndedBy(record.endedBy, hosts, true)
    return { booking: { ...record, endedBy }, events, viewer: memberViewer(engine, loaded, inSeries) }
  }
  const has = (test: (standing: Standing, index: number) => boolean) => standings.some(test)
  const isBooker = has((standing) => standing.isBooker)
  return {
    booking: record,
    events,
    viewer: {
      bookingId: isBooker ? booking.id : null,
      role: roleOf({ isHost: has(({ isHost }) => isHost), isBooker }),
      ...nothingToBook,
      canManage: has(isStaff),
      canReschedule: events.some(({ canReschedule }) => canReschedule),
      canCancel: events.some(({ canCancel }) => canCancel),
      canDecide: has((standing, index) => isStaff(standing) && loaded.events[index]!.place.status === "pending"),
      mustAnswer: has((standing, index) => mustAnswer(engine, loaded.events[index]!, standing))
    }
  }
}

/**
 * Whether a member of an organization hosts some of its events, or has a place in them by their account. They see those
 * whatever the app's rules say, so nobody has to ask the database again.
 */
async function isPartOf(engine: Engine, events: readonly LoadedEvent[], orgId: string): Promise<boolean> {
  const userId = engine.actor?.userId
  const isTheirs = ({ hosts, place }: LoadedEvent) =>
    place?.userId === userId || hosts.some((host) => host.userId === userId)
  return userId !== undefined && events.some(isTheirs) && (await membersAmong(engine, [userId], orgId)).has(userId)
}

/**
 * Opens a booking for whoever booked it, by their account, their address or its key, its hosts, and who else sees it.
 */
export async function openBooking(
  engine: Engine,
  { bookingId, key }: { bookingId: string; key?: string | undefined }
): Promise<OpenBooking> {
  const loaded = (await loadBooking(engine, bookingId)) ?? notFound("booking")
  const orgId = loaded.events[0]?.event.orgId ?? ""
  const look = async () => {
    const hasKey = key === loaded.booking.key && (await isStillTheirs(engine, loaded.booking, orgId))
    const isSeen = hasKey || engine.trusted || (await isPartOf(engine, loaded.events, orgId))
    return { hasKey, isSeen: isSeen || (await seenBookings(engine, [bookingId], orgId)).has(bookingId) }
  }
  const [{ hasKey, isSeen }, directory] = await Promise.all([
    look(),
    readDirectory(engine, [...peopleIn(loaded.events), engine.actor?.userId ?? null])
  ])
  if (!isSeen) {
    notFound("booking")
  }
  const standings = await standingsIn(engine, loaded.events, directory, { hasKey })
  const [opened] = await withSeries(engine, [{ ...loaded, directory, hasKey, standings }], directory)
  return opened!
}

export type OpenEvent = {
  loaded: LoadedEvent
  directory: Directory
  standing: Standing
  /** Whether the app's rules let the caller book it, while there's room. */
  canBook: boolean
}

/** Opens the events of a list, which the caller can see, in the same order. */
export async function openListed(
  engine: Engine,
  rows: readonly EventRow[],
  orgId: string | undefined
): Promise<Omit<OpenEvent, "canBook">[]> {
  const events = await loadAround(engine, rows, ownPlacesIn(engine, orgId, { isForPage: true }))
  const directory = await readDirectory(engine, peopleIn(events))
  const standings = await standingsIn(engine, events, directory)
  return events.map((loaded, index) => ({ loaded, directory, standing: standings[index]! }))
}

export const modelOf: { [Rows in SeenRows]: string } = {
  event: eventModel,
  series: seriesModel,
  place: attendeeModel
}

type Named = {
  field: string
  ids: readonly string[]
  orgId: string
  /** When they start, where that's known. So the database doesn't read all that someone was ever in. */
  starts?: readonly Where[] | undefined
  /** What to read of each, when that isn't all of it. */
  select?: readonly string[]
}

async function findSeen<Row extends Record<string, unknown>>(
  engine: Engine,
  rows: SeenRows,
  { field, ids, orgId, starts, select }: Named
): Promise<Row[]> {
  const matchAny = (await waysToSee(engine, rows, { orgId }))(starts)
  if (matchAny.length === 0) {
    return []
  }
  const found = await Promise.all(
    pagesOf(ids, listSize).map(async (value) =>
      engine.db.findMany<Row>({
        model: modelOf[rows],
        where: [{ field, operator: "in", value }],
        matchAny,
        ...(select && { select })
      })
    )
  )
  return found.flat()
}

/** Which of an organization's events the caller can see. */
export async function seenEvents(
  engine: Engine,
  ids: readonly string[],
  orgId: string,
  starts?: readonly Where[]
): Promise<Set<string>> {
  const named: Named = { field: "id", ids, orgId, starts, select: ["id"] }
  const rows = await findSeen<Pick<EventRow, "id">>(engine, "event", named)
  return new Set(rows.map(({ id }) => id))
}

/**
 * Which of an organization's events the caller can be told use some resources. That says where an event is, so it goes by
 * what the event itself shows them.
 */
export async function eventsShownIn(
  engine: Engine,
  resourceIds: readonly string[],
  { ids, orgId, starts }: Pick<Named, "ids" | "orgId" | "starts">
): Promise<Set<string>> {
  const seen = await findSeen<EventRow>(engine, "event", { field: "id", ids, orgId, starts })
  // Where a public one is, everyone who sees it knows.
  const unsure = seen.filter(({ settings }) => !settings.isLocationPublic)
  const opened = await openListed(engine, unsure, orgId)
  const hidden = new Set(
    opened
      .filter(({ loaded, directory, standing }) => !showsOneOf(showEvent(loaded, directory, standing), resourceIds))
      .map(({ loaded }) => loaded.event.id)
  )
  return new Set(seen.map(({ id }) => id).filter((id) => !hidden.has(id)))
}

/** Which of an organization's series the caller can see. */
export async function seenSeries(engine: Engine, ids: readonly string[], orgId: string): Promise<Set<string>> {
  const rows = await findSeen<Pick<SeriesRow, "id">>(engine, "series", { field: "id", ids, orgId, select: ["id"] })
  return new Set(rows.map(({ id }) => id))
}

/** Which of an organization's bookings the caller can see. */
export async function seenBookings(engine: Engine, ids: readonly string[], orgId: string): Promise<Set<string>> {
  const named: Named = { field: "bookingId", ids, orgId, select: ["bookingId"] }
  const rows = await findSeen<Pick<AttendeeRow, "bookingId">>(engine, "place", named)
  return new Set(rows.map(({ bookingId }) => bookingId).filter(isPresent))
}

/** Whether the app's rules let someone book an event they can see. */
export async function canBookEvent(
  { config, actor }: Engine,
  {
    loaded,
    directory,
    standing
  }: Pick<OpenEvent, "loaded" | "directory"> & {
    standing: Pick<Standing, "isHost" | "isManager">
  }
): Promise<boolean> {
  const { canBook } = config.options
  return isStaff(standing) || !canBook || (await canBook({ actor, event: toEvent(loaded, directory) })) === true
}

/** The links something was shared with. What a booking made isn't for anyone else, whoever has a link. */
export async function sharesOf(
  { request, subjects, actor }: Engine,
  type: "event" | "series",
  { id, eventTypeId }: Pick<EventRow, "id" | "eventTypeId">
) {
  const ref = { subjectType: schedulingSubjectTypes[type], subjectId: id }
  return request && eventTypeId === null ? (await subjects.getVisitor(ref, { actor, request })).shares : []
}

/** Reads the place that a booking's key opens. */
const placeWith =
  ({ db }: Engine, key: string): ReadOwn =>
  async (events) =>
    findIn(
      db,
      attendeeModel,
      "eventId",
      events.map(({ id }) => id),
      [
        isPlace,
        { field: "status", operator: "in", value: partOfIt },
        { field: "bookingId", matches: [{ field: "key", value: key }] }
      ]
    )

/**
 * Opens an event for whoever can see it: the people in it, by their account, their address or their booking's key, its
 * hosts, whom the app's rules let, and with a link.
 */
export async function openEvent(
  engine: Engine,
  eventId: string,
  { key }: { key?: string | undefined } = {}
): Promise<OpenEvent> {
  const { config, actor } = engine
  const readOwn: ReadOwn = async (events) => ownPlacesIn(engine, events[0]?.orgId)(events)
  // Their own place is found by their address too, which is looked up while the event is.
  const [found] = await Promise.all([
    loadEvent(engine, eventId, key === undefined ? readOwn : placeWith(engine, key)),
    key === undefined ? readOwnEmail(engine) : null
  ])
  const loaded = found ?? refuseHidden(engine, "event")
  const { orgId } = loaded.event
  const look = async () => {
    const hasKey = key !== undefined && isBooked(loaded) && (await isStillTheirs(engine, loaded.booking, orgId))
    // Without a key, a place in it is their own.
    const isTheirs = hasKey || engine.trusted || (key === undefined && isBooked(loaded))
    const isKnown = isTheirs || (await isPartOf(engine, [{ ...loaded, place: null }], orgId))
    const isSeen = isKnown || (await seenEvents(engine, [eventId], orgId)).has(eventId)
    return { hasKey, isSeen, shares: isSeen ? [] : await sharesOf(engine, "event", loaded.event) }
  }
  const [{ hasKey, isSeen, shares }, directory] = await Promise.all([
    look(),
    readDirectory(engine, [...peopleIn([loaded]), actor?.userId ?? null])
  ])
  if (!isSeen && shares.length === 0) {
    refuseHidden(engine, "event")
  }
  const [standing] = await standingsIn(engine, [loaded], directory, { hasKey })
  if (isSeen) {
    const opened = { loaded, directory, standing: standing! }
    return { ...opened, canBook: await canBookEvent(engine, opened) }
  }
  // A link lets someone see it, and only the app's own rule lets them book with one.
  const { canBookWhenShared } = config.options
  const event = toEvent(loaded, directory)
  const allowed = canBookWhenShared
    ? await Promise.all(shares.map(async (share) => canBookWhenShared({ actor, share, event })))
    : []
  return { loaded, directory, standing: { ...standing!, isManager: false }, canBook: allowed.includes(true) }
}
