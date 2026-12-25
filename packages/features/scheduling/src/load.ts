import type { IdentityUser, Where } from "better-apps"
import { findById, findIn, isPresent, listSize, unique, type Engine } from "./engine.js"
import { pagesOf } from "./pagesOf.js"
import type { BookingStatus } from "./records.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
  scheduleModel,
  seriesHostModel,
  seriesModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type LogRow,
  type ScheduleRow,
  type SeriesHostRow,
  type SeriesRow
} from "./schema.js"

/** Someone's place in an event, with their booking. */
export type Placed = { place: AttendeeRow; booking: BookingRow }

/** How many people an event has. They're counted when it's read, so this never differs from who's in it. */
export type Crowd = {
  /** Who has a place. */
  coming: number
  /** Who has one or asked for one. Each of them takes a seat. */
  taken: number
  /** The most people an event takes in this app. */
  most: number
}

/** A series, with who hosts the dates that are added to it. */
export type LoadedSeries = { series: SeriesRow; hostIds: string[] }

/** An event with its hosts, and one place in it: that of the booking it was opened for, or the caller's own. */
export type LoadedEvent = {
  event: EventRow
  /** What it's a date of. */
  series: LoadedSeries | null
  hosts: AttendeeRow[]
  crowd: Crowd
  /** Whoever booked it for themselves alone. Nobody did with a `capacity`, or when a host made it. */
  maker: Placed | null
  place: AttendeeRow | null
  booking: BookingRow | null
  /** Whether nobody answered this place's request in time and that isn't saved yet. The place says so already. */
  ranOut: boolean
  /** The same for the whole event, when nobody else has a place in it. */
  hasEnded: boolean
}

/** A booking with its events, the soonest first. */
export type LoadedBooking = {
  booking: BookingRow
  events: BookedEvent[]
  /** What a host wrote when they invited this person. */
  invitationComment: string | null
  /** The other dates, when a list doesn't have them all. */
  leftOut?: readonly DateLeftOut[]
}

/** What a booking still says about a date that a list leaves out. */
type DateLeftOut = { status: BookingStatus; requestId: string | null; updatedAt: Date }

export type BookedEvent = LoadedEvent & Placed

export const isBooked = (loaded: LoadedEvent): loaded is BookedEvent => loaded.place !== null && loaded.booking !== null

/** The same event for someone else in it. */
export const as = (loaded: LoadedEvent, { place, booking }: Placed): BookedEvent => ({ ...loaded, place, booking })

/** Whether someone has a place, or asked for one that a host still has to confirm. Each of them takes a seat. */
export const isIn = ({ status }: Pick<AttendeeRow, "status">): boolean => status === "confirmed" || status === "pending"

/** The statuses of everyone an event is about: who's in it, and who was asked to come. */
export const partOfIt = ["confirmed", "pending", "invited"] as const satisfies readonly BookingStatus[]

export const isPartOfIt = (place: Pick<AttendeeRow, "status">): boolean => isIn(place) || place.status === "invited"

/** Whether a host made an event for people to sign up for, and not somebody who booked a time. */
export const isMadeByHost = ({ eventTypeId }: Pick<EventRow, "eventTypeId">): boolean => eventTypeId === null

/** What says how many more people can get into an event. */
export type HasSeats = { event: Pick<EventRow, "eventTypeId" | "settings" | "status">; crowd: Crowd }

/** How many more people can get into an event. */
export function seatsLeft({ event, crowd }: HasSeats): number {
  const seats = event.settings.capacity ?? (isMadeByHost(event) ? crowd.most : 0)
  return event.status === "cancelled" ? 0 : Math.max(0, seats - crowd.taken)
}

/** Whether a request's time is up. From then on it's over for whoever looks, also before its timer has run. */
export const hasRunOut = ({ answerBy }: Pick<AttendeeRow, "answerBy">, now: Date): boolean =>
  answerBy !== null && answerBy <= now

/** Leaves out the requests whose time is up. */
export const notRunOut = (now: Date): Where[] => [
  { field: "answerBy", value: null, connector: "OR" },
  { field: "answerBy", operator: "gt", value: now, connector: "OR" }
]

const byNoAnswer = { reason: null, endedBy: "noAnswer", endedById: null } as const

/**
 * Shows a request that ran out as declined. Returns whether it did. It's over when its event ended for that too, also
 * for a yes from a moment before the end that comes second.
 */
export function endIfRunOut(
  place: AttendeeRow,
  { status, endedBy }: Pick<EventRow, "status" | "endedBy">,
  now: Date
): boolean {
  const isEnded = status === "cancelled" && endedBy === "noAnswer"
  const isOver = place.status === "pending" && (isEnded || hasRunOut(place, now))
  if (isOver) {
    Object.assign(place, { status: "declined", answerBy: null, ...byNoAnswer } satisfies Partial<AttendeeRow>)
  }
  return isOver
}

/** What someone said or did about the time an event had before it moved. Their answer stays, as one from before. */
export const forgetOldTime = {
  proposedStartTime: null,
  proposedEndTime: null,
  answeredAt: null,
  attended: null
} as const satisfies Partial<AttendeeRow>

/** Shows a place in a big class that moved as it will be, when the change hasn't reached that person yet. */
function forgetIfBehind(place: AttendeeRow, { startTime, endTime }: Pick<EventRow, "startTime" | "endTime">): void {
  const { startTime: known, busyTo } = place
  if (known.getTime() !== startTime.getTime() || (busyTo !== null && busyTo.getTime() !== endTime.getTime())) {
    Object.assign(place, forgetOldTime)
  }
}

type Reader = Pick<Engine, "config" | "db" | "now">

/** Who hosts an event, always in the same order. Someone who was taken off isn't one of them. */
export const hostsIn = (rows: readonly AttendeeRow[]): AttendeeRow[] =>
  rows
    .filter(({ role, status }) => role === "host" && status === "confirmed")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || ((a.userId ?? "") < (b.userId ?? "") ? -1 : 1))

const isAttendee: Where = { field: "role", value: "attendee" }

/**
 * Counts who's in the events that some conditions find, without reading a row for each person. A request whose time is
 * up doesn't count.
 */
export async function countWhere(
  { config, db, now }: Reader,
  conditions: readonly (readonly Where[])[]
): Promise<(eventId: string) => Crowd> {
  const groups = await Promise.all(
    conditions.map(async (where) =>
      db.countGroups({
        model: attendeeModel,
        where: [
          ...where,
          isAttendee,
          { field: "status", operator: "in", value: ["confirmed", "pending"] },
          ...notRunOut(now)
        ],
        groupBy: ["eventId", "status"]
      })
    )
  )
  const found = new Map<string, { coming: number; taken: number }>()
  for (const { group, count } of groups.flat()) {
    const { eventId, status } = group as Pick<AttendeeRow, "status"> & { eventId: string }
    const { coming, taken } = found.get(eventId) ?? { coming: 0, taken: 0 }
    found.set(eventId, {
      coming: coming + (status === "confirmed" ? count : 0),
      taken: taken + count
    })
  }
  return (eventId) => ({ coming: 0, taken: 0, ...found.get(eventId), most: config.limits.peoplePerEvent })
}

/** The order that says whose place an event shows, when several are theirs: one they still have, and then the first. */
const ranks: readonly AttendeeRow["status"][] = ["confirmed", "pending", "invited", "declined", "cancelled", "replaced"]
export const byRank = (a: AttendeeRow, b: AttendeeRow) =>
  ranks.indexOf(a.status) - ranks.indexOf(b.status) ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  (a.id < b.id ? -1 : 1)

/** Finds who booked some events for themselves alone. */
async function findMakers({ db }: Reader, events: readonly EventRow[]): Promise<Map<string, Placed>> {
  const eventIds = events
    .filter((event) => !isMadeByHost(event) && event.settings.capacity === null)
    .map(({ id }) => id)
  const rows = await findIn<AttendeeRow>(db, attendeeModel, "eventId", eventIds, [
    isAttendee,
    { field: "bookingId", matches: [{ field: "isInvited", value: false }] }
  ])
  return addBookings(
    db,
    new Map(eventIds.map((id) => [id, rows.filter(({ eventId }) => eventId === id).sort(byRank)[0]]))
  )
}

/** Reads the bookings of one place in each of some events. */
async function addBookings(
  db: Reader["db"],
  places: ReadonlyMap<string, AttendeeRow | undefined>
): Promise<Map<string, Placed>> {
  const bookingIds = [...places.values()].map((place) => place?.bookingId).filter(isPresent)
  const bookings = await findIn<BookingRow>(db, bookingModel, "id", bookingIds)
  return new Map(
    [...places].flatMap(([eventId, place]): [string, Placed][] => {
      const booking = bookings.find(({ id }) => id === place?.bookingId)
      return place && booking ? [[eventId, { place, booking }]] : []
    })
  )
}

/** An event with its hosts, and without the people in it. */
export type HostedEvent = Pick<LoadedEvent, "event" | "hosts" | "hasEnded">

/** Reads who hosts some events, and shows the ones that nobody answered in time as cancelled. */
export async function loadHosts(
  { db, now }: Pick<Reader, "db" | "now">,
  events: readonly EventRow[]
): Promise<HostedEvent[]> {
  const rows = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "eventId",
    events.map(({ id }) => id),
    [
      { field: "role", value: "host" },
      { field: "status", value: "confirmed" }
    ]
  )
  return events.map((event) => {
    const hosts = hostsIn(rows.filter(({ eventId }) => eventId === event.id))
    // Its hosts keep their time until the last request in it is over, and for good once someone has a place.
    const hasEnded = event.status === "scheduled" && hosts.some((host) => hasRunOut(host, now))
    if (hasEnded) {
      Object.assign(event, { status: "cancelled", ...byNoAnswer } satisfies Partial<EventRow>)
    }
    return { event, hosts, hasEnded }
  })
}

/** Reads who hosts the new dates of some series, by the series. The order is always the same. */
export async function readSeriesHosts(
  db: Reader["db"],
  seriesIds: readonly string[]
): Promise<(seriesId: string) => string[]> {
  const rows = await findIn<SeriesHostRow>(db, seriesHostModel, "seriesId", seriesIds)
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.userId < b.userId ? -1 : 1))
  return (id) => rows.filter(({ seriesId }) => seriesId === id).map(({ userId }) => userId)
}

/** Loads some series by their ids, in any order. */
export async function loadSeries(db: Reader["db"], seriesIds: readonly string[]): Promise<LoadedSeries[]> {
  const [rows, hostsOf] = await Promise.all([
    findIn<SeriesRow>(db, seriesModel, "id", seriesIds),
    readSeriesHosts(db, seriesIds)
  ])
  return rows.map((series) => ({ series, hostIds: hostsOf(series.id) }))
}

/** What everyone who looks at an event gets. The same event is the same object, whichever of its places it's for. */
type Frame = HostedEvent & Pick<LoadedEvent, "crowd" | "series">

async function loadFrames(reader: Reader, events: readonly EventRow[]): Promise<Map<string, Frame>> {
  const ids = events.map(({ id }) => id)
  const seriesIds = unique(events.map(({ seriesId }) => seriesId).filter(isPresent))
  const [series, hosted, crowdOf] = await Promise.all([
    loadSeries(reader.db, seriesIds),
    loadHosts(reader, events),
    countWhere(
      reader,
      pagesOf(ids, listSize).map((value): Where[] => [{ field: "eventId", operator: "in", value }])
    )
  ])
  const seriesOf = new Map(series.map((one) => [one.series.id, one]))
  return new Map(
    hosted.map((one) => [
      one.event.id,
      { ...one, crowd: crowdOf(one.event.id), series: seriesOf.get(one.event.seriesId ?? "") ?? null }
    ])
  )
}

/** Puts a place in its event. A place that's read twice is one object, so a change to it shows everywhere. */
function placeIn(frame: Frame, maker: Placed | null, own: Placed | null, now: Date): LoadedEvent {
  const mine = own?.place.id === maker?.place.id ? maker : own
  if (maker && mine !== maker) {
    endIfRunOut(maker.place, frame.event, now)
  }
  const ranOut = mine !== null && endIfRunOut(mine.place, frame.event, now)
  if (mine) {
    forgetIfBehind(mine.place, frame.event)
  }
  return { ...frame, maker, place: mine?.place ?? null, booking: mine?.booking ?? null, ranOut }
}

/** Reads the places in some events that they're opened for, such as the caller's own. */
export type ReadOwn = (events: readonly Pick<EventRow, "id" | "orgId" | "startTime">[]) => Promise<AttendeeRow[]>

/** Loads some events, in the same order. */
export async function loadAround(
  reader: Reader,
  events: readonly EventRow[],
  readOwn: ReadOwn = async () => []
): Promise<LoadedEvent[]> {
  const findOwn = async () => {
    // Someone whose request ran out has no place any more, so they can ask again before its timer has run.
    const own = (await readOwn(events)).filter((row) => row.status !== "pending" || !hasRunOut(row, reader.now))
    const ofEvent = (id: string) => own.filter(({ eventId }) => eventId === id).sort(byRank)[0]
    return addBookings(reader.db, new Map(events.map(({ id }) => [id, ofEvent(id)])))
  }
  const [frames, makers, mine] = await Promise.all([loadFrames(reader, events), findMakers(reader, events), findOwn()])
  return events.map(({ id }) => placeIn(frames.get(id)!, makers.get(id) ?? null, mine.get(id) ?? null, reader.now))
}

/**
 * Loads an event. Who's in it is read after the event, whose number says which change came last. So a change that goes
 * by these rows is refused when another one landed in between.
 */
export async function loadEvent(reader: Reader, eventId: string, readOwn?: ReadOwn): Promise<LoadedEvent | null> {
  const event = await findById<EventRow>(reader.db, eventModel, eventId)
  const [loaded] = event ? await loadAround(reader, [event], readOwn) : []
  return loaded ?? null
}

/** Adds the booking of each of some places, in the same order. */
export async function withBookings({ db }: Pick<Reader, "db">, places: readonly AttendeeRow[]): Promise<Placed[]> {
  const ids = places.map(({ bookingId }) => bookingId).filter(isPresent)
  const bookings = new Map((await findIn<BookingRow>(db, bookingModel, "id", ids)).map((one) => [one.id, one]))
  return places.flatMap((place) => {
    const booking = bookings.get(place.bookingId ?? "")
    return booking ? [{ place, booking }] : []
  })
}

/** Everyone in some events with one of some statuses, by the event, in the order they came. */
export async function loadPeopleIn(
  { db, now }: Pick<Reader, "db" | "now">,
  events: readonly LoadedEvent[],
  statuses: readonly BookingStatus[] = partOfIt
): Promise<Map<string, Placed[]>> {
  if (events.length === 0) {
    return new Map()
  }
  const where: Where[] = [
    { field: "eventId", operator: "in", value: events.map(({ event }) => event.id) },
    isAttendee,
    { field: "status", operator: "in", value: statuses }
  ]
  const known = new Map(
    events
      .flatMap(({ maker, place, booking }) => [
        ...(maker ? [maker] : []),
        ...(place && booking ? [{ place, booking }] : [])
      ])
      .map((one) => [one.place.id, one])
  )
  const rows = await db.findMany<AttendeeRow>({
    model: attendeeModel,
    where,
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ]
  })
  const bookings = rows.every(({ id }) => known.has(id))
    ? []
    : await db.findMany<BookingRow>({
        model: bookingModel,
        where: [{ from: attendeeModel, field: "bookingId", matches: where }]
      })
  const byId = new Map(bookings.map((one) => [one.id, one]))
  const people = new Map(events.map(({ event }): [string, Placed[]] => [event.id, []]))
  const eventOf = new Map(events.map(({ event }) => [event.id, event]))
  for (const row of rows) {
    const eventId = row.eventId ?? ""
    const [event, theirs] = [eventOf.get(eventId), byId.get(row.bookingId ?? "")]
    const one = known.get(row.id) ?? (theirs && { place: row, booking: theirs })
    if (event && one && !endIfRunOut(one.place, event, now) && statuses.some((status) => status === one.place.status)) {
      people.get(eventId)?.push(one)
    }
  }
  return people
}

/** Everyone in an event with one of some statuses, in the order they came. */
export async function loadPeople(
  reader: Pick<Reader, "db" | "now">,
  loaded: LoadedEvent,
  statuses?: readonly BookingStatus[]
): Promise<Placed[]> {
  return (await loadPeopleIn(reader, [loaded], statuses)).get(loaded.event.id) ?? []
}

export const byStart = (a: LoadedEvent, b: LoadedEvent) => a.event.startTime.getTime() - b.event.startTime.getTime()

/** What hosts wrote when they invited people, by booking. The last invitation counts. */
async function readInvitations({ db }: Reader, bookings: readonly BookingRow[]): Promise<Map<string, string>> {
  const invited = bookings.filter(({ isInvited }) => isInvited).map(({ id }) => id)
  const rows = await findIn<Pick<LogRow, "bookingId" | "details" | "createdAt">>(
    db,
    logModel,
    "bookingId",
    invited,
    [{ field: "type", value: "invited" }],
    ["bookingId", "details", "createdAt"]
  )
  return new Map(
    rows
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .flatMap(({ bookingId, details }): [string, string][] =>
        bookingId !== null && typeof details?.comment === "string" ? [[bookingId, details.comment]] : []
      )
  )
}

/** Loads some bookings, in as many queries as for one. Who's in an event is read after it, as in `loadEvent`. */
export async function loadBookings(reader: Reader, bookingIds: readonly string[]): Promise<LoadedBooking[]> {
  const { db } = reader
  const [bookings, places] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", bookingIds),
    findIn<Pick<AttendeeRow, "eventId">>(db, attendeeModel, "bookingId", bookingIds, [], ["eventId"])
  ])
  const events = await findIn<EventRow>(db, eventModel, "id", places.map(({ eventId }) => eventId).filter(isPresent))
  return joinPlaces(reader, { bookings, events }, async () => findIn(db, attendeeModel, "bookingId", bookingIds))
}

/** Loads what someone can do with some places goes by: the event with its hosts, and nothing of who else is in it. */
export async function loadLightly(reader: Reader, places: readonly AttendeeRow[]): Promise<BookedEvent[]> {
  const { db, now } = reader
  const [bookings, events] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", places.map(({ bookingId }) => bookingId).filter(isPresent)),
    findIn<EventRow>(db, eventModel, "id", places.map(({ eventId }) => eventId).filter(isPresent))
  ])
  const hosted = new Map((await loadHosts(reader, events)).map((one) => [one.event.id, one]))
  const byId = new Map(bookings.map((one) => [one.id, one]))
  const crowd = { coming: 0, taken: 0, most: 0 }
  return places
    .flatMap((place): BookedEvent[] => {
      const booking = byId.get(place.bookingId ?? "")
      const one = hosted.get(place.eventId ?? "")
      if (!booking || !one) {
        return []
      }
      const ranOut = endIfRunOut(place, one.event, now)
      forgetIfBehind(place, one.event)
      return [{ ...one, series: null, crowd, maker: null, place, booking, ranOut }]
    })
    .sort(byStart)
}

/** How many of a booking's dates a list has. */
const datesListed = 10

/** What a date says about a booking when a list leaves the date out. */
const summary = ["id", "bookingId", "eventId", "startTime", "status", "requestId", "answerBy", "updatedAt"] as const
type Summary = Pick<AttendeeRow, (typeof summary)[number]>

/** Works out what someone has on the dates that a list leaves out. */
async function readLeftOut({ db, now }: Reader, rows: readonly Summary[]): Promise<(DateLeftOut & Summary)[]> {
  const cancelled = await findIn<Pick<EventRow, "id" | "endedBy">>(
    db,
    eventModel,
    "id",
    rows.map(({ eventId }) => eventId).filter(isPresent),
    [{ field: "status", value: "cancelled" }],
    ["id", "endedBy"]
  )
  const endedBy = new Map(cancelled.map((event) => [event.id, event.endedBy]))
  const statusOf = ({ eventId, status, answerBy }: Summary): BookingStatus => {
    const isOver = endedBy.get(eventId ?? "") === "noAnswer" || hasRunOut({ answerBy }, now)
    if (status === "pending" && isOver) {
      return "declined"
    }
    const isCalledOff = endedBy.has(eventId ?? "") && isPartOfIt({ status })
    return isCalledOff || status === "replaced" ? "cancelled" : status
  }
  return rows.map((row) => ({ ...row, status: statusOf(row) }))
}

/**
 * Loads the booking of each of some places for a list. It has the date that was found first, then the ones that come
 * after it in the list's order, and then the others, up to ten.
 */
export async function loadListed(
  reader: Reader,
  found: readonly AttendeeRow[],
  { isLatestFirst }: { isLatestFirst: boolean }
): Promise<LoadedBooking[]> {
  const { db } = reader
  const bookingIds = found.map(({ bookingId }) => bookingId).filter(isPresent)
  const [bookings, rows] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", bookingIds),
    findIn<Summary>(db, attendeeModel, "bookingId", bookingIds, [], summary)
  ])
  const ofBooking = new Map<string | null, Summary[]>(found.map(({ bookingId }) => [bookingId, []]))
  rows.forEach((row) => ofBooking.get(row.bookingId)?.push(row))
  const isListed = new Map<string, number>()
  for (const { id, bookingId, startTime } of found) {
    const after = ({ startTime: time }: Summary) => (time.getTime() - startTime.getTime()) * (isLatestFirst ? -1 : 1)
    const rank = (row: Summary) => (row.id === id ? -1 : Number(after(row) < 0))
    const inOrder = (ofBooking.get(bookingId) ?? []).sort(
      (a, b) => rank(a) - rank(b) || Math.abs(after(a)) - Math.abs(after(b))
    )
    inOrder.slice(0, datesListed).forEach((row, index) => isListed.set(row.id, index))
  }
  const known = new Set(found.map(({ id }) => id))
  const [listed, leftOut] = [rows.filter(({ id }) => isListed.has(id)), rows.filter(({ id }) => !isListed.has(id))]
  const [others, events, rest] = await Promise.all([
    findIn<AttendeeRow>(
      db,
      attendeeModel,
      "id",
      listed.map(({ id }) => id).filter((id) => !known.has(id))
    ),
    findIn<EventRow>(db, eventModel, "id", listed.map(({ eventId }) => eventId).filter(isPresent)),
    readLeftOut(reader, leftOut)
  ])
  const loaded = await joinPlaces(reader, { bookings, events }, async () => [...found, ...others])
  return bookingIds.flatMap((bookingId): LoadedBooking[] => {
    const one = loaded.find(({ booking }) => booking.id === bookingId)
    if (!one) {
      return []
    }
    const place = ({ place: { id } }: BookedEvent) => isListed.get(id) ?? datesListed
    return [
      {
        ...one,
        events: [...one.events].sort((a, b) => place(a) - place(b)),
        leftOut: rest.filter((row) => row.bookingId === bookingId)
      }
    ]
  })
}

async function joinPlaces(
  reader: Reader,
  { bookings, events }: { bookings: readonly BookingRow[]; events: readonly EventRow[] },
  readRows: () => Promise<AttendeeRow[]>
): Promise<LoadedBooking[]> {
  const [frames, rows, comments] = await Promise.all([
    loadFrames(reader, events),
    readRows(),
    readInvitations(reader, bookings)
  ])
  const bookingOf = ({ bookingId }: AttendeeRow) => bookings.find(({ id }) => id === bookingId)
  // Whoever booked it is only looked up for the people they brought along.
  const others = rows.filter((row) => bookingOf(row)?.isInvited).map(({ eventId }) => frames.get(eventId ?? "")?.event)
  const makers = await findMakers(reader, unique(others.filter(isPresent)))
  const makerOf = (eventId: string): Placed | null => {
    const maker = makers.get(eventId)
    const same = rows.find(({ id }) => id === maker?.place.id)
    return maker ? { place: same ?? maker.place, booking: (same && bookingOf(same)) ?? maker.booking } : null
  }
  return bookings.map((booking) => ({
    booking,
    invitationComment: comments.get(booking.id) ?? null,
    events: rows
      .filter(({ bookingId }) => bookingId === booking.id)
      .flatMap((row): BookedEvent[] => {
        const frame = frames.get(row.eventId ?? "")
        if (!frame) {
          return []
        }
        const own = { place: row, booking }
        const isTheirs = !booking.isInvited && !isMadeByHost(frame.event) && frame.event.settings.capacity === null
        const loaded = placeIn(frame, isTheirs ? own : makerOf(frame.event.id), own, reader.now)
        return [{ ...loaded, ...own }]
      })
      .sort(byStart)
  }))
}

export async function loadBooking(reader: Reader, bookingId: string): Promise<LoadedBooking | null> {
  const [loaded] = await loadBookings(reader, [bookingId])
  return loaded ?? null
}

/** The host who needs another time, while nobody has answered. Their row has what they said. */
export function requestIn<Host extends Pick<AttendeeRow, "answer">>(hosts: readonly Host[]): Host | null {
  return hosts.find(({ answer }) => answer === "maybe" || answer === "no") ?? null
}

/** The names, pictures and addresses of people, and their time zones. */
export type Directory = { users: Map<string, IdentityUser>; schedules: Map<string, ScheduleRow> }

/** Looks people up, all at once. Someone without a default schedule has no time zone. */
export async function readDirectory({ db, identity }: Engine, userIds: Iterable<string | null>): Promise<Directory> {
  const ids = unique(userIds).filter(isPresent)
  if (ids.length === 0) {
    return { users: new Map(), schedules: new Map() }
  }
  const [users, schedules] = await Promise.all([
    identity.getUsers ? identity.getUsers(ids) : [],
    findIn<ScheduleRow>(db, scheduleModel, "defaultKey", ids)
  ])
  return {
    users: new Map(users.map((user) => [user.id, user])),
    schedules: new Map(schedules.map((schedule) => [schedule.userId, schedule]))
  }
}

/** Everyone that some events name. */
export function peopleIn(events: readonly LoadedEvent[]): (string | null)[] {
  return events.flatMap(({ event, hosts, place: own, maker }) => [
    ...hosts.map(({ userId }) => userId),
    event.endedById,
    own?.endedById ?? null,
    maker?.place.endedById ?? null
  ])
}
