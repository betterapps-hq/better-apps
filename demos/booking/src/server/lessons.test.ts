import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { describe, expect, it } from "vite-plus/test"
import { refusalOf } from "../../test/refusals"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio } from "../../test/studio"

stopTheClock()

const monday = at("2027-01-11T09:00")
const robin = guestCalled("Robin Vale")

type Studio = Awaited<ReturnType<typeof openStudio>>

/** When someone can book something on a day, as "09:00". */
async function freeOn({ scheduling, as }: Studio, eventTypeId: string, date: string): Promise<string[]> {
  const { slots } = await scheduling.getAvailability(
    { eventTypeId, from: at(`${date}T00:00`), to: at(`${date}T23:59`) },
    as(null)
  )
  return slots.map(({ startTime }) => startTime.toISOString().slice(11, 16))
}

const startsOf = (events: readonly { startTime: Date; status: string }[]) =>
  events.map(({ startTime, status }) => `${startTime.toISOString().slice(0, 16)} ${status}`)

describe("booking a lesson", () => {
  it("takes the time, and emails the guest in their own time zone", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ location: "18 Hollis Street", bufferAfter: 10 })
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).toEqual(
      expect.arrayContaining(["09:00", "09:45", "13:30", "15:45"])
    )

    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: monday, ...robin, timeZone: "America/New_York" },
      studio.as(null)
    )

    expect(booking.status).toBe("confirmed")
    expect(await studio.readEmails()).toEqual([
      {
        to: "robin@example.com",
        subject: "You’re booked: Piano lesson",
        lines: ["Monday, January 11, 4:00 to 4:45 AM (America/New York)", "18 Hollis Street"]
      }
    ])
    // The lesson and the ten minutes after it are taken.
    const left = await freeOn(studio, eventTypeId, "2027-01-11")
    expect(left).not.toContain("09:00")
    expect(left).not.toContain("09:45")
    expect(await refusalOf(studio.scheduling.book({ eventTypeId, startTime: monday, ...robin }, studio.as(null)))).toBe(
      "TAKEN"
    )
  })

  it("names the date of a weekly booking that isn’t free, and books the others", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 10 })
    const [schedule] = (await studio.scheduling.listSchedules({}, studio.as("ada"))).schedules
    await studio.scheduling.updateSchedule(
      { scheduleId: schedule!.id, overrides: [{ from: "2027-01-25", to: "2027-01-25", hours: [] }] },
      studio.as("ada")
    )
    const weekly = { eventTypeId, startTime: monday, recurrenceCount: 4, ...robin }

    await expect(studio.scheduling.book(weekly, studio.as(null))).rejects.toMatchObject({
      code: "TAKEN",
      issues: [{ path: ["2027-01-25T09:00:00.000Z"] }]
    })
    const { events } = await studio.scheduling.book({ ...weekly, skipTaken: true }, studio.as(null))

    expect(startsOf(events)).toEqual([
      "2027-01-11T09:00 confirmed",
      "2027-01-18T09:00 confirmed",
      "2027-02-01T09:00 confirmed"
    ])
    const [email, ...others] = await studio.readEmails()
    expect(others).toEqual([])
    expect(email?.lines[0]?.split("\n")).toHaveLength(3)
  })

  it("can’t be booked at the last minute when its host needs notice", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ minimumBookingNotice: 720 })
    await studio.goTo("2027-01-11T08:30")
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).toEqual([])
    expect(await refusalOf(studio.scheduling.book({ eventTypeId, startTime: monday, ...robin }, studio.as(null)))).toBe(
      "CLOSED"
    )
  })
})

describe("changing a lesson with the link in the email", () => {
  async function bookWeekly() {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 10 })
    const { booking, events } = await studio.scheduling.book(
      { eventTypeId, startTime: monday, recurrenceCount: 3, ...robin },
      studio.as(null)
    )
    const mine = { bookingId: booking.id, key: await studio.keyOf(booking.id) }
    await studio.readEmails()
    return { studio, eventTypeId, mine, dates: events.map(({ id }) => id) }
  }

  it("moves one date, and leaves the others", async () => {
    const { studio, eventTypeId, mine, dates } = await bookWeekly()
    const { events } = await studio.scheduling.rescheduleBooking(
      { ...mine, eventId: dates[1], startTime: at("2027-01-19T14:15") },
      studio.as(null)
    )
    expect(startsOf(events)).toEqual([
      "2027-01-11T09:00 confirmed",
      "2027-01-19T14:15 confirmed",
      "2027-01-25T09:00 confirmed"
    ])
    expect(await freeOn(studio, eventTypeId, "2027-01-18")).toContain("09:00")
    // They did it themselves, so there's nothing to tell them.
    expect(await studio.readEmails()).toEqual([])
  })

  it("cancels one date, and then every date that’s left", async () => {
    const { studio, eventTypeId, mine, dates } = await bookWeekly()
    const one = await studio.scheduling.cancelBookingEvent({ ...mine, eventId: dates[0]! }, studio.as(null))
    expect(startsOf(one.events)[0]).toBe("2027-01-11T09:00 cancelled")
    expect(one.booking.status).toBe("confirmed")
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).toContain("09:00")

    const all = await studio.scheduling.cancelBooking(mine, studio.as(null))
    expect(all.booking.status).toBe("cancelled")
    expect(await freeOn(studio, eventTypeId, "2027-01-25")).toContain("09:00")
    expect(await studio.readEmails()).toEqual([])
  })

  it("doesn’t open for anyone without it", async () => {
    const { studio, mine } = await bookWeekly()
    const { bookingId } = mine
    for (const key of [undefined, "a".repeat(mine.key.length)]) {
      expect(await refusalOf(studio.scheduling.getBooking({ bookingId, key }, studio.as(null)))).toBe("NOT_FOUND")
      expect(await refusalOf(studio.scheduling.cancelBooking({ bookingId, key }, studio.as(null)))).toBe("NOT_FOUND")
    }
    expect(await refusalOf(studio.scheduling.getBooking({ bookingId }, studio.as("alan")))).toBe("NOT_FOUND")
  })
})

describe("a lesson its host confirms", () => {
  async function ask() {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ title: "Trial lesson", requiresConfirmation: true }, "omar")
    const { booking } = await studio.scheduling.book({ eventTypeId, startTime: monday, ...robin }, studio.as(null))
    expect(booking.status).toBe("pending")
    expect(await studio.readEmails()).toMatchObject([{ subject: "You asked for: Trial lesson" }])
    // It's held for them until there's an answer.
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).not.toContain("09:00")
    return { studio, eventTypeId, request: { bookingId: booking.id, requestId: booking.requestId! } }
  }

  it("is booked once its host says yes", async () => {
    const { studio, request } = await ask()
    const { booking } = await studio.scheduling.answerRequest({ ...request, status: "confirmed" }, studio.as("omar"))
    expect(booking.status).toBe("confirmed")
    expect(await studio.readEmails()).toMatchObject([{ subject: "You’re booked: Trial lesson" }])
  })

  it("opens its time again when its host says no, and the guest hears why", async () => {
    const { studio, eventTypeId, request } = await ask()
    await studio.scheduling.answerRequest(
      { ...request, status: "declined", reason: "I’m away that week." },
      studio.as("omar")
    )
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).toContain("09:00")
    expect(await studio.readEmails()).toMatchObject([
      { subject: "Not confirmed: Trial lesson", lines: [expect.any(String), "I’m away that week."] }
    ])
  })
})

describe("a host who needs another time", () => {
  async function askToMove() {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking, events } = await studio.scheduling.book(
      { eventTypeId, startTime: monday, ...robin },
      studio.as(null)
    )
    await studio.readEmails()
    const mine = { bookingId: booking.id, eventId: events[0]!.id, key: await studio.keyOf(booking.id) }
    const { bookingId, eventId, key } = mine
    const later = at("2027-01-12T10:30")
    await studio.scheduling.requestReschedule(
      { bookingId, eventId, answer: "maybe", comment: "I have a rehearsal.", proposedTime: { startTime: later } },
      studio.as("ada")
    )
    expect(await studio.readEmails()).toEqual([
      {
        to: "robin@example.com",
        subject: "Can we move this? Piano lesson",
        lines: [
          "From Monday, January 11, 9:00 to 9:45 AM (Europe/London)",
          "To Tuesday, January 12, 10:30 to 11:15 AM (Europe/London)",
          "I have a rehearsal.",
          "It stays where it is until you answer."
        ]
      }
    ])
    const { events: asked } = await studio.scheduling.getBooking({ bookingId, key }, studio.as(null))
    expect(startsOf(asked)).toEqual(["2027-01-11T09:00 confirmed"])
    expect(asked[0]?.rescheduleRequest?.proposedTime?.startTime).toEqual(later)
    return { studio, mine, later }
  }

  it("gets it when the guest agrees", async () => {
    const { studio, mine, later } = await askToMove()
    const { events } = await studio.scheduling.rescheduleBooking({ ...mine, startTime: later }, studio.as(null))
    expect(startsOf(events)).toEqual(["2027-01-12T10:30 confirmed"])
    expect(events[0]?.rescheduleRequest).toBeNull()
  })

  it("keeps the old one when the guest does", async () => {
    const { studio, mine } = await askToMove()
    const { events } = await studio.scheduling.answerBookingEvent({ ...mine, answer: "yes" }, studio.as(null))
    expect(startsOf(events)).toEqual(["2027-01-11T09:00 confirmed"])
    expect(events[0]?.rescheduleRequest).toBeNull()
  })

  it("can cancel, and the guest gets the reason", async () => {
    const { studio, mine } = await askToMove()
    await studio.scheduling.cancelBooking(
      { bookingId: mine.bookingId, reason: "The studio is flooded." },
      studio.as("ada")
    )
    expect(await studio.readEmails()).toMatchObject([
      { subject: "Cancelled: Piano lesson", lines: [expect.any(String), "The studio is flooded."] }
    ])
  })
})

/** Opens a link, and returns where it goes, or `null` when it doesn't work. */
const openerOf = (studio: Studio) => async (link: string | null) =>
  (await studio.app.handler(new Request(link!, { redirect: "manual" })))?.headers.get("location") ?? null

describe("a booking with another address", () => {
  it("sends the new one a link of its own, and turns off the one that went to the old one", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking } = await studio.scheduling.book({ eventTypeId, startTime: monday, ...robin }, studio.as(null))
    await studio.readEmails()
    const opens = openerOf(studio)
    const before = await studio.linkOf(booking.id)
    expect(await opens(before)).toContain(`/bookings/${booking.id}`)

    await studio.scheduling.updateBooking({ bookingId: booking.id, email: "vale@example.com" }, studio.as("ada"))
    expect(await studio.readEmails()).toEqual([
      {
        to: "vale@example.com",
        subject: "Your booking: Piano lesson",
        lines: [
          "Monday, January 11, 9:00 to 9:45 AM (Europe/London)",
          "We’ll send anything new about it to this address."
        ]
      }
    ])
    expect(await opens(before)).toBeNull()
    const after = await studio.linkOf(booking.id)
    expect(await opens(after)).toContain(await studio.keyOf(booking.id))

    // Another name leaves the link alone.
    await studio.scheduling.updateBooking({ bookingId: booking.id, name: "Robin V" }, studio.as("ada"))
    expect(await studio.readEmails()).toEqual([])
    expect(await studio.linkOf(booking.id)).toBe(after)
  })

  it("turns off every link it has, however many there are", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking } = await studio.scheduling.book({ eventTypeId, startTime: monday, ...robin }, studio.as(null))
    await studio.readEmails()
    const target = { subjectType: schedulingSubjectTypes.booking, subjectId: booking.id }
    const links = [await studio.linkOf(booking.id)]
    // A list has 50 at most.
    for (let made = 0; made < 50; made += 1) {
      links.push((await studio.app.api.shortLinks.create({ target, grantsView: true })).link.shortUrl)
    }

    await studio.scheduling.updateBooking({ bookingId: booking.id, email: "vale@example.com" }, studio.as("ada"))
    await studio.readEmails()

    const opened = await Promise.all(links.map(openerOf(studio)))
    expect(opened.filter((address) => address !== null)).toEqual([])
  })
})

describe("a call that hosts take turns with", () => {
  it("goes to whoever is free, and to someone else once they’re booked", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({
      title: "Intro call",
      durationMinutes: 15,
      hosts: [{ userId: "ada" }, { userId: "grace" }],
      availabilityMethod: "maxAvailability"
    })
    const hosts: (string | null | undefined)[] = []
    for (const name of ["Robin Vale", "Kofi Mensah"]) {
      const { events } = await studio.scheduling.book(
        { eventTypeId, startTime: monday, ...guestCalled(name) },
        studio.as(null)
      )
      hosts.push(events[0]?.hosts[0]?.name)
    }
    expect(hosts.toSorted()).toEqual(["Ada Lovelace", "Grace Hopper"])
    expect(await freeOn(studio, eventTypeId, "2027-01-11")).not.toContain("09:00")
  })
})
