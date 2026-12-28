// Clearing what's kept about someone, a part at a time, so each part fits in one request on Cloudflare D1's free plan.
import type { Where, WriteOperation } from "better-apps"
import { changeBooking, changePlace, logEvent, type Draft } from "./change.js"
import type { Config } from "./config.js"
import { endPlaces } from "./endPlaces.js"
import { engineOf, isPresent, unique, type Context, type Engine } from "./engine.js"
import type { Parsed } from "./inputs.js"
import {
  wholeSeriesOf,
  isPartOfIt,
  loadBooking,
  partOfIt,
  readDirectory,
  type BookedEvent,
  type LoadedBooking,
  type LoadedSeries
} from "./load.js"
import { makeChange } from "./makeChange.js"
import { isStillOpen, isWaitingForTime } from "./notice.js"
import { keepNumbers } from "./numbers.js"
import { setPlace } from "./places.js"
import {
  attendeeModel,
  bookingModel,
  eventModel,
  eventTypeHostModel,
  eventTypeModel,
  logModel,
  scheduleModel,
  seriesHostModel,
  seriesModel,
  type AttendeeRow,
  type BookingRow,
  type LogRow
} from "./schema.js"
import { endMember } from "./wholeSeries.js"

type Account = { userId: string; email: null; orgId: string | null }
type Address = { userId: null; email: string; orgId: string | null }

/** Whose data goes: an account's, or an address's, in one organization or in all of them. */
export type Removal = Account | Address

export type RemovalStep = {
  /** Whether that was the last part. Call it again until it is. */
  done: boolean
}

/** The bookings a part cancels. Each is a change of its own. */
const cancelledAtOnce = 2
/** The rows a part empties, in a statement that takes 100 values on D1. */
const emptiedAtOnce = 80

const inOrg = ({ orgId }: Removal): Where[] => (orgId === null ? [] : [{ field: "orgId", value: orgId }])

/** What identifies them on a row: their account, or their address when they booked without one. */
function whereThey({ userId, email }: Removal): Where[] {
  return userId === null
    ? [
        { field: "userId", value: null },
        { field: "email", value: email }
      ]
    : [{ field: "userId", value: userId }]
}

const emptyBooking = {
  userId: null,
  name: null,
  email: null,
  timeZone: null,
  additionalFields: null,
  reason: null,
  endedById: null
} satisfies Partial<BookingRow>

/** What someone said, and who they are. The row stays, so counts and other people's bookings are right. */
const emptyPlace = {
  userId: null,
  email: null,
  comment: null,
  reason: null,
  endedById: null,
  proposedStartTime: null,
  proposedEndTime: null,
  busyFrom: null,
  busyTo: null,
  busyNumber: null
} satisfies Partial<AttendeeRow>

const idIn = (ids: readonly string[], field = "id"): Where => ({ field, operator: "in", value: ids })

/** Whether a host called it off, and isn't waiting for another time. Everyone in it has heard that. */
const isCalledOff = (loaded: BookedEvent) =>
  loaded.event.status === "cancelled" && !loaded.ranOut && !isWaitingForTime(loaded)

/** What they have on a date: a place, a request, an invitation, or a host's no that asks for another time. */
const waysToBeIn = (now: Date): Where[][] => {
  const isIn: Where = { field: "status", operator: "in", value: partOfIt }
  const isCancelled: Where = { field: "status", value: "cancelled" }
  const hasNo: Where = {
    from: attendeeModel,
    field: "eventId",
    matches: [
      { field: "role", value: "host" },
      { field: "answer", value: "no" }
    ]
  }
  return [
    [isIn, { field: "startTime", operator: "gt", value: now }],
    [isIn, { field: "eventId", matches: [isCancelled] }],
    [
      { field: "status", value: "declined" },
      { field: "eventId", matches: [isCancelled, hasNo] }
    ]
  ]
}

/** Takes them out of a series that's booked as a whole, also of one that's over, which can still get more dates. */
async function leaveSeries(draft: Draft, loaded: LoadedBooking, { hostIds }: LoadedSeries): Promise<void> {
  const { engine } = draft
  const { booking, events } = loaded
  if (isPartOfIt(booking) || events.some(({ ranOut }) => ranOut)) {
    const directory = await readDirectory(engine, [
      ...hostIds,
      ...events.flatMap(({ hosts }) => hosts.map(({ userId }) => userId))
    ])
    changeBooking(draft, booking, emptyBooking)
    endMember(draft, { ...loaded, directory }, { status: "cancelled", reason: null })
  }
}

/** Ends what they have on the dates of a booking that are still ahead, or that a host cancelled. */
async function leaveDates(draft: Draft, loaded: LoadedBooking, { orgId }: Removal): Promise<void> {
  const { engine } = draft
  const { booking, events } = loaded
  const open = events.filter(
    (date) =>
      (isStillOpen(date) || date.ranOut) &&
      (date.event.startTime > engine.now || date.event.status === "cancelled") &&
      (orgId === null || date.event.orgId === orgId)
  )
  for (const loaded of open.filter(isCalledOff)) {
    setPlace(draft, loaded, loaded.place, { status: "cancelled", endedBy: draft.by.changedBy })
    logEvent(draft, loaded.event, "cancelled", { bookingId: booking.id })
  }
  const dates = open.filter((date) => !isCalledOff(date))
  if (dates.length === 0) {
    return
  }
  const directory = await readDirectory(
    engine,
    dates.flatMap(({ hosts }) => hosts.map(({ userId }) => userId))
  )
  changeBooking(draft, booking, emptyBooking)
  for (const { place } of dates) {
    // The rest of the row is emptied with their others, which finds them by it.
    changePlace(draft, place, { comment: null })
  }
  await endPlaces(draft, [{ ...loaded, directory, dates }], { status: "cancelled", reason: null })
}

/**
 * Cancels their bookings that are still ahead. Hosts hear about it, without a name. They also give up their place in
 * what a host had cancelled, whenever it was, or they would be back in it when the host brings it back.
 */
async function cancelPlaces(engine: Engine, who: Removal): Promise<boolean> {
  const { db, now } = engine
  const isIn: Where = { field: "status", operator: "in", value: partOfIt }
  const [places, bookings] = await Promise.all([
    db.findMany<Pick<AttendeeRow, "bookingId">>({
      model: attendeeModel,
      where: [...whereThey(who), ...inOrg(who), { field: "role", value: "attendee" }],
      matchAny: waysToBeIn(now),
      limit: cancelledAtOnce,
      select: ["bookingId"]
    }),
    db.findMany<Pick<BookingRow, "id">>({
      model: bookingModel,
      where: [
        ...whereThey(who),
        isIn,
        who.orgId === null
          ? { field: "seriesId", operator: "ne", value: null }
          : { field: "seriesId", matches: [{ field: "orgId", value: who.orgId }] }
      ],
      limit: cancelledAtOnce,
      select: ["id"]
    })
  ])
  const bookingIds = unique([
    ...bookings.map(({ id }) => id),
    ...places.map(({ bookingId }) => bookingId).filter(isPresent)
  ])
  await Promise.all(
    bookingIds.slice(0, cancelledAtOnce).map(async (bookingId) =>
      makeChange(
        engine,
        async (draft) => {
          const loaded = await loadBooking(engine, bookingId)
          const inSeries = loaded && wholeSeriesOf(loaded)
          if (inSeries) {
            await leaveSeries(draft, loaded, inSeries)
          } else if (loaded) {
            await leaveDates(draft, loaded, who)
          }
        },
        { changedBy: "removed", userId: null }
      )
    )
  )
  return places.length < cancelledAtOnce && bookings.length < cancelledAtOnce
}

/** Empties a part of what they booked and hosted. */
async function emptyRows(engine: Engine, who: Removal): Promise<boolean> {
  const { db, now } = engine
  const rows = await db.findMany<AttendeeRow>({
    model: attendeeModel,
    where: [...whereThey(who), ...inOrg(who), { field: "eventId", operator: "ne", value: null }],
    limit: emptiedAtOnce
  })
  if (rows.length === 0) {
    return true
  }
  const places = rows.map(({ id }) => id)
  const booked = rows.filter(({ bookingId }) => bookingId !== null)
  const bookings = unique(booked.map(({ bookingId }) => bookingId).filter(isPresent))
  const events = unique(booked.map(({ eventId }) => eventId).filter(isPresent))
  // Altogether, their numbers go as well, since those are kept with who they are.
  const numbers = who.orgId === null ? [] : await keepNumbers(engine, rows)
  await db.batch([
    { type: "updateMany", model: attendeeModel, where: [idIn(places)], update: { ...emptyPlace, updatedAt: now } },
    ...(bookings.length === 0
      ? []
      : ([
          {
            type: "updateMany",
            model: bookingModel,
            where: [idIn(bookings)],
            update: { ...emptyBooking, updatedAt: now }
          },
          { type: "updateMany", model: logModel, where: [idIn(bookings, "bookingId")], update: { details: null } },
          // What was typed when a booked time moved or was cancelled is from them, or about them.
          {
            type: "updateMany",
            model: eventModel,
            where: [idIn(events), { field: "eventTypeId", operator: "ne", value: null }],
            update: { reason: null }
          }
        ] satisfies WriteOperation[])),
    ...numbers
  ])
  return rows.length < emptiedAtOnce
}

/**
 * An address that someone with an account typed for a booking. Only that goes, since the booking isn't the address's.
 */
async function clearTypedAddress({ db, now }: Engine, { email, orgId }: Address): Promise<boolean> {
  const bookings = await db.findMany<BookingRow>({
    model: bookingModel,
    where: [
      { field: "email", value: email },
      ...(orgId === null
        ? []
        : [{ from: attendeeModel, field: "bookingId", matches: [{ field: "orgId", value: orgId }] }])
    ],
    limit: emptiedAtOnce
  })
  if (bookings.length > 0) {
    await db.updateMany({
      model: bookingModel,
      where: [idIn(bookings.map(({ id }) => id))],
      update: { email: null, updatedAt: now }
    })
  }
  return bookings.length < emptiedAtOnce
}

/** Takes them off event types and series, and deletes their hours when they're gone altogether. */
async function takeOff({ db }: Engine, { userId, orgId }: Account): Promise<void> {
  const theirs = (field: string): Where[] => [
    { field: "userId", value: userId },
    ...(orgId === null ? [] : [{ field, matches: [{ field: "orgId", value: orgId }] }])
  ]
  await db.batch([
    { type: "deleteMany", model: eventTypeHostModel, where: theirs("eventTypeId") },
    { type: "deleteMany", model: seriesHostModel, where: theirs("seriesId") },
    {
      type: "updateMany",
      model: eventTypeModel,
      where: [{ field: "createdBy", value: userId }, ...(orgId === null ? [] : [{ field: "orgId", value: orgId }])],
      update: { createdBy: null }
    },
    ...(orgId === null
      ? ([
          { type: "deleteMany", model: scheduleModel, where: [{ field: "userId", value: userId }] },
          // By now, only rows that keep a number are left.
          { type: "deleteMany", model: attendeeModel, where: [{ field: "userId", value: userId }] }
        ] satisfies WriteOperation[])
      : [])
  ])
}

async function removePart(engine: Engine, who: Removal): Promise<RemovalStep> {
  if (!(await cancelPlaces(engine, who)) || !(await emptyRows(engine, who))) {
    return { done: false }
  }
  if (who.userId === null) {
    if (!(await clearTypedAddress(engine, who))) {
      return { done: false }
    }
    engine.emit("person.removed", { id: who.email, orgId: who.orgId })
    return { done: true }
  }
  await takeOff(engine, who)
  // What's left is scheduling's own log, which nobody can read.
  engine.emit("removal.continue", { userId: who.userId, orgId: who.orgId }, { author: null })
  return { done: true }
}

export async function removeUser(
  config: Config,
  context: Context,
  { userId, orgId }: Parsed<"removeUser">
): Promise<RemovalStep> {
  return removePart(engineOf(config, context), { userId, email: null, orgId: orgId ?? null })
}

export async function removePerson(
  config: Config,
  context: Context,
  { id, orgId }: Parsed<"removePerson">
): Promise<RemovalStep> {
  return removePart(engineOf(config, context), { userId: null, email: id, orgId: orgId ?? null })
}

/** Clears someone's id from the log, and from what the log says they ended. */
export async function continueRemoval(
  { db, emit }: Engine,
  { userId, orgId }: { userId: string; orgId: string | null }
): Promise<void> {
  const findEntries = async (about: Where[]) =>
    db.findMany<LogRow>({
      model: logModel,
      where: [{ field: "userId", value: userId }, ...about],
      limit: emptiedAtOnce
    })
  // What an entry is about says which organization it's in.
  const inOrg = (field: "eventId" | "seriesId" | "eventTypeId"): Where[] => [
    { field, matches: [{ field: "orgId", value: orgId }] }
  ]
  const found = await Promise.all(
    orgId === null
      ? [findEntries([])]
      : [findEntries(inOrg("eventId")), findEntries(inOrg("seriesId")), findEntries(inOrg("eventTypeId"))]
  )
  const entries = found.flat().slice(0, emptiedAtOnce)
  if (entries.length === 0) {
    emit("user.removed", { userId, orgId })
    return
  }
  const events = unique(entries.map(({ eventId }) => eventId).filter(isPresent))
  const series = unique(entries.map(({ seriesId }) => seriesId).filter(isPresent))
  const isTheirs: Where = { field: "endedById", value: userId }
  const isMadeByThem: Where = { field: "createdBy", value: userId }
  await db.batch([
    ...(events.length === 0
      ? []
      : ([
          { type: "updateMany", model: eventModel, where: [idIn(events), isTheirs], update: { endedById: null } },
          {
            type: "updateMany",
            model: eventModel,
            where: [idIn(events), isMadeByThem],
            update: { createdBy: null }
          },
          {
            type: "updateMany",
            model: attendeeModel,
            where: [idIn(events, "eventId"), isTheirs],
            update: { endedById: null }
          }
        ] satisfies WriteOperation[])),
    ...(series.length === 0
      ? []
      : ([
          { type: "updateMany", model: seriesModel, where: [idIn(series), isMadeByThem], update: { createdBy: null } },
          {
            type: "updateMany",
            model: eventModel,
            where: [idIn(series, "seriesId"), isMadeByThem],
            update: { createdBy: null }
          },
          // Bookings of a series as a whole, whose places are found by them, so those go first.
          {
            type: "updateMany",
            model: attendeeModel,
            where: [isTheirs, { field: "bookingId", matches: [idIn(series, "seriesId"), isTheirs] }],
            update: { endedById: null }
          },
          {
            type: "updateMany",
            model: bookingModel,
            where: [idIn(series, "seriesId"), isTheirs],
            update: { endedById: null }
          }
        ] satisfies WriteOperation[])),
    {
      type: "updateMany",
      model: logModel,
      where: [idIn(entries.map(({ id }) => id))],
      update: { userId: null, details: null }
    }
  ])
  emit("removal.continue", { userId, orgId }, { author: null })
}
