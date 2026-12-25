// Turns the sample studio into the stand-in's records, with every date moved so its week is the week of `today`.
import { addDays, addMinutes, at, daysBetween, mondayOf } from "../lib/dates"
import type {
  Booking,
  BookedDate,
  ClassSeries,
  EventType,
  Hosting,
  LinkBookings,
  Schedule,
  StandInRecord,
  TimeRange
} from "../scheduling/types"
import data from "./sampleStudio.json"

/** One date of a sample class. */
interface SampleDate {
  date: string
  taken?: number
  /** Why it was cancelled. */
  cancelled?: string
}

interface SampleClass extends Omit<(typeof data.classes)[number], "dates" | "people" | "waiting" | "taken"> {
  dates: SampleDate[]
  /** Seats taken on every date of a class people join as a whole. */
  taken?: number
  /** Who's coming, by date. */
  people?: Record<string, string[]>
  waiting?: Record<string, { guest: string; since: string }[]>
}

/** A week in a music studio, with its people, event types, bookings, classes and links. */
export const sample = { ...data, classes: data.classes as SampleClass[] }

/** What the sample data calls each way of hosting. */
const hostings: Readonly<Record<string, Hosting>> = { one: "one", "take-turns": "turns", everyone: "together" }

/** What people answer a class's question with, one after another. */
const answers = ["Yes", "No, I’d like to borrow one", "Yes"]

const guestOf = (id: string) => sample.guests.find((guest) => guest.id === id)!

/** People who only fill seats, so classes look as busy as they say they are. */
const regulars = [
  "Alma Reyes",
  "Ben Carter",
  "Chloe Martin",
  "Dev Patel",
  "Elena Rossi",
  "Finn Walsh",
  "Gita Rao",
  "Hugo Laurent",
  "Isla Murray",
  "Jack Osei",
  "Kira Novak",
  "Liam Byrne",
  "Maya Cohen",
  "Noah Fischer"
].map((name) => ({ name, email: `${name.toLowerCase().replace(" ", ".")}@example.com` }))

export interface SampleOptions {
  orgId: string
  /** The hosts' users, by the names the sample data gives them. */
  userIds: ReadonlyMap<string, string>
  today: string
}

export function sampleRecords({ orgId, userIds, today }: SampleOptions): StandInRecord[] {
  const shift = daysBetween(sample.monday, mondayOf(today))
  const move = (date: string) => addDays(date, shift)
  const host = (id: string) => userIds.get(id)!
  const itemId = (id: string) => `${orgId}:${id}`
  const newDate = (start: string, minutes: number, more: Partial<BookedDate> = {}): BookedDate => ({
    id: crypto.randomUUID(),
    start,
    end: addMinutes(start, minutes),
    status: "confirmed",
    attended: null,
    reason: null,
    waitingSince: null,
    moveRequest: null,
    ...more
  })

  const eventTypes = sample.eventTypes.map((type): EventType => ({
    kind: "eventType",
    id: itemId(type.id),
    slug: type.id,
    title: type.name,
    description: type.description,
    durationMinutes: type.minutes,
    hosting: hostings[type.hosting] ?? "one",
    hostIds: type.hosts.map(host),
    location: type.where,
    minimumNotice: (type.noticeHours ?? 12) * 60,
    daysAhead: type.daysAhead ?? 60,
    breakAfter: type.breakMinutes,
    maxPerDay: type.perDay ?? null,
    startsEvery: type.startsEvery ?? null,
    requiresConfirmation: type.confirm ?? false,
    maxOccurrences: type.repeats?.upTo ?? 1,
    canAddFiles: type.files ?? false,
    isPublic: !type.unlisted
  }))

  const appointments = new Map<string, Booking>()
  for (const [index, entry] of sample.bookings.entries()) {
    const type = sample.eventTypes.find(({ id }) => id === entry.eventType)!
    const guest = guestOf(entry.guest)
    const key = entry.series ?? String(index)
    const booking = appointments.get(key) ?? {
      kind: "booking",
      id: crypto.randomUUID(),
      itemId: itemId(entry.eventType),
      name: guest.name,
      email: guest.email,
      userIds: [],
      hostIds: entry.hosts.map(host),
      answer: null,
      dates: []
    }
    booking.dates.push(
      newDate(at(move(entry.date), entry.start), type.minutes, {
        status: entry.status as BookedDate["status"],
        attended: entry.came ?? null,
        reason: entry.reason ?? null,
        moveRequest: entry.moveRequest
          ? {
              start: at(move(entry.moveRequest.to.slice(0, 10)), entry.moveRequest.to.slice(11)),
              comment: entry.moveRequest.reason
            }
          : null
      })
    )
    appointments.set(key, booking)
  }

  const classes: ClassSeries[] = []
  const signUps: Booking[] = []
  for (const entry of sample.classes) {
    const id = itemId(entry.id)
    classes.push({
      kind: "class",
      id,
      slug: entry.id,
      title: entry.name,
      hostId: host(entry.host),
      location: entry.where,
      capacity: entry.capacity,
      bookedAsWhole: entry.signUp === "whole-class",
      question: entry.question ?? null,
      hasWaitlist: Boolean(entry.waitlist),
      isPublic: true,
      dates: entry.dates.map(({ date, cancelled }) => ({
        id: `${id}:${date}`,
        start: at(move(date), entry.start),
        end: at(move(date), entry.end),
        isCancelled: cancelled !== undefined,
        reason: cancelled ?? null
      }))
    })
    const people = new Map<string, Booking>()
    const seat = (person: { name: string; email: string }, date: string, more: Partial<BookedDate>) => {
      const booking = people.get(person.email) ?? {
        kind: "booking",
        id: crypto.randomUUID(),
        itemId: id,
        name: person.name,
        email: person.email,
        userIds: [],
        hostIds: [host(entry.host)],
        answer: entry.question ? answers[people.size % 3]! : null,
        dates: []
      }
      booking.dates.push({
        ...newDate(at(move(date), entry.start), 0, more),
        id: `${id}:${date}`,
        end: at(move(date), entry.end)
      })
      people.set(person.email, booking)
    }
    for (const { date, taken, cancelled } of entry.dates) {
      const named = (entry.people?.[date] ?? []).map(guestOf)
      const seats = taken ?? entry.taken ?? 0
      for (const person of [...named, ...regulars].slice(0, seats)) {
        seat(person, date, cancelled === undefined ? {} : { status: "cancelled", reason: cancelled })
      }
      for (const { guest, since } of entry.waiting?.[date] ?? []) {
        seat(guestOf(guest), date, { status: "waitlisted", waitingSince: at(move(since), "12:00") })
      }
    }
    signUps.push(...people.values())
  }

  const hours = sample.availability.weekly.hours as [string, string][]
  const schedules = sample.hosts.map(({ id }): Schedule => ({
    kind: "schedule",
    id: itemId(`hours-${id}`),
    userId: host(id),
    weekly: { MO: hours, TU: hours, WE: hours, TH: hours, FR: hours },
    changes: sample.availability.changes
      .filter((change) => change.host === id)
      .map((change) => ({
        from: move(change.from),
        to: move(change.to),
        hours: change.hours as TimeRange[],
        note: change.reason ?? ""
      }))
  }))

  const linkBookings = sample.links.map(({ code, booked }): LinkBookings => ({
    kind: "linkBookings",
    id: `${orgId}:${code}`,
    code,
    bookings: booked
  }))

  return [...eventTypes, ...classes, ...appointments.values(), ...signUps, ...schedules, ...linkBookings]
}
