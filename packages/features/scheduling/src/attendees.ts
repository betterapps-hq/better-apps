// Who's in an event, for its hosts and for each other, and who came.
import type { Where } from "better-apps"
import { isStaff, openEvent, type OpenEvent } from "./access.js"
import { byStaff, makeChange, send } from "./change.js"
import { requireStaffOf } from "./changeEvent.js"
import type { Config } from "./config.js"
import { decodeCursor, pageLimit, toPage } from "./cursor.js"
import { engineOf, findIn, isPresent, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, SchedulingError } from "./errors.js"
import { whereAnswer } from "./filters.js"
import type { Parsed } from "./inputs.js"
import { endIfRunOut, isBooked, isPartOfIt, partOfIt, withBookings, withoutRunOut } from "./load.js"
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

const inEvent = ({ id }: Pick<EventRow, "id">): Where[] => [
  { field: "eventId", value: id },
  { field: "role", value: "attendee" }
]

/** The statuses that rows have for the ones that are asked for. In a cancelled event, everyone's place is cancelled. */
function savedAs(asked: readonly BookingStatus[], isCancelled: boolean): BookingStatus[] {
  const isIn = (status: BookingStatus) => partOfIt.some((one) => one === status)
  const kept = asked.filter((status) => !isCancelled || !isIn(status))
  return isCancelled && asked.includes("cancelled") ? [...kept, ...partOfIt] : kept
}

/** Tells the requests that ran out from everyone else. They're declined, also before their timer has saved that. */
function splitByEnd(
  { status, endedBy }: Pick<EventRow, "status" | "endedBy">,
  now: Date
): { ranOut: Where[]; others: Where[] } {
  const isWaiting: Where = { field: "status", value: "pending" }
  const isNotWaiting: Where = { field: "status", operator: "ne", value: "pending" }
  // The event ended because nobody answered, so everyone who still waited in it is declined.
  if (status === "cancelled" && endedBy === "noAnswer") {
    return { ranOut: [isWaiting], others: [isNotWaiting] }
  }
  return {
    ranOut: [isWaiting, { field: "answerBy", operator: "lte", value: now }],
    others: [
      { ...isNotWaiting, connector: "OR" },
      { field: "answerBy", value: null, connector: "OR" },
      { field: "answerBy", operator: "gt", value: now, connector: "OR" }
    ]
  }
}

/** The ways that a row can have one of some statuses. There are none when nothing was asked for. */
function waysToHave(statuses: readonly BookingStatus[], { ranOut, others }: ReturnType<typeof splitByEnd>): Where[][] {
  return [
    ...(statuses.length === 0 ? [] : [[{ field: "status", operator: "in" as const, value: statuses }, ...others]]),
    ...(statuses.includes("declined") ? [ranOut] : [])
  ]
}

/** Text in one of these fields. */
const containsText = (fields: readonly string[], search: string): Where[] =>
  fields.map((field) => ({ field, operator: "contains", value: search, mode: "insensitive", connector: "OR" }))

const inOrder = [
  { field: "createdAt", direction: "asc" },
  { field: "id", direction: "asc" }
] as const

/** How many people have each status, gave each answer, and came. Everyone counts, whatever was asked for. */
async function countAttendees({ db, now }: Engine, event: EventRow): Promise<AttendeeCounts> {
  const { ranOut, others } = splitByEnd(event, now)
  const [groups, declined] = await Promise.all([
    db.countGroups({
      model: attendeeModel,
      where: [...inEvent(event), ...others],
      groupBy: ["status", "answer", "attended"]
    }),
    db.count({ model: attendeeModel, where: [...inEvent(event), ...ranOut] })
  ])
  const counts: AttendeeCounts = {
    status: { confirmed: 0, pending: 0, invited: 0, declined, cancelled: 0 },
    answer: { yes: 0, no: 0, maybe: 0, none: 0 },
    attended: { true: 0, false: 0, none: 0 }
  }
  for (const { group, count } of groups) {
    const place = group as Pick<AttendeeRow, "status" | "answer" | "attended">
    const { status, answer, attended } = place
    const isIn = isPartOfIt(place)
    // Only a host's row is ever `replaced`.
    counts.status[status === "replaced" || (isIn && event.status === "cancelled") ? "cancelled" : status] += count
    if (isIn) {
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
  bookingId: null,
  userId: null,
  email: null,
  timeZone: null,
  isInvited: null,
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
  const isInIt = standing.isBooker && isBooked(loaded) && isPartOfIt(loaded.place)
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

export type AttendeePage = {
  attendees: Attendee[]
  /** For hosts and managers, on the first page. */
  counts: AttendeeCounts | null
  cursor: string | null
}

export type SeriesAttendeeCounts = Pick<AttendeeCounts, "status" | "answer">

export type SeriesAttendeePage = {
  /** Each person in the class once. Their `id` is their booking's, and what they answered is about its next date. */
  attendees: Attendee[]
  /** On the first page. Whether people came is about one date. */
  counts: SeriesAttendeeCounts | null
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
  const { event } = opened.loaded
  const isForStaff = isStaff(opened.standing)
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const statuses = savedAs(isForStaff ? (status ?? partOfIt) : ["confirmed"], event.status === "cancelled")
  const named = containsText(isForStaff ? ["name", "email"] : ["name"], search ?? "")
  const ways = waysToHave(statuses, splitByEnd(event, engine.now))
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
    isForStaff && cursor === undefined ? countAttendees(engine, event) : null
  ])
  const { page, cursor: next } = toPage(rows, limit, ({ createdAt }) => createdAt)
  page.forEach((row) => endIfRunOut(row, event, engine.now))
  const attendees = (await withBookings(engine, page)).map((one) => toAttendee(event, one))
  return { attendees: isForStaff ? attendees : attendees.map(nameOf), counts, cursor: next }
}

/** The date of a class that people's answers are about: the next one, or the last when all of them are over. */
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

/** How many people in a class have each status, and gave each answer for one of its dates. */
async function countInClass(
  { db, now }: Engine,
  { id, status: has }: SeriesRow,
  answered: EventRow | null
): Promise<SeriesAttendeeCounts> {
  const inClass: Where = { field: "seriesId", value: id }
  const { ranOut, others } = splitByEnd({ status: "scheduled", endedBy: null }, now)
  const isIn: Where = { field: "status", operator: "in", value: partOfIt }
  const [statuses, declined, answers] = await Promise.all([
    db.countGroups({ model: bookingModel, where: [inClass, ...others], groupBy: ["status"] }),
    db.count({ model: bookingModel, where: [inClass, ...ranOut] }),
    answered
      ? db.countGroups({ model: attendeeModel, where: [...inEvent(answered), isIn, ...others], groupBy: ["answer"] })
      : []
  ])
  const counts: SeriesAttendeeCounts = {
    status: { confirmed: 0, pending: 0, invited: 0, declined, cancelled: 0 },
    answer: { yes: 0, no: 0, maybe: 0, none: 0 }
  }
  for (const { group, count } of statuses) {
    const booking = group as Pick<AttendeeRow, "status">
    counts.status[
      booking.status === "replaced" || (has === "cancelled" && isPartOfIt(booking)) ? "cancelled" : booking.status
    ] += count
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
  const { seriesId, status = partOfIt, answer, search, cursor, limit } = input
  const { loaded, standing } = await openSeries(engine, seriesId)
  if (!isStaff(standing)) {
    requireActor(engine)
    forbid("Only its hosts and managers can see who's in this class.")
  }
  const { series } = loaded
  if (!series.bookedAsWhole) {
    throw new SchedulingError(
      "CONFLICT",
      "This class is booked by the date. Use `listAttendees` for one date, or `listBookings` with its `seriesId`."
    )
  }
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const ways = waysToHave(
    savedAs(status, series.status === "cancelled"),
    splitByEnd({ status: "scheduled", endedBy: null }, engine.now)
  )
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
    cursor === undefined ? countInClass(engine, series, answered) : null
  ])
  const { page, cursor: next } = toPage(rows, limit, ({ createdAt }) => createdAt)
  const places = answered
    ? await findIn<AttendeeRow>(
        engine.db,
        attendeeModel,
        "bookingId",
        page.map(({ id }) => id),
        [{ field: "eventId", value: answered.id }]
      )
    : []
  const placeOf = new Map(places.map((place) => [place.bookingId, place]))
  return {
    attendees: page.map((booking) => toMember(series, withoutRunOut(booking, engine.now), placeOf.get(booking.id))),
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
    { field: "status", operator: "in", value: partOfIt },
    ...splitByEnd(event, engine.now).others
  ]
  const rows = await findIn<AttendeeRow>(
    engine.db,
    attendeeModel,
    "id",
    marks.map(({ id }) => id),
    isMarked
  )
  const people = await withBookings(engine, marks.map(({ id }) => rows.find((row) => row.id === id)).filter(isPresent))
  if (people.length < marks.length) {
    throw new SchedulingError("CONFLICT", "Someone in the list isn't in this event any more. Look at it again.")
  }
  const wanted = new Map(marks.map(({ id, attended }) => [id, attended]))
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
          attendees: changed.map((one) => toAttendee(event, one))
        })
      },
      byStaff(engine)
    )
  }
  return { attendees: people.map((one) => toAttendee(event, one)) }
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
