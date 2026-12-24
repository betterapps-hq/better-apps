// What the host pages read and change. `@better-apps/scheduling` replaces these with its own actions and hooks.
import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { addDays, dateOf, daysBetween, mondayOf, weekdays } from "../lib/dates"
import { outcomeOf, RefusedError } from "../lib/outcome"
import { isManager } from "../server/features"
import { hostMiddleware, type Host } from "../server/hostMiddleware"
import { listPeople } from "../server/people.server"
import { findItem, hostedInMonth, inOrder, isOn, peopleOn, upcomingDates, waitingOn } from "./bookings"
import { classDates, maxClassDates } from "./classDates"
import { localNow } from "./clock.server"
import { guestLink } from "./email.server"
import { busyTimes, defaultWeekly, findOpenTimes, inTurn } from "./openTimes"
import { canEditRecord, pageUrl } from "./records.server"
import {
  answerRequest,
  askToMove,
  bookAppointment,
  cancelClassDate,
  cancelDates,
  fillSeats,
  giveSeat,
  markAttendance,
  moveClassDate,
  requireBooking,
  requireClass,
  requireEventType
} from "./scheduling.server"
import { loadStudio, removeRecord, saveRecords } from "./store.server"
import type { BookedDate, BookedStatus, ClassSeries, EventType, Schedule, StandInRecord, Studio } from "./types"

const hostFn = createServerFn({ method: "GET" }).middleware([hostMiddleware])
const hostChange = createServerFn({ method: "POST" }).middleware([hostMiddleware])

const id = z.string().min(1).max(200)
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const text = (max: number) => z.string().trim().min(1).max(max)
const person = z.object({ name: text(100), email: z.email().max(200) })

function requireEdit(host: Host, record: StandInRecord): void {
  if (!canEditRecord(host, host.orgId, record)) {
    throw new RefusedError("Ask an owner or admin to change this.")
  }
}

function requireManager(host: Host): void {
  if (!isManager(host)) {
    throw new RefusedError("Ask an owner or admin to change this.")
  }
}

/** One entry in the calendar's week. */
export interface CalendarEntry {
  id: string
  title: string
  about: string
  start: string
  end: string
  look: "appointment" | "class" | "past" | "request"
  hostIds: string[]
  /** What it opens: a booking, or a class on its date. */
  opens: { bookingId: string } | { classId: string; date: string }
}

const upcomingLook = ({ status }: BookedDate) => (status === "pending" ? "request" : "appointment")

export const getCalendar = hostFn
  .validator(z.object({ week: localDate.optional() }))
  .handler(async ({ data, context: { host } }) => {
    const studio = await loadStudio(host.orgId)
    const now = localNow()
    const monday = mondayOf(data.week ?? now)
    const end = addDays(monday, 7)
    const inWeek = ({ start }: { start: string }) => monday <= start && start < end
    const appointments = studio.bookings.flatMap((booking) => {
      const item = findItem(studio, booking.itemId)
      if (item?.kind !== "eventType") {
        return []
      }
      return booking.dates
        .filter((date) => isOn(date) && inWeek(date))
        .map((date): CalendarEntry => ({
          id: date.id,
          title: booking.name,
          about: item.title,
          start: date.start,
          end: date.end,
          look: date.end <= now ? "past" : upcomingLook(date),
          hostIds: booking.hostIds,
          opens: { bookingId: booking.id }
        }))
    })
    const classes = studio.classes.flatMap((series) =>
      series.dates
        .filter((date) => !date.isCancelled && inWeek(date))
        .map((date): CalendarEntry => {
          const taken = peopleOn(studio, series.id, date.id).length
          const waiting = waitingOn(studio, series.id, date.id).length
          const full = waiting ? `Full, ${waiting} waiting` : "Full"
          return {
            id: date.id,
            title: series.title,
            about: taken >= series.capacity ? full : `${taken} of ${series.capacity} seats`,
            start: date.start,
            end: date.end,
            look: date.end <= now ? "past" : "class",
            hostIds: [series.hostId],
            opens: { classId: series.id, date: dateOf(date.start) }
          }
        })
    )
    return {
      monday,
      now,
      entries: [...appointments, ...classes].toSorted((one, other) => one.start.localeCompare(other.start))
    }
  })

/** One booked date, as the list shows it. */
export interface BookingRow {
  bookingId: string
  dateId: string
  name: string
  email: string
  itemId: string
  title: string
  start: string
  end: string
  hostIds: string[]
  status: BookedStatus
  attended: boolean | null
  isAskedToMove: boolean
  /** Whether the person looking can change it. */
  canEdit: boolean
}

export const listBookings = hostFn.handler(async ({ context: { host } }) => {
  const studio = await loadStudio(host.orgId)
  const rows = studio.bookings.flatMap((booking) => {
    const item = findItem(studio, booking.itemId)
    if (item?.kind !== "eventType") {
      return []
    }
    return booking.dates.map((date): BookingRow => ({
      bookingId: booking.id,
      dateId: date.id,
      name: booking.name,
      email: booking.email,
      itemId: item.id,
      title: item.title,
      start: date.start,
      end: date.end,
      hostIds: booking.hostIds,
      status: date.status,
      attended: date.attended,
      isAskedToMove: date.moveRequest !== null,
      canEdit: canEditRecord(host, host.orgId, booking)
    }))
  })
  return {
    now: localNow(),
    rows: rows.toSorted((one, other) => one.start.localeCompare(other.start)),
    eventTypes: studio.eventTypes.map(({ id: eventTypeId, title }) => ({ id: eventTypeId, title }))
  }
})

export const getBooking = hostFn.validator(z.object({ id })).handler(async ({ data, context: { host } }) => {
  const studio = await loadStudio(host.orgId)
  const booking = studio.bookings.find((entry) => entry.id === data.id)
  const item = booking && findItem(studio, booking.itemId)
  if (!booking || !item) {
    throw notFound()
  }
  const { userIds: _userIds, ...shown } = booking
  return {
    ...shown,
    dates: inOrder(booking.dates),
    now: localNow(),
    title: item.title,
    location: item.location,
    durationMinutes: item.kind === "eventType" ? item.durationMinutes : null,
    eventTypeId: item.kind === "eventType" ? item.id : null,
    canEdit: canEditRecord(host, host.orgId, booking)
  }
})
export type BookingDetails = Awaited<ReturnType<typeof getBooking>>

/** Times to move one booked date to, or to book for someone. */
export const getOpenTimes = hostFn
  .validator(
    z.object({
      eventTypeId: id,
      from: localDate,
      to: localDate,
      occurrences: z.number().int().min(1).max(52).default(1),
      /** The booked date that's moving. */
      moving: z.object({ bookingId: id, dateId: id }).optional()
    })
  )
  .handler(async ({ data, context: { host } }) => {
    if (daysBetween(data.from, data.to) > 62) {
      throw new Error("Ask for two months at most.")
    }
    const studio = await loadStudio(host.orgId)
    const booking = data.moving && requireBooking(studio, data.moving.bookingId)
    return findOpenTimes(studio, requireEventType(studio, data.eventTypeId), {
      from: data.from,
      to: data.to,
      now: localNow(),
      occurrences: data.occurrences,
      ...(booking && data.moving ? { hostIds: booking.hostIds, movingId: data.moving.dateId } : {})
    })
  })

export const createBooking = hostChange
  .validator(
    z.object({ eventTypeId: id, start: localTime, occurrences: z.number().int().min(1).max(52), guest: person })
  )
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      const { id: bookingId } = await bookAppointment(host.orgId, {
        ...data,
        guest: { ...data.guest, answer: null, userIds: [] }
      })
      return { bookingId }
    })
  )

/** Checks that someone can change a booking before they do. */
async function editBooking(host: Host, bookingId: string): Promise<void> {
  requireEdit(host, requireBooking(await loadStudio(host.orgId), bookingId))
}

export const answerBooking = hostChange
  .validator(z.object({ bookingId: id, accept: z.boolean() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editBooking(host, data.bookingId)
      await answerRequest(host.orgId, data.bookingId, data.accept)
      return null
    })
  )

export const cancelBooking = hostChange
  .validator(z.object({ bookingId: id, dateIds: z.array(id).min(1), reason: z.string().max(500).optional() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editBooking(host, data.bookingId)
      await cancelDates(host.orgId, { ...data, by: "host" })
      return null
    })
  )

export const requestMove = hostChange
  .validator(z.object({ bookingId: id, dateId: id, start: localTime, comment: z.string().max(500).optional() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editBooking(host, data.bookingId)
      await askToMove(host.orgId, data)
      return null
    })
  )

/** The link a guest opens their booking with, for a host to pass on. */
export const getGuestLink = hostChange.validator(z.object({ bookingId: id })).handler(({ data, context: { host } }) =>
  outcomeOf(async () => {
    await editBooking(host, data.bookingId)
    const url = await guestLink(data.bookingId)
    if (!url) {
      throw new RefusedError("Get a domain ready first, so the link has an address.")
    }
    return url
  })
)

export const setAttendance = hostChange
  .validator(z.object({ bookingId: id, dateId: id, attended: z.boolean().nullable() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editBooking(host, data.bookingId)
      await markAttendance(host.orgId, data)
      return null
    })
  )

/** Places the organization uses, so forms can offer them. */
const placesOf = ({ eventTypes, classes }: Studio) => [
  ...new Set(["Video call", "Phone call", ...[...eventTypes, ...classes].map(({ location }) => location)])
]

export const listEventTypes = hostFn.handler(async ({ context: { host } }) => {
  const studio = await loadStudio(host.orgId)
  const withAccess = <Item extends EventType | ClassSeries>(item: Item) => ({
    ...item,
    canEdit: canEditRecord(host, host.orgId, item)
  })
  return {
    eventTypes: studio.eventTypes.map(withAccess),
    classes: studio.classes.map(withAccess),
    address: await pageUrl(host.orgId, "")
  }
})

export const getEventType = hostFn
  .validator(z.object({ id: id.optional() }))
  .handler(async ({ data, context: { host } }) => {
    const studio = await loadStudio(host.orgId)
    const now = localNow()
    const eventType = data.id === undefined ? null : studio.eventTypes.find((entry) => entry.id === data.id)
    if (eventType === undefined) {
      throw notFound()
    }
    const people = await listPeople(host.orgId)
    return {
      eventType,
      canEdit: isManager(host),
      places: placesOf(studio),
      address: await pageUrl(host.orgId, eventType ? `/${eventType.slug}` : ""),
      hosted: Object.fromEntries(
        people.map((entry) => [entry.id, eventType ? hostedInMonth(studio, eventType.id, entry.id, now) : 0])
      ),
      /** Whose turn it is. */
      nextHostId: eventType ? (inTurn(eventType, busyTimes(studio), now.slice(0, 7))[0] ?? null) : null
    }
  })

/** A short name for addresses that no other page of the organization has. */
function slugFor(studio: Studio, title: string, ownId: string): string {
  const reserved = ["bookings", "api", "s", "assets"]
  const base =
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "book"
  const taken = new Set(
    [...studio.eventTypes, ...studio.classes].filter((item) => item.id !== ownId).map(({ slug }) => slug)
  )
  let slug = base
  for (let next = 2; taken.has(slug) || reserved.includes(slug); next += 1) {
    slug = `${base}-${next}`
  }
  return slug
}

const eventTypeInput = z.object({
  id: id.optional(),
  title: text(80),
  description: z.string().trim().max(300),
  durationMinutes: z.number().int().min(5).max(480),
  location: text(120),
  hosting: z.enum(["one", "turns", "together"]),
  hostIds: z.array(id).min(1),
  minimumNotice: z.number().int().min(0),
  daysAhead: z.number().int().min(1).max(365),
  breakAfter: z.number().int().min(0).max(240),
  maxPerDay: z.number().int().min(1).nullable(),
  requiresConfirmation: z.boolean(),
  maxOccurrences: z.number().int().min(1).max(52),
  canAddFiles: z.boolean()
})
export type EventTypeInput = z.infer<typeof eventTypeInput>

export const saveEventType = hostChange.validator(eventTypeInput).handler(({ data, context: { host } }) =>
  outcomeOf(async () => {
    requireManager(host)
    const studio = await loadStudio(host.orgId)
    const people = new Set((await listPeople(host.orgId)).map((entry) => entry.id))
    const hostIds = data.hostIds.filter((hostId) => people.has(hostId))
    if (!hostIds.length) {
      throw new RefusedError("Pick at least one host.")
    }
    const current = data.id === undefined ? undefined : requireEventType(studio, data.id)
    const eventTypeId = current?.id ?? crypto.randomUUID()
    await saveRecords(host.orgId, [
      {
        startsEvery: null,
        isPublic: true,
        ...current,
        ...data,
        kind: "eventType",
        id: eventTypeId,
        hostIds: data.hosting === "one" ? hostIds.slice(0, 1) : hostIds,
        // An address people already share stays the same when the name changes.
        slug: current?.slug ?? slugFor(studio, data.title, eventTypeId)
      }
    ])
    return { id: eventTypeId }
  })
)

/** Puts an event type or a class on the booking page, or takes it off. */
export const setPublic = hostChange
  .validator(z.object({ id, isPublic: z.boolean() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      const item = findItem(await loadStudio(host.orgId), data.id)
      if (!item) {
        throw new RefusedError("This isn’t there anymore.")
      }
      requireEdit(host, item)
      await saveRecords(host.orgId, [{ ...item, isPublic: data.isPublic }])
      return null
    })
  )

/** Deletes an event type or a class that nobody has booked for later. */
export const deleteItem = hostChange.validator(z.object({ id })).handler(({ data, context: { host } }) =>
  outcomeOf(async () => {
    requireManager(host)
    const studio = await loadStudio(host.orgId)
    const item = findItem(studio, data.id)
    if (!item) {
      throw new RefusedError("This isn’t there anymore.")
    }
    const now = localNow()
    const upcoming = studio.bookings
      .filter(({ itemId }) => itemId === item.id)
      .flatMap(({ dates }) => dates)
      .filter((date) => isOn(date) && date.end > now)
    if (upcoming.length) {
      throw new RefusedError("People have booked this. Cancel their bookings first, or turn it off.")
    }
    await removeRecord(host.orgId, item.id)
    return null
  })
)

/** Someone with a seat in a class, or waiting for one. */
const toSeat = ({ booking, date }: ReturnType<typeof peopleOn>[number]) => ({
  bookingId: booking.id,
  name: booking.name,
  email: booking.email,
  answer: booking.answer,
  attended: date.attended,
  waitingSince: date.waitingSince
})
export type ClassSeat = ReturnType<typeof toSeat>

export const getClass = hostFn.validator(z.object({ id })).handler(async ({ data, context: { host } }) => {
  const studio = await loadStudio(host.orgId)
  const series = studio.classes.find((entry) => entry.id === data.id)
  if (!series) {
    throw notFound()
  }
  return {
    ...series,
    now: localNow(),
    places: placesOf(studio),
    canEdit: canEditRecord(host, host.orgId, series),
    address: await pageUrl(host.orgId, `/${series.slug}`),
    dates: series.dates.map((date) => ({
      ...date,
      people: peopleOn(studio, series.id, date.id).map(toSeat),
      waiting: waitingOn(studio, series.id, date.id).map(toSeat)
    }))
  }
})
export type ClassDetails = Awaited<ReturnType<typeof getClass>>

export const getPlaces = hostFn.handler(async ({ context: { host } }) => ({
  places: placesOf(await loadStudio(host.orgId)),
  today: dateOf(localNow()),
  now: localNow()
}))

const classDetails = {
  title: text(80),
  hostId: id,
  location: text(120),
  capacity: z.number().int().min(1).max(500),
  question: z.string().trim().max(200),
  hasWaitlist: z.boolean()
}

export const createClass = hostChange
  .validator(
    z.object({
      ...classDetails,
      bookedAsWhole: z.boolean(),
      days: z.array(z.enum(weekdays)).min(1),
      startsAt: timeOfDay,
      endsAt: timeOfDay,
      from: localDate,
      until: localDate,
      skip: z.object({ from: localDate, to: localDate }).nullable()
    })
  )
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      const { days, startsAt, endsAt, from, until, skip, question, ...details } = data
      if (!isManager(host) && data.hostId !== host.userId) {
        throw new RefusedError("You can only make classes that you host.")
      }
      if (endsAt <= startsAt) {
        throw new RefusedError("Pick an end time after the start.")
      }
      const now = localNow()
      const dates = classDates({ days, from, until, skip }).filter((date) => `${date}T${startsAt}` > now)
      if (!dates.length || dates.length > maxClassDates) {
        throw new RefusedError(
          dates.length ? `Make a class of ${maxClassDates} dates at most.` : "Pick days that have a date."
        )
      }
      const studio = await loadStudio(host.orgId)
      const classId = crypto.randomUUID()
      await saveRecords(host.orgId, [
        {
          kind: "class",
          id: classId,
          slug: slugFor(studio, data.title, classId),
          ...details,
          question: question || null,
          isPublic: true,
          dates: dates.map((date) => ({
            id: `${classId}:${date}`,
            start: `${date}T${startsAt}`,
            end: `${date}T${endsAt}`,
            isCancelled: false,
            reason: null
          }))
        }
      ])
      return { id: classId }
    })
  )

export const updateClass = hostChange
  .validator(z.object({ id, ...classDetails }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      const studio = await loadStudio(host.orgId)
      const series = requireClass(studio, data.id)
      requireEdit(host, series)
      // Whoever hosts the class hosts everyone's booking in it too.
      const rehosted =
        data.hostId === series.hostId
          ? []
          : studio.bookings
              .filter(({ itemId }) => itemId === series.id)
              .map((booking) => ({ ...booking, hostIds: [data.hostId] }))
      await saveRecords(host.orgId, [{ ...series, ...data, question: data.question || null }, ...rehosted])
      // A bigger class has room for people who are waiting.
      const waited = upcomingDates(series, localNow()).filter((date) => waitingOn(studio, series.id, date.id).length)
      const dateIds = waited.map((date) => date.id)
      await fillSeats(host.orgId, series.id, dateIds)
      return null
    })
  )

/** Checks that someone can change a class before they do. */
async function editClass(host: Host, classId: string): Promise<void> {
  requireEdit(host, requireClass(await loadStudio(host.orgId), classId))
}

const classDate = { classId: id, dateId: id }

export const cancelDate = hostChange.validator(z.object(classDate)).handler(({ data, context: { host } }) =>
  outcomeOf(async () => {
    await editClass(host, data.classId)
    return cancelClassDate(host.orgId, data.classId, data.dateId)
  })
)

export const moveDate = hostChange
  .validator(z.object({ ...classDate, start: localTime }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editClass(host, data.classId)
      return moveClassDate(host.orgId, data.classId, data.dateId, data.start)
    })
  )

export const giveSeatTo = hostChange
  .validator(z.object({ ...classDate, bookingId: id }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editClass(host, data.classId)
      await giveSeat(host.orgId, data)
      return null
    })
  )

/** Adds someone to one date of a class, such as a person who walks in. */
export const addPerson = hostChange
  .validator(z.object({ ...classDate, person, isHere: z.boolean() }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      await editClass(host, data.classId)
      const studio = await loadStudio(host.orgId)
      const series = requireClass(studio, data.classId)
      const date = series.dates.find((entry) => entry.id === data.dateId)
      if (!date) {
        throw new RefusedError("This date isn’t there anymore.")
      }
      const isThere = peopleOn(studio, series.id, date.id).some(
        ({ booking }) => booking.email.toLowerCase() === data.person.email.toLowerCase()
      )
      if (isThere) {
        throw new RefusedError(`${data.person.name} is on the list already.`)
      }
      await saveRecords(host.orgId, [
        {
          kind: "booking",
          id: crypto.randomUUID(),
          itemId: series.id,
          ...data.person,
          userIds: [],
          hostIds: [series.hostId],
          answer: null,
          dates: [
            {
              id: date.id,
              start: date.start,
              end: date.end,
              status: "confirmed",
              attended: data.isHere ? true : null,
              reason: null,
              waitingSince: null,
              moveRequest: null
            }
          ]
        }
      ])
      return null
    })
  )

const range = z.tuple([timeOfDay, timeOfDay]).readonly()
const scheduleOf = ({ schedules }: Studio, userId: string) => schedules.find((entry) => entry.userId === userId)

export const getAvailability = hostFn
  .validator(z.object({ userId: id.optional() }))
  .handler(async ({ data, context: { host } }) => {
    const userId = data.userId ?? host.userId
    const people = await listPeople(host.orgId)
    if (!people.some((entry) => entry.id === userId)) {
      throw notFound()
    }
    const schedule = scheduleOf(await loadStudio(host.orgId), userId)
    const today = dateOf(localNow())
    return {
      userId,
      today,
      canEdit: isManager(host) || userId === host.userId,
      weekly: schedule?.weekly ?? defaultWeekly,
      changes: (schedule?.changes ?? []).filter(({ to }) => to >= today)
    }
  })

const weekly = z.partialRecord(z.enum(weekdays), z.array(range).max(4))
const change = z.object({
  from: localDate,
  to: localDate,
  hours: z.array(range).max(4),
  note: z.string().trim().max(100)
})

export const saveAvailability = hostChange
  .validator(z.object({ userId: id, weekly, changes: z.array(change).max(100) }))
  .handler(({ data, context: { host } }) =>
    outcomeOf(async () => {
      if (!isManager(host) && data.userId !== host.userId) {
        throw new RefusedError("You can only change your own hours.")
      }
      const isBackwards = [...Object.values(data.weekly), ...data.changes.map(({ hours }) => hours)]
        .flat()
        .some(([from, to]) => to <= from)
      if (isBackwards) {
        throw new RefusedError("Some hours end before they start.")
      }
      const current = scheduleOf(await loadStudio(host.orgId), data.userId)
      const saved: Schedule = {
        kind: "schedule",
        id: current?.id ?? crypto.randomUUID(),
        userId: data.userId,
        weekly: data.weekly,
        changes: data.changes.toSorted((one, other) => one.from.localeCompare(other.from))
      }
      await saveRecords(host.orgId, [saved])
      return null
    })
  )

/** What links can go to, and how many bookings came from each. */
export const getLinkTargets = hostFn.handler(async ({ context: { host } }) => {
  const studio = await loadStudio(host.orgId)
  return {
    targets: [...studio.eventTypes, ...studio.classes].map(({ id: targetId, kind, title }) => ({
      id: targetId,
      kind,
      title
    })),
    bookings: Object.fromEntries(studio.linkBookings.map(({ code, bookings }) => [code, bookings])),
    address: await pageUrl(host.orgId, "")
  }
})
