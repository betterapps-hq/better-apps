// What booking pages read and change, for guests who may not be signed in. `@better-apps/scheduling` replaces these
// with its own actions and hooks.
import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import type { Actor } from "better-apps"
import { z } from "zod"
import { addDays, dateOf, daysBetween, weekdayName } from "../lib/dates"
import { outcomeOf, RefusedError } from "../lib/outcome"
import { count, firstName } from "../lib/words"
import { api, app, identity } from "../server/app.server"
import { findOrganization } from "../server/organizations.server"
import { listPeople } from "../server/people.server"
import { findBySlug, findItem, inOrder, seatsLeftInClass, seatsLeftOn, upcomingDates, type Item } from "./bookings"
import { localNow } from "./clock.server"
import { subjectTypes } from "./feature"
import { findOpenTimes } from "./openTimes"
import { canEditRecord } from "./records.server"
import { bookAppointment, cancelDates, keepTime, moveAppointment, signUp } from "./scheduling.server"
import { findRecord, loadStudio, saveRecords } from "./store.server"
import type { Booking, ClassSeries, Studio } from "./types"

const guestFn = createServerFn({ method: "GET" })
const guestChange = createServerFn({ method: "POST" })

const org = z.string().min(1).max(253)
const id = z.string().min(1).max(200)
const slug = z.string().min(1).max(80)
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
const guest = z.object({ name: z.string().trim().min(1).max(100), email: z.email().max(200) })
const via = z.string().max(64).optional()

async function openOrganization(hostOrSlug: string) {
  const organization = await findOrganization(hostOrSlug)
  if (!organization) {
    throw notFound()
  }
  return { organization, studio: await loadStudio(organization.id) }
}

/** The organization a booking page belongs to. */
export const getOrganization = guestFn
  .validator(z.object({ org }))
  .handler(async ({ data }) => (await openOrganization(data.org)).organization)

/** What's left in a class, in the words of its line on the booking page, such as "3 seats left tonight". */
function seatsText(studio: Studio, series: ClassSeries, now: string): string {
  if (series.bookedAsWhole) {
    const left = seatsLeftInClass(studio, series, now)
    return left ? `${count(left, "seat")} left` : "Full"
  }
  const next = upcomingDates(series, now).find((date) => seatsLeftOn(studio, series, date.id) > 0)
  if (!next) {
    return "Full"
  }
  const seats = `${count(seatsLeftOn(studio, series, next.id), "seat")} left`
  const away = daysBetween(now, next.start)
  if (away === 0) {
    return `${seats} ${next.start.slice(11) >= "17:00" ? "tonight" : "today"}`
  }
  return away < 7 ? `${seats} ${weekdayName(next.start)}` : seats
}

export const getStudio = guestFn.validator(z.object({ org })).handler(async ({ data }) => {
  const { organization, studio } = await openOrganization(data.org)
  const now = localNow()
  const people = await listPeople(organization.id)
  const eventTypes = studio.eventTypes.filter(({ isPublic }) => isPublic)
  const classes = studio.classes.filter((series) => series.isPublic && upcomingDates(series, now).length > 0)
  const hosting = new Set([...eventTypes.flatMap(({ hostIds }) => hostIds), ...classes.map(({ hostId }) => hostId)])
  return {
    name: organization.name,
    hosts: people.filter((person) => hosting.has(person.id)).map(({ name }) => firstName(name)),
    eventTypes: eventTypes.map(({ slug: path, title, description, durationMinutes, location }) => ({
      slug: path,
      title,
      description,
      durationMinutes,
      location
    })),
    classes: classes.map((series) => ({
      slug: series.slug,
      title: series.title,
      bookedAsWhole: series.bookedAsWhole,
      hasWaitlist: series.hasWaitlist,
      dates: upcomingDates(series, now).map(({ start, end }) => ({ start, end })),
      seats: seatsText(studio, series, now)
    }))
  }
})

/** An event type or a class that guests can book. */
function requirePublic(studio: Studio, path: string): Item {
  const item = findBySlug(studio, path)
  if (!item?.isPublic) {
    throw notFound()
  }
  return item
}

export const getBookable = guestFn.validator(z.object({ org, slug })).handler(async ({ data }) => {
  const { organization, studio } = await openOrganization(data.org)
  const item = requirePublic(studio, data.slug)
  const people = await listPeople(organization.id)
  const hostIds = item.kind === "class" ? [item.hostId] : item.hostIds
  const hosts = people.filter((person) => hostIds.includes(person.id)).map(({ name }) => name)
  const now = localNow()
  if (item.kind === "eventType") {
    const { title, description, durationMinutes, location, hosting, maxOccurrences, canAddFiles, daysAhead } = item
    return {
      kind: item.kind,
      now,
      hosts,
      title,
      description,
      durationMinutes,
      location,
      hosting,
      maxOccurrences,
      canAddFiles,
      requiresConfirmation: item.requiresConfirmation,
      lastDate: addDays(dateOf(now), daysAhead)
    }
  }
  const { title, location, bookedAsWhole, question, hasWaitlist } = item
  return {
    kind: item.kind,
    now,
    hosts,
    title,
    location,
    bookedAsWhole,
    question,
    hasWaitlist,
    seatsLeft: bookedAsWhole ? seatsLeftInClass(studio, item, now) : null,
    dates: upcomingDates(item, now).map((date) => ({
      id: date.id,
      start: date.start,
      end: date.end,
      seatsLeft: seatsLeftOn(studio, item, date.id)
    }))
  }
})
export type Bookable = Awaited<ReturnType<typeof getBookable>>
export type BookableEventType = Extract<Bookable, { kind: "eventType" }>
export type BookableClass = Extract<Bookable, { kind: "class" }>

const span = { from: localDate, to: localDate }

function requireSpan({ from, to }: { from: string; to: string }): void {
  if (daysBetween(from, to) > 62) {
    throw new Error("Ask for two months at most.")
  }
}

/** The times a guest can book. */
export const getTimes = guestFn
  .validator(z.object({ org, slug, ...span, occurrences: z.number().int().min(1).max(52).default(1) }))
  .handler(async ({ data }) => {
    requireSpan(data)
    const { studio } = await openOrganization(data.org)
    const item = requirePublic(studio, data.slug)
    if (item.kind !== "eventType") {
      throw notFound()
    }
    const occurrences = Math.min(data.occurrences, item.maxOccurrences)
    const days = findOpenTimes(studio, item, { from: data.from, to: data.to, now: localNow(), occurrences })
    // Whose turn it is stays inside the organization.
    return days.map(({ date, times }) => ({ date, times: times.map(({ start }) => start) }))
  })

const userIdsOf = (actor: Actor | null) => (actor ? [actor.userId] : [])

/** Puts files on a booking that's made already. Says whether it worked, since the booking counts without them. */
async function attachFiles(bookingId: string, fileIds: string[]): Promise<boolean> {
  try {
    await api.attachments.attach({ subjectType: subjectTypes.booking, subjectId: bookingId, fileIds })
    return true
  } catch (error) {
    console.error(error)
    return false
  }
}

export const bookTime = guestChange
  .validator(
    z.object({
      org,
      slug,
      start: localTime,
      occurrences: z.number().int().min(1).max(52),
      guest,
      fileIds: z.array(id).max(10),
      via
    })
  )
  .handler(({ data }) =>
    outcomeOf(async () => {
      const { organization, studio } = await openOrganization(data.org)
      const item = requirePublic(studio, data.slug)
      const actor = await identity.getActor(getRequest())
      const booking = await bookAppointment(organization.id, {
        eventTypeId: item.id,
        start: data.start,
        occurrences: data.occurrences,
        guest: { ...data.guest, answer: null, userIds: userIdsOf(actor) },
        via: data.via
      })
      const hasFiles = data.fileIds.length > 0 && item.kind === "eventType" && item.canAddFiles
      const lostFiles = hasFiles && !(await attachFiles(booking.id, data.fileIds))
      return { bookingId: booking.id, lostFiles }
    })
  )

export const joinClass = guestChange
  .validator(
    z.object({ org, slug, dateIds: z.array(id).max(200), guest, answer: z.string().trim().max(500).nullable(), via })
  )
  .handler(({ data }) =>
    outcomeOf(async () => {
      const { organization, studio } = await openOrganization(data.org)
      const item = requirePublic(studio, data.slug)
      const actor = await identity.getActor(getRequest())
      const booking = await signUp(organization.id, {
        classId: item.id,
        dateIds: data.dateIds,
        guest: { ...data.guest, answer: data.answer || null, userIds: userIdsOf(actor) },
        via: data.via
      })
      return { bookingId: booking.id }
    })
  )

/** The bookings made in this browser, the ones that come next first. */
export const listMyBookings = guestFn.validator(z.object({ org })).handler(async ({ data }) => {
  const { studio } = await openOrganization(data.org)
  const actor = await identity.getActor(getRequest())
  const now = localNow()
  const bookings = studio.bookings.filter(({ userIds }) => actor !== null && userIds.includes(actor.userId))
  return bookings
    .map((booking) => {
      const next = booking.dates.find(({ status, end }) => end > now && status !== "cancelled" && status !== "declined")
      return {
        id: booking.id,
        title: findItem(studio, booking.itemId)?.title ?? "Booking",
        next: next ? { start: next.start, end: next.end, status: next.status } : null,
        later: booking.dates.filter((date) => date.end > now && date !== next && date.status !== "cancelled").length
      }
    })
    .toSorted((one, other) => (one.next?.start ?? "9").localeCompare(other.next?.start ?? "9"))
})

/** Finds a booking for whoever booked it, or opened a link to it. Nobody else learns that it exists. */
async function openBooking(bookingId: string) {
  const request = getRequest()
  const actor = await identity.getActor(request)
  const found = await findRecord(bookingId)
  const ref = { subjectType: subjectTypes.booking, subjectId: bookingId }
  if (found?.data.kind !== "booking" || !(await app.subjects.canView(actor, ref, { request }))) {
    return null
  }
  return { orgId: found.orgId, booking: found.data, actor }
}

async function requireOpenBooking(bookingId: string) {
  const opened = await openBooking(bookingId)
  if (!opened) {
    throw new RefusedError("Open the link in your booking email to change this.")
  }
  // Everyone in the organization can see a booking, but only its guest, its hosts and managers can change it.
  const { orgId, booking, actor } = opened
  const isMember = actor !== null && !actor.anonymous && actor.orgId === orgId
  if (isMember && !booking.userIds.includes(actor.userId) && !canEditRecord(actor, orgId, booking)) {
    throw new RefusedError("Ask an owner or admin to change this.")
  }
  return { ...opened, isMember }
}

export const getMyBooking = guestFn.validator(z.object({ org, id })).handler(async ({ data }) => {
  const [{ organization, studio }, opened] = await Promise.all([openOrganization(data.org), openBooking(data.id)])
  const item = opened && findItem(studio, opened.booking.itemId)
  if (!opened || !item || opened.orgId !== organization.id) {
    throw notFound()
  }
  const { booking, actor } = opened
  const people = await listPeople(organization.id)
  return {
    id: booking.id,
    now: localNow(),
    name: booking.name,
    /** Whether this browser is the guest's, so it can add files. */
    isMine: actor !== null && booking.userIds.includes(actor.userId),
    title: item.title,
    slug: item.slug,
    location: item.location,
    hosts: people
      .filter((person) => booking.hostIds.includes(person.id))
      .map((person) => ({ id: person.id, name: firstName(person.name) })),
    classId: item.kind === "class" ? item.id : null,
    canMove: item.kind === "eventType" && item.isPublic,
    lastDate: item.kind === "eventType" ? addDays(dateOf(localNow()), item.daysAhead) : null,
    dates: inOrder(booking.dates)
  }
})
export type MyBooking = Awaited<ReturnType<typeof getMyBooking>>

/** Makes a booking someone opened with a link theirs in this browser, once they have a session to keep it with. */
export const keepBooking = guestChange.validator(z.object({ bookingId: id })).handler(({ data }) =>
  outcomeOf(async () => {
    const { orgId, booking, actor, isMember } = await requireOpenBooking(data.bookingId)
    // A host who follows a guest's link stays a host.
    if (actor && !isMember && !booking.userIds.includes(actor.userId)) {
      await saveRecords(orgId, [{ ...booking, userIds: [...booking.userIds, actor.userId] } satisfies Booking])
    }
    return null
  })
)

/** The times a guest can move one of their appointments to. */
export const getMoveTimes = guestFn
  .validator(z.object({ bookingId: id, dateId: id, ...span }))
  .handler(async ({ data }) => {
    requireSpan(data)
    const opened = await openBooking(data.bookingId)
    const studio = opened && (await loadStudio(opened.orgId))
    const item = studio && findItem(studio, opened.booking.itemId)
    if (item?.kind !== "eventType") {
      throw notFound()
    }
    const days = findOpenTimes(studio!, item, {
      from: data.from,
      to: data.to,
      now: localNow(),
      hostIds: opened!.booking.hostIds,
      movingId: data.dateId
    })
    return days.map(({ date, times }) => ({ date, times: times.map(({ start }) => start) }))
  })

export const moveMyDate = guestChange
  .validator(z.object({ bookingId: id, dateId: id, start: localTime }))
  .handler(({ data }) =>
    outcomeOf(async () => {
      const { orgId } = await requireOpenBooking(data.bookingId)
      await moveAppointment(orgId, data)
      return null
    })
  )

export const keepMyDate = guestChange.validator(z.object({ bookingId: id, dateId: id })).handler(({ data }) =>
  outcomeOf(async () => {
    const { orgId } = await requireOpenBooking(data.bookingId)
    await keepTime(orgId, data.bookingId, data.dateId)
    return null
  })
)

export const cancelMyDates = guestChange
  .validator(z.object({ bookingId: id, dateIds: z.array(id).min(1) }))
  .handler(({ data }) =>
    outcomeOf(async () => {
      const { orgId } = await requireOpenBooking(data.bookingId)
      await cancelDates(orgId, { ...data, by: "guest" })
      return null
    })
  )
