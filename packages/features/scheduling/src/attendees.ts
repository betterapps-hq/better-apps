// Who's in an event, for its hosts and for each other, and who came.
import type { CountGroup, Where } from "better-apps"
import { isStaff, knowsWhere, openEvent, type OpenEvent } from "./access.js"
import { byStaff, send } from "./change.js"
import { requireStaffOf } from "./changeEvent.js"
import type { Config } from "./config.js"
import { decodeCursor, pageLimit, toPage } from "./cursor.js"
import { engineOf, findIn, isPresent, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, SchedulingError } from "./errors.js"
import { whereAnswer } from "./filters.js"
import type { Parsed } from "./inputs.js"
import {
  countAhead,
  endIfRunOut,
  isBooked,
  isInWhole,
  isPartOfIt,
  partOfIt,
  withBookings,
  withoutRunOut,
  type LoadedSeries
} from "./load.js"
import { makeChange } from "./makeChange.js"
import { hasStarted, refuse } from "./notice.js"
import { pagesOf } from "./pagesOf.js"
import type { Attendee, AttendeeCounts, BookingStatus } from "./records.js"
import { runHook } from "./rules.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  type AttendeeRow,
  type BookingRow,
  type EventRow,
  type SeriesRow
} from "./schema.js"
import { openSeries } from "./seriesAccess.js"
import { toAttendee, toEvent, toMember } from "./views.js"
import { seriesWaitlistCloses, isOnWaitlist, isWaitlistClosed, waitlistCloses } from "./waitlistTime.js"

const inEvent = ({ id }: Pick<EventRow, "id">): Where[] => [
  { field: "eventId", value: id },
  { field: "role", value: "attendee" }
]

/** Who's listed unless a call asks for others: everyone who's in it or was asked to come, and not who's waiting. */
const listed = partOfIt.filter((status) => status !== "waitlisted")

/** What everyone's status in an event or a series goes by, besides their own row. */
type Standing = {
  isCancelled: boolean
  /** Whether it ended because nobody answered, so everyone who still waited in it is declined. */
  isUnanswered: boolean
  /** Whether nobody waits for a place in it any more. */
  isClosed: boolean
}

const standingOf = (event: EventRow, series: LoadedSeries | null, now: Date): Standing => ({
  isCancelled: event.status === "cancelled",
  isUnanswered: event.status === "cancelled" && event.endedBy === "noAnswer",
  isClosed: isWaitlistClosed(waitlistCloses({ event, series }), now)
})

const standingOfSeries = (series: SeriesRow, now: Date): Standing => ({
  isCancelled: series.status === "cancelled",
  isUnanswered: false,
  isClosed: isWaitlistClosed(seriesWaitlistCloses(series), now)
})

/** What someone's status is, by the one that's saved, while their time to answer isn't up. */
function shownAs(status: BookingStatus, { isCancelled, isUnanswered, isClosed }: Standing): BookingStatus {
  if (status === "pending" && isUnanswered) {
    return "declined"
  }
  const isOver = isCancelled ? isPartOfIt({ status }) : isClosed && isOnWaitlist(status)
  return isOver ? "cancelled" : status
}

/** What becomes of someone's status once their time to answer is up, also before a timer has saved that. */
const onceRunOut = { pending: "declined", offered: "cancelled" } as const satisfies Partial<
  Record<BookingStatus, BookingStatus>
>
const canRunOut = Object.keys(onceRunOut) as (keyof typeof onceRunOut)[]

/** Tells who ran out of time from everyone else. */
const splitByEnd = (now: Date): { ranOut: Where[]; others: Where[] } => ({
  ranOut: [
    { field: "status", operator: "in", value: canRunOut },
    { field: "answerBy", operator: "lte", value: now }
  ],
  others: [
    { field: "status", operator: "not_in", value: canRunOut, connector: "OR" },
    { field: "answerBy", value: null, connector: "OR" },
    { field: "answerBy", operator: "gt", value: now, connector: "OR" }
  ]
})

/** The ways that a row can have one of some statuses. There are none when nothing was asked for. */
function waysToHave(asked: readonly BookingStatus[], standing: Standing, now: Date): Where[][] {
  const { ranOut, others } = splitByEnd(now)
  const saved = [...partOfIt, "declined" as const, "cancelled" as const]
  const inTime = saved.filter((status) => asked.includes(shownAs(status, standing)))
  const late = canRunOut.filter((status) => asked.includes(onceRunOut[status]))
  const isOneOf = (value: readonly BookingStatus[]): Where => ({ field: "status", operator: "in", value })
  return [
    ...(inTime.length === 0 ? [] : [[isOneOf(inTime), ...others]]),
    ...(late.length === 0 ? [] : [[isOneOf(late), ...ranOut]])
  ]
}

const noStatuses = (): Record<BookingStatus, number> => ({
  confirmed: 0,
  offered: 0,
  pending: 0,
  waitlisted: 0,
  invited: 0,
  declined: 0,
  cancelled: 0
})

/** Works out how many people are ahead of each of some rows that are waiting. */
async function readAhead(
  engine: Engine,
  id: string,
  rows: readonly Pick<AttendeeRow, "status" | "waitNumber">[],
  what: "event" | "series"
): Promise<(row: Pick<AttendeeRow, "waitNumber">) => number> {
  const waiting = rows.flatMap(({ status, waitNumber }) =>
    status === "waitlisted" && waitNumber !== null ? [{ id, waitNumber }] : []
  )
  if (waiting.length === 0) {
    return () => 0
  }
  const aheadOf = await countAhead(engine, waiting, what)
  return ({ waitNumber }) => (waitNumber === null ? 0 : aheadOf({ id, waitNumber }))
}

/** Text in one of these fields. */
const containsText = (fields: readonly string[], search: string): Where[] =>
  fields.map((field) => ({ field, operator: "contains", value: search, mode: "insensitive", connector: "OR" }))

const inOrder = [
  { field: "createdAt", direction: "asc" },
  { field: "id", direction: "asc" }
] as const

/** Counts whoever ran out of time, by what they had until then. */
function countRunOut({ status }: Pick<AttendeeCounts, "status">, late: readonly CountGroup[]): void {
  for (const { group, count } of late) {
    status[onceRunOut[group["status"] as keyof typeof onceRunOut]] += count
  }
}

/** Whether what someone answered counts. While they wait for a place, nobody expects them. */
const isComing = (status: BookingStatus, { isClosed }: Standing): boolean =>
  isPartOfIt({ status }) && status !== "waitlisted" && !(status === "offered" && isClosed)

/** How many people have each status, gave each answer, and came. Everyone counts, whatever was asked for. */
async function countAttendees({ db, now }: Engine, event: EventRow, standing: Standing): Promise<AttendeeCounts> {
  const { ranOut, others } = splitByEnd(now)
  const [groups, late] = await Promise.all([
    db.countGroups({
      model: attendeeModel,
      where: [...inEvent(event), ...others],
      groupBy: ["status", "answer", "attended"]
    }),
    db.countGroups({ model: attendeeModel, where: [...inEvent(event), ...ranOut], groupBy: ["status"] })
  ])
  const counts: AttendeeCounts = {
    status: noStatuses(),
    answer: { yes: 0, no: 0, maybe: 0, none: 0 },
    attended: { true: 0, false: 0, none: 0 }
  }
  countRunOut(counts, late)
  for (const { group, count } of groups) {
    const { status, answer, attended } = group as Pick<AttendeeRow, "answer" | "attended"> & { status: BookingStatus }
    counts.status[shownAs(status, standing)] += count
    if (isComing(status, standing)) {
      counts.answer[answer ?? "none"] += count
      counts.attended[attended === null ? "none" : (String(attended) as "true" | "false")] += count
    }
  }
  return counts
}

/** What someone who's in an event sees of the others. */
const nameOf = ({ id, name }: Attendee): Attendee => ({
  id,
  name,
  status: null,
  waitlistPosition: null,
  bookingId: null,
  userId: null,
  email: null,
  timeZone: null,
  isInvited: null,
  additionalFields: null,
  answer: null,
  comment: null,
  proposedTime: null,
  answeredBefore: null,
  answerBy: null,
  attended: null
})

function requireSeen(engine: Engine, { loaded, standing }: OpenEvent, input: Parsed<"listAttendees">): void {
  if (isStaff(standing)) {
    return
  }
  // Whoever still waits for a place sees nobody's name yet.
  const isInIt = standing.isBooker && isBooked(loaded) && knowsWhere(loaded.place)
  if (!isInIt || !loaded.event.settings.showAttendees) {
    if (!isInIt) {
      requireActor(engine)
    }
    forbid("You can't see who's in this event.")
  }
  if (input.status || input.answer || input.attended !== undefined) {
    forbid("Only its hosts and managers can pick people by their status or answer.")
  }
}

export type AttendeePage<AdditionalFields = unknown> = {
  attendees: Attendee<AdditionalFields>[]
  /** For hosts and managers, on the first page. */
  counts: AttendeeCounts | null
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export type SeriesAttendeeCounts = Pick<AttendeeCounts, "status" | "answer">

export type SeriesAttendeePage<AdditionalFields = unknown> = {
  /** Each person in the series once. Their `id` is their booking's, and what they answered is about its next date. */
  attendees: Attendee<AdditionalFields>[]
  /** On the first page. Whether people came is about one date. */
  counts: SeriesAttendeeCounts | null
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export async function listAttendees(
  config: Config,
  context: Context,
  input: Parsed<"listAttendees">
): Promise<AttendeePage> {
  const engine = engineOf(config, context)
  const { eventId, key, status, answer, attended, search, cursor, limit } = input
  const opened = await openEvent(engine, eventId, { key })
  requireSeen(engine, opened, input)
  const { event, series } = opened.loaded
  const isForStaff = isStaff(opened.standing)
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const standing = standingOf(event, series, engine.now)
  const named = containsText(isForStaff ? ["name", "email"] : ["name"], search ?? "")
  const ways = waysToHave(isForStaff ? (status ?? listed) : ["confirmed"], standing, engine.now)
  const readRows = async () =>
    ways.length === 0 || answer?.length === 0
      ? []
      : engine.db.findMany<AttendeeRow>({
          model: attendeeModel,
          where: [
            ...inEvent(event),
            ...(answer ? [whereAnswer(answer)] : []),
            ...(attended === undefined ? [] : [{ field: "attended", value: attended === "none" ? null : attended }]),
            ...(search ? [{ field: "bookingId", matches: named }] : [])
          ],
          matchAny: ways,
          sortBy: inOrder,
          after: after && { createdAt: after.time, id: after.id },
          limit: pageLimit(limit) + 1
        })
  const [rows, counts] = await Promise.all([
    readRows(),
    isForStaff && cursor === undefined ? countAttendees(engine, event, standing) : null
  ])
  const { page, cursor: next } = toPage(rows, limit, ({ createdAt }) => createdAt)
  page.forEach((row) => endIfRunOut(row, opened.loaded, engine.now))
  const isWhole = isInWhole(opened.loaded)
  const [people, aheadOf] = await Promise.all([
    withBookings(engine, page),
    readAhead(engine, isWhole ? series!.series.id : event.id, page, isWhole ? "series" : "event")
  ])
  const attendees = people.map((one) => toAttendee(event, one, aheadOf(one.place)))
  return { attendees: isForStaff ? attendees : attendees.map(nameOf), counts, cursor: next }
}

/** The date of a series that people's answers are about: the next one, or the last when all of them are over. */
async function readAnsweredDate({ db, now }: Engine, seriesId: string): Promise<EventRow | null> {
  const dates = await db.findMany<EventRow>({
    model: eventModel,
    where: [{ field: "seriesId", value: seriesId }],
    sortBy: { field: "startTime", direction: "asc" }
  })
  const on = dates.filter(({ status }) => status === "scheduled")
  const some = on.length > 0 ? on : dates
  return some.find(({ startTime }) => startTime > now) ?? some.at(-1) ?? null
}

/** How many people in a series have each status, and gave each answer for one of its dates. */
async function countInSeries(
  { db, now }: Engine,
  { id }: SeriesRow,
  standing: Standing,
  answered: EventRow | null
): Promise<SeriesAttendeeCounts> {
  const inSeries: Where = { field: "seriesId", value: id }
  const { ranOut, others } = splitByEnd(now)
  const coming: Where = { field: "status", operator: "in", value: listed.filter((one) => isComing(one, standing)) }
  const [statuses, late, answers] = await Promise.all([
    db.countGroups({ model: bookingModel, where: [inSeries, ...others], groupBy: ["status"] }),
    db.countGroups({ model: bookingModel, where: [inSeries, ...ranOut], groupBy: ["status"] }),
    answered
      ? db.countGroups({ model: attendeeModel, where: [...inEvent(answered), coming, ...others], groupBy: ["answer"] })
      : []
  ])
  const counts: SeriesAttendeeCounts = { status: noStatuses(), answer: { yes: 0, no: 0, maybe: 0, none: 0 } }
  countRunOut(counts, late)
  for (const { group, count } of statuses) {
    counts.status[shownAs(group["status"] as BookingStatus, standing)] += count
  }
  for (const { group, count } of answers) {
    counts.answer[(group as Pick<AttendeeRow, "answer">).answer ?? "none"] += count
  }
  return counts
}

export async function listSeriesAttendees(
  config: Config,
  context: Context,
  input: Parsed<"listSeriesAttendees">
): Promise<SeriesAttendeePage> {
  const engine = engineOf(config, context)
  const { seriesId, status = listed, answer, search, cursor, limit } = input
  const { loaded, standing } = await openSeries(engine, seriesId)
  if (!isStaff(standing)) {
    requireActor(engine)
    forbid("Only its hosts and managers can see who's in this series.")
  }
  const { series } = loaded
  if (!series.bookedAsWhole) {
    throw new SchedulingError(
      "CONFLICT",
      "This series is booked by the date. Use `listAttendees` for one date, or `listBookings` with its `seriesId`."
    )
  }
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const inSeries = standingOfSeries(series, engine.now)
  const ways = waysToHave(status, inSeries, engine.now)
  const answered = await readAnsweredDate(engine, seriesId)
  const hasAnswered = (about: EventRow, one: NonNullable<typeof answer>): Where => ({
    from: attendeeModel,
    field: "bookingId",
    matches: [...inEvent(about), whereAnswer(one)]
  })
  const [rows, counts] = await Promise.all([
    ways.length === 0 || answer?.length === 0
      ? []
      : engine.db.findMany<BookingRow>({
          model: bookingModel,
          where: [
            { field: "seriesId", value: seriesId },
            ...(answer && answered ? [hasAnswered(answered, answer)] : []),
            ...(search ? containsText(["name", "email"], search) : [])
          ],
          matchAny: ways,
          sortBy: inOrder,
          after: after && { createdAt: after.time, id: after.id },
          limit: pageLimit(limit) + 1
        }),
    cursor === undefined ? countInSeries(engine, series, inSeries, answered) : null
  ])
  const { page, cursor: next } = toPage(rows, limit, ({ createdAt }) => createdAt)
  page.forEach((booking) => withoutRunOut(booking, series, engine.now))
  const [places, aheadOf] = await Promise.all([
    answered
      ? findIn<AttendeeRow>(
          engine.db,
          attendeeModel,
          "bookingId",
          page.map(({ id }) => id),
          [{ field: "eventId", value: answered.id }]
        )
      : [],
    readAhead(engine, seriesId, page as (BookingRow & { status: BookingStatus })[], "series")
  ])
  const placeOf = new Map(places.map((place) => [place.bookingId, place]))
  return {
    attendees: page.map((booking) => toMember(series, booking, placeOf.get(booking.id), aheadOf(booking))),
    counts,
    cursor: next
  }
}

export async function markAttendance(
  config: Config,
  context: Context,
  asked: Parsed<"markAttendance">
): Promise<{ attendees: Attendee[] }> {
  const engine = engineOf(config, context)
  const opened = await openEvent(engine, asked.eventId)
  requireStaffOf(engine, opened, "Only its hosts and managers can say who came.")
  const { loaded, directory } = opened
  const { event } = loaded
  const { attendees: marks } = await runHook(engine, "markAttendance", asked, config.inputs.markAttendance, {
    event: toEvent(loaded, directory)
  })
  if (event.status === "cancelled") {
    throw new SchedulingError("CONFLICT", "This event was cancelled, so nobody came.")
  }
  if (!hasStarted(loaded, engine.now) && marks.some(({ attended }) => attended === false)) {
    refuse({ code: "CLOSED", message: "Nobody can have missed this before it starts." })
  }
  // Only the people it names, and only at this time, so two hosts can mark at once and a move takes the marks off.
  const isMarked: Where[] = [
    ...inEvent(event),
    { field: "startTime", value: event.startTime },
    {
      field: "status",
      operator: "in",
      value: listed.filter((one) => isComing(one, standingOf(event, loaded.series, engine.now)))
    },
    ...splitByEnd(engine.now).others
  ]
  const rows = await findIn<AttendeeRow>(
    engine.db,
    attendeeModel,
    "bookingId",
    marks.map(({ bookingId }) => bookingId),
    isMarked
  )
  const placeOf = new Map(rows.map((row) => [row.bookingId, row]))
  const people = await withBookings(engine, marks.map(({ bookingId }) => placeOf.get(bookingId)).filter(isPresent))
  if (people.length < marks.length) {
    throw new SchedulingError("CONFLICT", "Someone in the list isn't in this event any more. Look at it again.")
  }
  const wanted = new Map(marks.map(({ bookingId, attended }) => [placeOf.get(bookingId)?.id, attended]))
  const changed = people.filter(({ place }) => place.attended !== wanted.get(place.id))
  if (changed.length > 0) {
    await makeChange(
      engine,
      async (draft) => {
        for (const attended of [true, false, null]) {
          const ids = changed.map(({ place }) => place.id).filter((id) => wanted.get(id) === attended)
          if (ids.length > 0) {
            draft.first.push(...markAll(ids, isMarked, { attended, updatedAt: engine.now }))
          }
        }
        changed.forEach(({ place }) => Object.assign(place, { attended: wanted.get(place.id) ?? null }))
        send(draft, "attendance.marked", {
          event: toEvent(loaded, directory),
          attendees: changed.map((one) => toAttendee(event, one, 0))
        })
      },
      byStaff(engine)
    )
  }
  return { attendees: people.map((one) => toAttendee(event, one, 0)) }
}

/** The people in one statement. D1 takes 100 values in it, and the rest of it has some too. */
const markedAtOnce = 85

const markAll = (ids: readonly string[], where: readonly Where[], update: Partial<AttendeeRow>) =>
  pagesOf(ids, markedAtOnce).map((value) => ({
    type: "updateMany" as const,
    model: attendeeModel,
    where: [{ field: "id", operator: "in" as const, value }, ...where],
    update
  }))
