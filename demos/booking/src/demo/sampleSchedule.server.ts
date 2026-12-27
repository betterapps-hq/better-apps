// Fills the sample studio's calendar with scheduling's own calls. Each is made at the time it would have happened, the
// way an app brings in its history: `createdAt` is the moment a call counts from.
import { tz, TZDate } from "@date-fns/tz"
import type { Actor } from "better-apps"
import {
  addMinutes,
  addWeeks,
  differenceInCalendarWeeks,
  format,
  isBefore,
  min,
  parseISO,
  subDays,
  subHours,
  subWeeks
} from "date-fns"
import type { BookingApp } from "../server/records"
import * as sample from "./sampleStudio"

const inZone = { in: tz(sample.timeZone) }

const personOf = (name: string) => ({ name, email: `${name.toLowerCase().split(" ")[0]}@example.com` })

/** Adds locations, hours, event types, bookings and classes. Gives back their ids, by their names in the samples. */
export async function addSampleSchedule(app: BookingApp, orgId: string, actorOf: (host: sample.HostName) => Actor) {
  const { scheduling, locations } = app.api
  const now = new TZDate(new Date(), sample.timeZone)
  const weeks = differenceInCalendarWeeks(now, parseISO(sample.monday, inZone), { weekStartsOn: 1 })
  /** A moment in the samples, moved to this week. Its time of day stays when the clocks change. */
  const at = (local: string) => addWeeks(parseISO(local, inZone), weeks)
  const dateOf = (date: string) => format(at(date), "yyyy-MM-dd")
  const opened = subWeeks(at(sample.monday), 10)
  /** A few days before something, or a little while ago. */
  const before = (start: Date, days = 5) => min([subDays(start, days), subHours(now, 1)])
  const options = (actor: Actor | null, createdAt: Date) => ({ actor, createdAt, silent: true })
  const { timeZone } = sample
  const moved = (changes: readonly sample.Changes[]) =>
    changes.map((change) => ({ ...change, from: dateOf(change.from), to: dateOf(change.to) }))
  const ids = new Map<string, string>()

  for (const [index, { id, changes, rooms, ...place }] of sample.locations.entries()) {
    const { locationId, roomIds } = await locations.add(
      { ...place, timeZone, rooms: rooms.map(({ name, people }) => ({ name, people })) },
      options(actorOf("ada"), addMinutes(opened, index))
    )
    ids.set(id, locationId)
    for (const [room, { id: name }] of rooms.entries()) {
      ids.set(name, roomIds[room]!)
    }
    const added = (await locations.list({ orgId })).locations.find((each) => each.id === locationId)!
    await scheduling.updateSchedule({ scheduleId: added.schedule.id, overrides: moved(changes) })
  }
  const roomOf = (name: sample.RoomName) => [ids.get(name)!]

  for (const { id } of sample.hosts) {
    await scheduling.createSchedule(
      {
        name: "Working hours",
        timeZone,
        hours: sample.hours[id],
        isDefault: true,
        overrides: id === "ada" ? moved(sample.adaChanges) : []
      },
      options(actorOf(id), opened)
    )
  }

  for (const [index, { id, hosts, ...entry }] of sample.eventTypes.toReversed().entries()) {
    const { canAddFiles = false, room = undefined, ...settings } = { canAddFiles: false, room: undefined, ...entry }
    const { eventType } = await scheduling.createEventType(
      {
        isPublic: true,
        availableDaysInFuture: 60,
        bufferAfter: 10,
        ...settings,
        resourceIds: room ? roomOf(room) : [],
        hosts: hosts.map((host) => ({ userId: actorOf(host).userId })),
        metadata: { canAddFiles }
      },
      // The list has the newest first.
      options(actorOf("ada"), addMinutes(opened, index))
    )
    ids.set(id, eventType.id)
  }

  /** Marks who came to something that's over: everyone but the last of a class. */
  async function markCame(eventId: string, start: Date): Promise<void> {
    if (isBefore(start, subHours(now, 2))) {
      const { attendees } = await scheduling.listAttendees({ eventId, status: "confirmed" })
      const marks = attendees.flatMap(({ bookingId }, index) =>
        bookingId ? { bookingId, attended: index === 0 || index < attendees.length - 1 } : []
      )
      await scheduling.markAttendance({ eventId, attendees: marks }, { createdAt: now, silent: true })
    }
  }

  async function addBooking({ at: local, eventType, name, host, isRequest, via }: sample.SampleBooking): Promise<void> {
    const startTime = at(local)
    const more = { eventTypeId: ids.get(eventType)!, startTime, additionalFields: { via } }
    const booked = isRequest
      ? await scheduling.book({ ...more, ...personOf(name), timeZone }, { createdAt: before(startTime), silent: true })
      : await scheduling.book(
          { ...more, person: personOf(name), hostId: host && actorOf(host).userId },
          options(actorOf("ada"), before(startTime))
        )
    if (!isRequest) {
      await markCame(booked.events[0]!.id, startTime)
    }
  }

  async function addWeekly(): Promise<void> {
    const { name, start, weeks: recurrenceCount, missed, move } = sample.weekly
    const lessons = await scheduling.book(
      { eventTypeId: ids.get("piano-lesson")!, startTime: at(start), recurrenceCount, person: personOf(name) },
      options(actorOf("ada"), before(at(start)))
    )
    const bookingId = lessons.booking.id
    const lessonAt = (local: string) =>
      lessons.events.find(({ startTime }) => startTime.getTime() === at(local).getTime())!.id
    const key = (await scheduling.getBookingKeys({ bookingIds: [bookingId] })).keys[bookingId]
    for (const { at: local, on, reason } of missed) {
      await scheduling.cancelBookingEvent({ bookingId, eventId: lessonAt(local), key, reason }, options(null, at(on)))
    }
    for (const { id, startTime } of lessons.events) {
      if (!missed.some((each) => lessonAt(each.at) === id)) {
        await markCame(id, startTime)
      }
    }
    await scheduling.requestReschedule(
      {
        bookingId,
        eventId: lessonAt(move.from),
        answer: "maybe",
        comment: move.comment,
        proposedTime: { startTime: at(move.to) }
      },
      options(actorOf("ada"), subHours(now, 1))
    )
    ids.set("weekly", bookingId)
  }

  async function addClass(entry: sample.SampleClass): Promise<void> {
    const host = actorOf(entry.host)
    const { seriesId } = await scheduling.createEvent(
      {
        title: entry.title,
        description: entry.description,
        startTime: at(entry.start),
        timeZone,
        durationMinutes: entry.durationMinutes,
        recurrence: entry.recurrence,
        excludedDates: entry.excludedDates.map(dateOf),
        bookedAsWhole: entry.bookedAsWhole,
        closesAt: entry.closesAt ? at(entry.closesAt) : null,
        capacity: entry.capacity,
        waitlist: entry.hasWaitlist ? { mustConfirm: true, confirmWithin: 10 } : null,
        resourceIds: roomOf(entry.room),
        isLocationPublic: true,
        isPublic: true,
        metadata: { question: entry.question }
      },
      options(host, opened)
    )
    ids.set(entry.id, seriesId!)
    const { events } = await scheduling.listEvents({ orgId, seriesId: seriesId!, from: opened, limit: 100 })
    const dateAt = (local: string) => events.find(({ startTime }) => startTime.getTime() === at(local).getTime())!
    for (const { at: local, room } of entry.elsewhere ?? []) {
      await scheduling.updateEvent({ eventId: dateAt(local).id, resourceIds: roomOf(room) }, options(host, opened))
    }
    for (const { at: local, reason } of entry.cancelled) {
      await scheduling.cancelEvent({ eventId: dateAt(local).id, reason }, options(host, subWeeks(at(entry.start), 2)))
    }

    const fieldsOf = (index: number) => ({
      additionalFields: { answer: entry.question ? sample.answers[index % 3] : undefined }
    })
    const people = sample.classPeople.map((each, index) => ({ ...personOf(each), ...fieldsOf(index) }))
    await scheduling.addSeriesAttendees(
      { seriesId: seriesId!, people: people.slice(0, entry.regulars) },
      options(host, before(at(entry.start)))
    )
    const isCancelled = (id: string) => entry.cancelled.some((each) => dateAt(each.at).id === id)
    const dates = events.filter(({ id }) => !isCancelled(id))
    for (const [index, { id: eventId, startTime }] of dates.entries()) {
      const others = people.slice(entry.regulars, entry.seats?.[index] ?? entry.regulars)
      for (const { additionalFields, ...person } of others) {
        await scheduling.book({ eventId, person, additionalFields }, options(host, before(startTime, 4)))
      }
    }
    for (const waiting of entry.waiting?.names ?? []) {
      const { id: eventId, startTime } = dateAt(entry.waiting!.at)
      await scheduling.book(
        { eventId, ...personOf(waiting), timeZone, waitlist: true, ...fieldsOf(1) },
        options(null, before(startTime, 3))
      )
    }
    for (const { id, startTime } of dates) {
      await markCame(id, startTime)
    }
  }

  // One after another: a call gives up when others are ahead of it for too long, and D1 does one thing at a time, so
  // together they'd take as long.
  for (const booking of sample.bookings) {
    await addBooking(booking)
  }
  await addWeekly()
  for (const entry of sample.classes) {
    await addClass(entry)
  }
  return ids
}
