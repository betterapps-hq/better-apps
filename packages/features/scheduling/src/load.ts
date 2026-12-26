import type { IdentityUser, Where } from "better-apps"
import {
  findById,
  findIn,
  groupsOf,
  isPresent,
  listSize,
  readSchedulesOf,
  readUsers,
  unique,
  type Engine
} from "./engine.js"
import { pagesOf } from "./pagesOf.js"
import type { BookingStatus, EndingRule } from "./records.js"
import { readResourceIds } from "./resourceLinks.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  logModel,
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
import { seriesWaitlistCloses, isOnWaitlist, isWaitlistClosed, ruleThatEnded, waitlistCloses } from "./waitlistTime.js"

/** Someone's place in an event, with their booking. */
export type Placed = { place: AttendeeRow; booking: BookingRow }

/** How many people an event has. They're counted when it's read, so this never differs from who's in it. */
export type Crowd = {
  /** Who has a place. */
  coming: number
  /** Who has one, asked for one, or has one held from the waitlist. Each of them takes a seat. */
  taken: number
  /** Whose place is held until they confirm it. */
  offered: number
  /** Who's waiting for a place. */
  waiting: number
  /** Who was still on the waitlist when it closed, until they're told. They take no seat. */
  late: number
  /** The most people an event takes in this app. */
  most: number
}

/** Nobody is in it. */
export const emptyCrowd = (most: number): Crowd => ({ coming: 0, taken: 0, offered: 0, waiting: 0, late: 0, most })

/** A series, with who hosts the dates that are added to it. */
export type LoadedSeries = {
  series: SeriesRow
  hostIds: string[]
  /** What the dates that are added to it use. */
  resourceIds: string[]
  /** Who's in the series, when it's booked as a whole. By the date, each date has its own. */
  crowd: Crowd | null
}

/** An event with its hosts, and one place in it: that of the booking it was opened for, or the caller's own. */
export type LoadedEvent = {
  event: EventRow
  /** What it's a date of. */
  series: LoadedSeries | null
  hosts: AttendeeRow[]
  /** What it uses, such as a room. */
  resourceIds: string[]
  crowd: Crowd
  /** Whoever booked it for themselves alone. Nobody did with a `capacity`, or when a host made it. */
  maker: Placed | null
  place: AttendeeRow | null
  booking: BookingRow | null
  /** How many people on the waitlist are ahead of this place, or `0` when it isn't waiting. */
  ahead: number
  /**
   * What this place was until its time was up, when that isn't saved yet: a request, a place held from the waitlist, or
   * a wait for one. The place itself says it's over already.
   */
  ranOut: "pending" | "offered" | "waitlisted" | null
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

/**
 * Whether someone has a place, or one that a host or they themselves still have to confirm. Each of them takes a seat.
 */
export const isIn = ({ status }: Pick<AttendeeRow, "status">): boolean =>
  status === "confirmed" || status === "pending" || status === "offered"

/** Whether a booking is for a series as a whole, and not for some dates. */
export const isWhole = ({ seriesId }: Pick<BookingRow, "seriesId">): boolean => seriesId !== null

/** The series that a booking is for as a whole, or `null` when it's for some dates. */
export const wholeSeriesOf = ({ booking, events }: Pick<LoadedBooking, "booking" | "events">): LoadedSeries | null =>
  isWhole(booking) ? (events[0]?.series ?? null) : null

/**
 * Whether what happens to someone's place in a series as a whole goes for a date too: one that's ahead, and one that a
 * host cancelled, since that can come back. A date that started stays as it was.
 */
export const isLeft = ({ status, startTime }: Pick<EventRow, "status" | "startTime">, now: Date): boolean =>
  status === "cancelled" || startTime > now

/** Whether a date of a series was given a time of its own. */
export const isMovedAlone = ({ startTime, originalStartTime }: Pick<EventRow, "startTime" | "originalStartTime">) =>
  originalStartTime !== null && startTime.getTime() !== originalStartTime.getTime()

/** The statuses of everyone an event is about: who's in it, who's waiting for a place, and who was asked to come. */
export const partOfIt = [
  "confirmed",
  "offered",
  "pending",
  "waitlisted",
  "invited"
] as const satisfies readonly BookingStatus[]

export const isPartOfIt = ({ status }: { status: AttendeeRow["status"] | null }): boolean =>
  partOfIt.some((one) => one === status)

/** Whether an event is a date of a series that's booked as a whole, so nobody has a place in only this one. */
export const isInWhole = ({ series }: Pick<LoadedEvent, "series">): boolean => series?.series.bookedAsWhole === true

/** Whether a host made an event for people to sign up for, and not somebody who booked a time. */
export const isMadeByHost = ({ eventTypeId }: Pick<EventRow, "eventTypeId">): boolean => eventTypeId === null

/** Whether an event is somebody's own booking, which nobody else can book a place in. */
export const isForOne = (event: Pick<EventRow, "eventTypeId" | "settings">): boolean =>
  !isMadeByHost(event) && event.settings.capacity === null

/** How many people asked for a place that a host still has to confirm. */
export const askingIn = ({ taken, coming, offered }: Crowd): number => taken - coming - offered

/** How many of some seats nobody has, also while someone is waiting for them. */
export const freeOf = ({ taken }: Pick<Crowd, "taken">, seats: number): number => Math.max(0, seats - taken)

/** How many of some seats anyone can take. Whoever is waiting comes first. */
export const seatsIn = (crowd: Crowd, seats: number): number => (crowd.waiting > 0 ? 0 : freeOf(crowd, seats))

/** What says how many more people can get into an event. */
export type HasSeats = { event: Pick<EventRow, "eventTypeId" | "settings" | "status">; crowd: Crowd }

/** How many more people can get into an event. */
export function seatsLeft({ event, crowd }: HasSeats): number {
  const seats = event.settings.capacity ?? (isMadeByHost(event) ? crowd.most : 0)
  return event.status === "cancelled" ? 0 : seatsIn(crowd, seats)
}

/** Whether someone's time to answer is up. From then on it's over for whoever looks, also before a timer has run. */
export const hasRunOut = ({ answerBy }: Pick<AttendeeRow, "answerBy">, now: Date): boolean =>
  answerBy !== null && answerBy <= now

/** Leaves out the requests and the held places whose time is up. */
export const notRunOut = (now: Date): Where[] => [
  { field: "answerBy", value: null, connector: "OR" },
  { field: "answerBy", operator: "gt", value: now, connector: "OR" }
]

const byNoAnswer = { reason: null, endedBy: "noAnswer", endedById: null } as const

/** What someone has once a rule ended it. A request is declined, and whoever was on the waitlist is off it. */
export const endedByRule = (rule: EndingRule) =>
  ({
    status: rule === "noAnswer" ? "declined" : "cancelled",
    answerBy: null,
    reason: null,
    endedBy: rule,
    endedById: null
  }) as const satisfies Partial<AttendeeRow>

/** An event, and what it's a date of. */
type InEvent = {
  event: Pick<EventRow, "status" | "endedBy" | "startTime" | "settings">
  series: Pick<LoadedSeries, "series"> | null
}

/**
 * Which rule ended someone's place, also before anything saved that. When an event was cancelled, that's what its
 * people hear. A request is over when its event ended for that too, also for a yes from a moment before the end that
 * comes second.
 */
export function ruleFor(place: Pick<AttendeeRow, "status" | "answerBy">, date: InEvent, now: Date): EndingRule | null {
  const { event, series } = date
  if (place.status === "pending" && event.status === "cancelled" && event.endedBy === "noAnswer") {
    return "noAnswer"
  }
  const { status } = series?.series.bookedAsWhole ? series.series : event
  return status === "cancelled" && place.status !== "pending" ? null : ruleThatEnded(place, waitlistCloses(date), now)
}

/**
 * Shows a request that nobody answered in time as declined, and whoever's time on the waitlist is up as off it. Returns
 * what they had until then, or `null` when it isn't over.
 */
export function endIfRunOut(place: AttendeeRow, date: InEvent, now: Date): LoadedEvent["ranOut"] {
  const { status } = place
  const rule = ruleFor(place, date, now)
  if (rule) {
    Object.assign(place, endedByRule(rule))
  }
  return rule && (status as LoadedEvent["ranOut"])
}

/** The same for what someone has in a series as a whole. Their rows run out at the same moment. */
export function withoutRunOut(booking: BookingRow, series: SeriesRow | null, now: Date): BookingRow {
  const isOver = series?.status === "cancelled" && booking.status !== "pending"
  const rule = isOver ? null : ruleThatEnded(booking, series && seriesWaitlistCloses(series), now)
  return rule ? Object.assign(booking, endedByRule(rule)) : booking
}

/** What someone said or did about the time an event had before it moved. Their answer stays, as one from before. */
export const forgetOldTime = {
  proposedStartTime: null,
  proposedEndTime: null,
  answeredAt: null,
  attended: null
} as const satisfies Partial<AttendeeRow>

/** Shows a place in a big event that moved as it will be, when the change hasn't reached that person yet. */
export function forgetIfBehind(
  place: AttendeeRow,
  { startTime, endTime }: Pick<EventRow, "startTime" | "endTime">
): void {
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

/** How many rows there are of people with each status, before it's known whether a waitlist closed. */
type Counted = Pick<Crowd, "coming" | "taken" | "offered" | "waiting">

/** What an event or a series has, out of the rows that were counted. Once its waitlist closed, nobody is waiting. */
export function crowdOf({ config, now }: Reader, counted: Counted, closes: Date | null): Crowd {
  const { offered, waiting, taken } = counted
  const most = config.limits.peoplePerEvent
  return isWaitlistClosed(closes, now)
    ? { ...counted, taken: taken - offered, offered: 0, waiting: 0, late: offered + waiting, most }
    : { ...counted, late: 0, most }
}

/** Counts the rows of the people in some things, by which one. What ran out doesn't count. */
async function countBy(
  { db, now }: Reader,
  { model, field }: { model: string; field: string },
  conditions: readonly (readonly Where[])[]
): Promise<(id: string) => Counted> {
  const groups = await Promise.all(
    conditions.map(async (where) =>
      db.countGroups({
        model,
        where: [
          ...where,
          { field: "status", operator: "in", value: ["confirmed", "offered", "pending", "waitlisted"] },
          ...notRunOut(now)
        ],
        groupBy: [field, "status"]
      })
    )
  )
  const none: Counted = { coming: 0, taken: 0, offered: 0, waiting: 0 }
  const found = new Map<unknown, Counted>()
  for (const { group, count } of groups.flat()) {
    const known = found.get(group[field]) ?? none
    const has = (status: BookingStatus) => (group["status"] === status ? count : 0)
    found.set(group[field], {
      coming: known.coming + has("confirmed"),
      taken: known.taken + count - has("waitlisted"),
      offered: known.offered + has("offered"),
      waiting: known.waiting + has("waitlisted")
    })
  }
  return (id) => found.get(id) ?? none
}

/** Counts who's in the events that some conditions find, without reading a row for each person. */
export async function countWhere(
  reader: Reader,
  conditions: readonly (readonly Where[])[]
): Promise<(eventId: string) => Counted> {
  return countBy(
    reader,
    { model: attendeeModel, field: "eventId" },
    conditions.map((where) => [...where, isAttendee])
  )
}

/** The order that says whose place an event shows, when several are theirs: one they still have, and then the first. */
const ranks: readonly AttendeeRow["status"][] = [...partOfIt, "declined", "cancelled", "replaced"]
export const byRank = (a: AttendeeRow, b: AttendeeRow) =>
  ranks.indexOf(a.status) - ranks.indexOf(b.status) ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  (a.id < b.id ? -1 : 1)

/** Finds who booked some events for themselves alone. */
async function findMakers({ db }: Reader, events: readonly EventRow[]): Promise<Map<string, Placed>> {
  const eventIds = events.filter(isForOne).map(({ id }) => id)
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

/** An event with its hosts and what it uses, and without the people in it. */
export type HostedEvent = Pick<LoadedEvent, "event" | "hosts" | "resourceIds" | "hasEnded">

/** Reads who hosts some events and what they use, and shows the ones that nobody answered in time as cancelled. */
export async function loadHosts(
  { db, now }: Pick<Reader, "db" | "now">,
  events: readonly EventRow[]
): Promise<HostedEvent[]> {
  const ids = events.map(({ id }) => id)
  const [rows, resourceIdsOf] = await Promise.all([
    findIn<AttendeeRow>(db, attendeeModel, "eventId", ids, [
      { field: "role", value: "host" },
      { field: "status", value: "confirmed" }
    ]),
    readResourceIds(db, "event", ids)
  ])
  return events.map((event) => {
    const hosts = hostsIn(rows.filter(({ eventId }) => eventId === event.id))
    // Its hosts keep their time until the last request in it is over, and for good once someone has a place.
    const hasEnded = event.status === "scheduled" && hosts.some((host) => hasRunOut(host, now))
    if (hasEnded) {
      Object.assign(event, { status: "cancelled", ...byNoAnswer } satisfies Partial<EventRow>)
    }
    return { event, hosts, resourceIds: resourceIdsOf(event.id), hasEnded }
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

/**
 * Loads some series by their ids, in any order. Their rows come first, whose number says which change came last, as in
 * `loadEvent`. So a change that goes by their hosts, their resources, or who's in a series as a whole is refused when
 * another one landed in between.
 */
export async function loadSeries(reader: Reader, seriesIds: readonly string[]): Promise<LoadedSeries[]> {
  return loadAroundSeries(reader, await findIn<SeriesRow>(reader.db, seriesModel, "id", seriesIds))
}

/** Reads what belongs to some series whose rows were just read: their hosts, their resources and how many are in them. */
async function loadAroundSeries(reader: Reader, rows: readonly SeriesRow[]): Promise<LoadedSeries[]> {
  const { db } = reader
  const ids = rows.map(({ id }) => id)
  const whole = rows.filter(({ bookedAsWhole }) => bookedAsWhole).map(({ id }) => id)
  const [hostsOf, resourceIdsOf, counted] = await Promise.all([
    readSeriesHosts(db, ids),
    readResourceIds(db, "series", ids),
    countBy(
      reader,
      { model: bookingModel, field: "seriesId" },
      pagesOf(whole, listSize).map((value): Where[] => [{ field: "seriesId", operator: "in", value }])
    )
  ])
  return rows.map((series) => ({
    series,
    hostIds: hostsOf(series.id),
    resourceIds: resourceIdsOf(series.id),
    crowd: series.bookedAsWhole ? crowdOf(reader, counted(series.id), seriesWaitlistCloses(series)) : null
  }))
}

/** What everyone who looks at an event gets. The same event is the same object, whichever of its places it's for. */
type Frame = HostedEvent & Pick<LoadedEvent, "crowd" | "series">

/** `known` has the series that were just read, so they aren't read again. */
async function loadFrames(
  reader: Reader,
  events: readonly EventRow[],
  known: readonly LoadedSeries[] = []
): Promise<Map<string, Frame>> {
  const isKnown = (id: string) => known.some(({ series }) => series.id === id)
  const readingRows = findIn<SeriesRow>(
    reader.db,
    seriesModel,
    "id",
    unique(events.map(({ seriesId }) => seriesId).filter(isPresent)).filter((id) => !isKnown(id))
  )
  const readSeries = async () => loadAroundSeries(reader, await readingRows)
  // In a series as a whole, a date that's left has the people of the series.
  const hasCrowdOf = (event: EventRow, series: SeriesRow | undefined) =>
    isLeft(event, reader.now) && series?.bookedAsWhole === true
  const readCrowds = async () => {
    // Counting the people on many dates of a large series takes longer than finding out that nobody has to.
    const all = [...known.map(({ series }) => series), ...(events.length > 1 ? await readingRows : [])]
    const seriesOf = new Map(all.map((one) => [one.id, one]))
    const ids = events.filter((event) => !hasCrowdOf(event, seriesOf.get(event.seriesId ?? ""))).map(({ id }) => id)
    return countWhere(
      reader,
      pagesOf(ids, listSize).map((value): Where[] => [{ field: "eventId", operator: "in", value }])
    )
  }
  const [series, hosted, counted] = await Promise.all([readSeries(), loadHosts(reader, events), readCrowds()])
  const seriesOf = new Map([...known, ...series].map((one) => [one.series.id, one]))
  return new Map(
    hosted.map((one) => {
      const { event } = one
      const itsSeries = seriesOf.get(event.seriesId ?? "") ?? null
      const ofSeries = hasCrowdOf(event, itsSeries?.series) ? itsSeries?.crowd : null
      const crowd = ofSeries ?? crowdOf(reader, counted(event.id), waitlistCloses({ event, series: itsSeries }))
      return [event.id, { ...one, crowd, series: itsSeries }]
    })
  )
}

/** Puts a place in its event. A place that's read twice is one object, so a change to it shows everywhere. */
function placeIn(frame: Frame, maker: Placed | null, own: Placed | null, now: Date): LoadedEvent {
  const mine = own?.place.id === maker?.place.id ? maker : own
  if (maker && mine !== maker) {
    endIfRunOut(maker.place, frame, now)
  }
  const ranOut = mine && endIfRunOut(mine.place, frame, now)
  if (mine) {
    forgetIfBehind(mine.place, frame.event)
  }
  return { ...frame, maker, place: mine?.place ?? null, booking: mine?.booking ?? null, ahead: 0, ranOut }
}

/** Something that people wait for, and the number that one of them has. */
type Waiting = { id: string; waitNumber: number }

/** Counts who joined the waitlist of some events or series before some numbers. Nobody asks for one that closed. */
export async function countAhead(
  { db }: Pick<Reader, "db">,
  waiting: readonly Waiting[],
  what: "event" | "series"
): Promise<(one: Waiting) => number> {
  const isEvent = what === "event"
  const [model, field] = isEvent ? [attendeeModel, "eventId"] : [bookingModel, "seriesId"]
  const ids = unique(waiting.map(({ id }) => id))
  const last = Math.max(...waiting.map(({ waitNumber }) => waitNumber))
  type Row = { waitNumber: number } & Record<string, unknown>
  const rows = await findIn<Row & { id: string }>(
    db,
    model,
    field,
    ids,
    [
      ...(isEvent ? [{ field: "role", value: "attendee" }] : []),
      { field: "status", value: "waitlisted" },
      { field: "waitNumber", operator: "lt", value: last }
    ],
    [field, "waitNumber"]
  )
  const byId = groupsOf(rows, (row) => String(row[field]))
  return ({ id, waitNumber }) => (byId.get(id) ?? []).filter((row) => row.waitNumber < waitNumber).length
}

/** Works out how many people are ahead of each place that waits for its event or its series. */
async function addAhead(reader: Reader, all: readonly LoadedEvent[]): Promise<void> {
  const waiting = all.flatMap((loaded) => {
    const { place, booking, event, series } = loaded
    const waitNumber = isInWhole(loaded) ? booking?.waitNumber : place?.waitNumber
    return place?.status === "waitlisted" && waitNumber
      ? [{ loaded, isWhole: isInWhole(loaded), id: isInWhole(loaded) ? series!.series.id : event.id, waitNumber }]
      : []
  })
  await Promise.all(
    [true, false].map(async (isWholeSeries) => {
      const some = waiting.filter(({ isWhole }) => isWhole === isWholeSeries)
      const aheadOf = some.length > 0 ? await countAhead(reader, some, isWholeSeries ? "series" : "event") : () => 0
      some.forEach((one) => {
        one.loaded.ahead = aheadOf(one)
      })
    })
  )
}

/** Reads the places in some events that they're opened for, such as the caller's own. */
export type ReadOwn = (events: readonly Pick<EventRow, "id" | "orgId" | "startTime">[]) => Promise<AttendeeRow[]>

/**
 * Loads some events, in the same order. `known` is the series that all of them are dates of, when that was just read.
 */
export async function loadAround(
  reader: Reader,
  events: readonly EventRow[],
  readOwn: ReadOwn = async () => [],
  known: LoadedSeries | null = null
): Promise<LoadedEvent[]> {
  const readingFrames = loadFrames(reader, events, known ? [known] : [])
  const findOwn = async () => {
    const rows = await readOwn(events)
    // Only a waitlist needs its event to know whether someone is still on it.
    const frames = rows.some(({ status }) => isOnWaitlist(status)) ? await readingFrames : null
    // Someone whose request ran out has no place any more, so they can ask again before its timer has run.
    const isOver = (row: AttendeeRow) =>
      isOnWaitlist(row.status)
        ? ruleFor(row, frames!.get(row.eventId ?? "")!, reader.now) !== null
        : row.status === "pending" && hasRunOut(row, reader.now)
    const own = rows.filter((row) => !isOver(row))
    const ofEvent = (id: string) => own.filter(({ eventId }) => eventId === id).sort(byRank)[0]
    return addBookings(reader.db, new Map(events.map(({ id }) => [id, ofEvent(id)])))
  }
  const [frames, makers, mine] = await Promise.all([readingFrames, findMakers(reader, events), findOwn()])
  const loaded = events.map(({ id }) =>
    placeIn(frames.get(id)!, makers.get(id) ?? null, mine.get(id) ?? null, reader.now)
  )
  await addAhead(reader, loaded)
  return loaded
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

/**
 * Adds the booking of each of some places, in the same order. `series` is the series they're all in, booked as a whole.
 * `known` are their bookings, when those were just read.
 */
export async function withBookings(
  { db, now }: Pick<Reader, "db" | "now">,
  places: readonly AttendeeRow[],
  series: SeriesRow | null = null,
  known?: readonly BookingRow[]
): Promise<Placed[]> {
  const ids = places.map(({ bookingId }) => bookingId).filter(isPresent)
  const rows = known ?? (await findIn<BookingRow>(db, bookingModel, "id", ids))
  const bookings = new Map(rows.map((one) => [one.id, withoutRunOut(one, series, now)]))
  return places.flatMap((place) => {
    const booking = bookings.get(place.bookingId ?? "")
    return booking ? [{ place, booking }] : []
  })
}

/**
 * Everyone in some events with one of some statuses, by the event, in the order they came. When the events are ending,
 * that's what people on their waitlists hear, also when their time on it was up a moment ago and nothing said so yet.
 */
export async function loadPeopleIn(
  { db, now }: Pick<Reader, "db" | "now">,
  events: readonly LoadedEvent[],
  statuses: readonly BookingStatus[] = partOfIt,
  { isEnding = false }: { isEnding?: boolean } = {}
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
  const readBookings = async () =>
    db.findMany<BookingRow>({
      model: bookingModel,
      where: [{ from: attendeeModel, field: "bookingId", matches: where }]
    })
  // Someone who booked a time for themselves is nearly always the only one in it, and known already.
  const hasOthers = events.some(({ event }) => !isForOne(event))
  const [rows, first] = await Promise.all([
    db.findMany<AttendeeRow>({
      model: attendeeModel,
      where,
      sortBy: [
        { field: "createdAt", direction: "asc" },
        { field: "id", direction: "asc" }
      ]
    }),
    hasOthers ? readBookings() : null
  ])
  const bookings = first ?? (rows.every(({ id }) => known.has(id)) ? [] : await readBookings())
  const seriesOf = new Map(events.flatMap(({ series }) => (series ? [[series.series.id, series.series]] : [])))
  const byId = new Map(
    bookings.map((one) => [
      one.id,
      isEnding && isOnWaitlist(one.status) ? one : withoutRunOut(one, seriesOf.get(one.seriesId ?? "") ?? null, now)
    ])
  )
  const people = new Map(events.map(({ event }): [string, Placed[]] => [event.id, []]))
  const eventOf = new Map(events.map((loaded) => [loaded.event.id, loaded]))
  for (const row of rows) {
    const eventId = row.eventId ?? ""
    const [event, theirs] = [eventOf.get(eventId), byId.get(row.bookingId ?? "")]
    const one = known.get(row.id) ?? (theirs && { place: row, booking: theirs })
    if (!event || !one) {
      continue
    }
    const ranOut = isEnding && isOnWaitlist(one.place.status) ? null : endIfRunOut(one.place, event, now)
    if (ranOut === null && statuses.some((status) => status === one.place.status)) {
      people.get(eventId)?.push(one)
    }
  }
  return people
}

/** Everyone in an event with one of some statuses, in the order they came. */
export async function loadPeople(
  reader: Pick<Reader, "db" | "now">,
  loaded: LoadedEvent,
  statuses?: readonly BookingStatus[],
  options?: { isEnding?: boolean }
): Promise<Placed[]> {
  return (await loadPeopleIn(reader, [loaded], statuses, options)).get(loaded.event.id) ?? []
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

/**
 * Loads some bookings, in as many queries as for one. Who's in an event is read after it, as in `loadEvent`. In a
 * series as a whole it's the number of the series that says which change came last, so everything else is read after
 * that. `known` is the series that all of them are in, when it was read already.
 */
export async function loadBookings(
  reader: Reader,
  bookingIds: readonly string[],
  known: LoadedSeries | null = null
): Promise<LoadedBooking[]> {
  const { db } = reader
  const read = async () =>
    Promise.all([
      findIn<BookingRow>(db, bookingModel, "id", bookingIds),
      Promise.all(
        pagesOf(unique(bookingIds), listSize).map(async (value) =>
          db.findMany<EventRow>({
            model: eventModel,
            where: [{ from: attendeeModel, field: "eventId", matches: [{ field: "bookingId", operator: "in", value }] }]
          })
        )
      )
    ])
  const first = await read()
  const allSeries = known
    ? [known]
    : await loadSeries(reader, unique(first[0].map(({ seriesId }) => seriesId).filter(isPresent)))
  const [bookings, found] = known !== null || allSeries.length === 0 ? first : await read()
  const events = [...new Map(found.flat().map((event) => [event.id, event])).values()]
  const readRows = async () => findIn<AttendeeRow>(db, attendeeModel, "bookingId", bookingIds)
  const loaded = new Map(
    (await joinPlaces(reader, { bookings, events, allSeries }, readRows)).map((own) => [own.booking.id, own])
  )
  return unique(bookingIds).flatMap((id) => loaded.get(id) ?? [])
}

/**
 * Loads what someone can do with some places goes by: the event with its hosts, and nothing of who else is in it.
 * `allSeries` are the series that the events are dates of.
 */
export async function loadLightly(
  reader: Reader,
  places: readonly AttendeeRow[],
  allSeries: readonly LoadedSeries[]
): Promise<BookedEvent[]> {
  const { db, now } = reader
  const [bookings, events] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", places.map(({ bookingId }) => bookingId).filter(isPresent)),
    findIn<EventRow>(db, eventModel, "id", places.map(({ eventId }) => eventId).filter(isPresent))
  ])
  const hosted = new Map((await loadHosts(reader, events)).map((one) => [one.event.id, one]))
  const seriesOf = new Map(allSeries.map((one) => [one.series.id, one]))
  const byId = new Map(
    bookings.map((one) => [one.id, withoutRunOut(one, seriesOf.get(one.seriesId ?? "")?.series ?? null, now)])
  )
  const crowd = emptyCrowd(0)
  return places
    .flatMap((place): BookedEvent[] => {
      const booking = byId.get(place.bookingId ?? "")
      const one = hosted.get(place.eventId ?? "")
      if (!booking || !one) {
        return []
      }
      const series = seriesOf.get(one.event.seriesId ?? "") ?? null
      const ranOut = endIfRunOut(place, { event: one.event, series }, now)
      forgetIfBehind(place, one.event)
      return [{ ...one, series, crowd, maker: null, place, booking, ahead: 0, ranOut }]
    })
    .sort(byStart)
}

/** How many of a booking's dates a list has. */
const datesListed = 10

/** What a date says about a booking when a list leaves the date out. */
const summary = ["id", "bookingId", "eventId", "startTime", "status", "requestId", "answerBy", "updatedAt"] as const
type Summary = Pick<AttendeeRow, (typeof summary)[number]>

/**
 * Works out what someone has on the dates that a list leaves out. In a series as a whole it's their booking that says
 * it, so these don't count there.
 */
async function readLeftOut({ db, now }: Reader, rows: readonly Summary[]): Promise<(DateLeftOut & Summary)[]> {
  const idsOf = (some: readonly Summary[]) => some.map(({ eventId }) => eventId).filter(isPresent)
  const [cancelled, waitedFor] = await Promise.all([
    findIn<Pick<EventRow, "id" | "endedBy">>(
      db,
      eventModel,
      "id",
      idsOf(rows),
      [{ field: "status", value: "cancelled" }],
      ["id", "endedBy"]
    ),
    findIn<Pick<EventRow, "id" | "startTime" | "settings">>(
      db,
      eventModel,
      "id",
      idsOf(rows.filter(({ status }) => isOnWaitlist(status))),
      [],
      ["id", "startTime", "settings"]
    )
  ])
  const endedBy = new Map(cancelled.map((event) => [event.id, event.endedBy]))
  const waited = new Map(waitedFor.map((event) => [event.id, event]))
  const statusOf = ({ eventId, status, answerBy }: Summary): BookingStatus => {
    const event = waited.get(eventId ?? "")
    const closes = event ? waitlistCloses({ event, series: null }) : null
    const isOver = endedBy.get(eventId ?? "") === "noAnswer" || hasRunOut({ answerBy }, now)
    if (status === "pending" && isOver) {
      return "declined"
    }
    const isCalledOff = endedBy.has(eventId ?? "") && isPartOfIt({ status })
    const isOff = isCalledOff || (event !== undefined && ruleThatEnded({ status, answerBy }, closes, now) !== null)
    return isOff || status === "replaced" ? "cancelled" : status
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
  const readEvents = async (eventIds: Iterable<string>) => findIn<EventRow>(db, eventModel, "id", [...eventIds])
  // Most bookings have one date, which was found already.
  const foundIn = new Set(found.map(({ eventId }) => eventId).filter(isPresent))
  const [bookings, rows, firstEvents] = await Promise.all([
    findIn<BookingRow>(db, bookingModel, "id", bookingIds),
    findIn<Summary>(db, attendeeModel, "bookingId", bookingIds, [], summary),
    readEvents(foundIn)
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
  const isAnother = (id: string | null): id is string => id !== null && !foundIn.has(id)
  const [others, moreEvents, rest] = await Promise.all([
    findIn<AttendeeRow>(
      db,
      attendeeModel,
      "id",
      listed.map(({ id }) => id).filter((id) => !known.has(id))
    ),
    readEvents(unique(listed.map(({ eventId }) => eventId).filter(isAnother))),
    readLeftOut(reader, leftOut)
  ])
  const events = [...firstEvents, ...moreEvents]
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
  {
    bookings,
    events,
    allSeries = []
  }: { bookings: readonly BookingRow[]; events: readonly EventRow[]; allSeries?: readonly LoadedSeries[] },
  readRows: () => Promise<AttendeeRow[]>
): Promise<LoadedBooking[]> {
  const [frames, rows, comments] = await Promise.all([
    loadFrames(reader, events, allSeries),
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
  const seriesOfBooking = ({ seriesId }: BookingRow) =>
    [...frames.values()].find(({ series }) => series !== null && series.series.id === seriesId)?.series?.series ?? null
  const loaded = bookings.map((booking) => ({
    booking: withoutRunOut(booking, seriesOfBooking(booking), reader.now),
    invitationComment: comments.get(booking.id) ?? null,
    events: rows
      .filter(({ bookingId }) => bookingId === booking.id)
      .flatMap((row): BookedEvent[] => {
        const frame = frames.get(row.eventId ?? "")
        if (!frame) {
          return []
        }
        const own = { place: row, booking }
        const isTheirs = !booking.isInvited && isForOne(frame.event)
        const inEvent = placeIn(frame, isTheirs ? own : makerOf(frame.event.id), own, reader.now)
        return [{ ...inEvent, ...own }]
      })
      .sort(byStart)
  }))
  await addAhead(
    reader,
    loaded.flatMap(({ events: dates }) => dates)
  )
  return loaded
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

/** Looks people up, all at once, unless the call did before. Someone without a default schedule has no time zone. */
export async function readDirectory(engine: Engine, userIds: Iterable<string | null>): Promise<Directory> {
  const ids = unique(userIds).filter(isPresent)
  const [users, all] = await Promise.all([readUsers(engine, ids), readSchedulesOf(engine, ids)])
  const schedules = new Map(
    [...all].flatMap(([id, theirs]) => {
      const schedule = theirs.find(({ defaultKey }) => defaultKey === id)
      return schedule ? [[id, schedule]] : []
    })
  )
  return { users, schedules }
}

/** Everyone that some events name, and that the series name that they're dates of. */
export function peopleIn(events: readonly LoadedEvent[]): (string | null)[] {
  return events.flatMap(({ event, series, hosts, place: own, booking, maker }) => [
    ...hosts.map(({ userId }) => userId),
    ...(series?.crowd ? series.hostIds : []),
    event.endedById,
    own?.endedById ?? null,
    booking?.endedById ?? null,
    maker?.place.endedById ?? null
  ])
}
