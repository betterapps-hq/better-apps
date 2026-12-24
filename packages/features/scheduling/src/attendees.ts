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
import { isBooked, isPartOfIt, partOfIt, type Placed } from "./load.js"
import { hasStarted, refuse } from "./notice.js"
import { pagesOf } from "./pagesOf.js"
import type { Attendee, AttendeeCounts, BookingStatus } from "./records.js"
import { runHook } from "./rules.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow, type EventRow } from "./schema.js"
import { toAttendee, toEvent } from "./views.js"

const inEvent = ({ id }: Pick<EventRow, "id">): Where[] => [
  { field: "eventId", value: id },
  { field: "role", value: "attendee" }
]

/** Adds the booking of each of some places, in the same order. */
async function addBookings({ db }: Engine, places: readonly AttendeeRow[]): Promise<Placed[]> {
  const ids = places.map(({ bookingId }) => bookingId).filter(isPresent)
  const bookings = new Map((await findIn<BookingRow>(db, bookingModel, "id", ids)).map((one) => [one.id, one]))
  return places.flatMap((place) => {
    const booking = bookings.get(place.bookingId ?? "")
    return booking ? [{ place, booking }] : []
  })
}

/** The statuses that rows have for the ones that are asked for. In a cancelled event, everyone's place is cancelled. */
function savedAs(asked: readonly BookingStatus[] | undefined, isCancelled: boolean): BookingStatus[] {
  if (!asked) {
    return [...partOfIt]
  }
  const isIn = (status: BookingStatus) => partOfIt.some((one) => one === status)
  const kept = asked.filter((status) => !isCancelled || !isIn(status))
  return isCancelled && asked.includes("cancelled") ? [...kept, ...partOfIt] : kept
}

/** How many people have each status, gave each answer, and came. Everyone counts, whatever was asked for. */
async function countAttendees({ db, now }: Engine, event: EventRow): Promise<AttendeeCounts> {
  const groups = await db.countGroups({
    model: attendeeModel,
    where: [
      ...inEvent(event),
      { field: "answerBy", value: null, connector: "OR" },
      { field: "answerBy", operator: "gt", value: now, connector: "OR" }
    ],
    groupBy: ["status", "answer", "attended"]
  })
  const counts: AttendeeCounts = {
    status: { confirmed: 0, pending: 0, invited: 0, declined: 0, cancelled: 0 },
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
  const statuses = isForStaff ? savedAs(status, event.status === "cancelled") : (["confirmed"] as const)
  const named: Where[] = (isForStaff ? ["name", "email"] : ["name"]).map((field) => ({
    field,
    operator: "contains",
    value: search ?? "",
    mode: "insensitive",
    connector: "OR"
  }))
  const readRows = async () =>
    statuses.length === 0 || answer?.length === 0
      ? []
      : engine.db.findMany<AttendeeRow>({
          model: attendeeModel,
          where: [
            ...inEvent(event),
            { field: "status", operator: "in", value: statuses },
            ...(answer ? [whereAnswer(answer)] : []),
            ...(attended === undefined ? [] : [{ field: "attended", value: attended === "none" ? null : attended }]),
            ...(search ? [{ field: "bookingId", matches: named }] : [])
          ],
          sortBy: [
            { field: "createdAt", direction: "asc" },
            { field: "id", direction: "asc" }
          ],
          after: after && { createdAt: after.time, id: after.id },
          limit: pageLimit(limit) + 1
        })
  const [rows, counts] = await Promise.all([
    readRows(),
    isForStaff && cursor === undefined ? countAttendees(engine, event) : null
  ])
  const { page, cursor: next } = toPage(rows, limit, ({ createdAt }) => createdAt)
  // A request that ran out is over, also before its timer has saved that.
  const isOver = ({ status: saved, answerBy }: AttendeeRow) =>
    saved === "pending" && answerBy !== null && answerBy <= engine.now
  const people = await addBookings(
    engine,
    page.filter((row) => !isOver(row))
  )
  const attendees = people.map((one) => toAttendee(event, one))
  return { attendees: isForStaff ? attendees : attendees.map(nameOf), counts, cursor: next }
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
    { field: "status", operator: "in", value: partOfIt }
  ]
  const rows = await findIn<AttendeeRow>(
    engine.db,
    attendeeModel,
    "id",
    marks.map(({ id }) => id),
    isMarked
  )
  const people = await addBookings(engine, marks.map(({ id }) => rows.find((row) => row.id === id)).filter(isPresent))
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
