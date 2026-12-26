import { describe, expect, it, vi } from "vite-plus/test"
import { refusalOf } from "../../test/refusals"
import { at, guestCalled, openStudio, stopTheClock } from "../../test/studio"

stopTheClock()

type Studio = Awaited<ReturnType<typeof openStudio>>

/** Signs people up for a date, each on the waitlist once it's full. Gives back what each opens their booking with. */
async function signUp({ scheduling, as, keyOf }: Studio, eventId: string, ...names: string[]) {
  const signedUp = []
  for (const name of names) {
    // Nobody signs up at the very same moment.
    vi.setSystemTime(Date.now() + 1000)
    const { booking } = await scheduling.book({ eventId, ...guestCalled(name), waitlist: true }, as(null))
    signedUp.push({ bookingId: booking.id, key: await keyOf(booking.id), status: booking.status })
  }
  return signedUp
}

/** Everyone a class's host sees on a date, as "Robin Vale confirmed" or "Kofi Mensah waitlisted 1". */
async function peopleOn({ scheduling, as }: Studio, eventId: string): Promise<string[]> {
  const { attendees } = await scheduling.listAttendees(
    { eventId, status: ["confirmed", "offered", "waitlisted"] },
    as("grace")
  )
  return attendees.map(({ name, status, waitlistPosition }) =>
    [name, status, waitlistPosition].filter((part) => part !== null).join(" ")
  )
}

const to = (...names: string[]) => names.map((name) => ({ to: `${name}@example.com` }))

describe("signing up for a date of a class", () => {
  it("takes a seat, and its host sees the answer to the class’s question", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass()
    const [eventId] = dates
    await studio.scheduling.book(
      { eventId: eventId!, ...guestCalled("Robin Vale"), additionalFields: { answer: "Yes", via: "guitar" } },
      studio.as(null)
    )
    const { attendees } = await studio.scheduling.listAttendees({ eventId: eventId! }, studio.as("grace"))
    expect(attendees).toMatchObject([{ name: "Robin Vale", additionalFields: { answer: "Yes", via: "guitar" } }])
    const { event } = await studio.scheduling.getEvent({ eventId: eventId! }, studio.as(null))
    expect(event).toMatchObject({ coming: 1, seatsLeft: 1 })
    expect(await studio.readEmails()).toMatchObject([{ subject: "You’re booked: Beginner guitar" }])
  })

  it("moves to another date that has a seat", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass()
    const [mine] = await signUp(studio, dates[0]!, "Robin Vale")
    await signUp(studio, dates[1]!, "Kofi Mensah", "Julia Novak")
    const { bookingId, key } = mine!
    const moveTo = (toEventId: string) =>
      studio.scheduling.rescheduleBooking({ bookingId, key, eventId: dates[0], toEventId }, studio.as(null))

    expect(await refusalOf(moveTo(dates[1]!))).toBe("FULL")
    await moveTo(dates[2]!)

    expect(await peopleOn(studio, dates[0]!)).toEqual([])
    expect(await peopleOn(studio, dates[2]!)).toEqual(["Robin Vale confirmed"])
  })
})

describe("the waitlist of a full date", () => {
  async function fillUp(...waiting: string[]) {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass()
    const eventId = dates[0]!
    const people = await signUp(studio, eventId, "Kofi Mensah", "Julia Novak", ...waiting)
    expect(people.map(({ status }) => status)).toEqual([
      "confirmed",
      "confirmed",
      ...waiting.map(() => "waitlisted" as const)
    ])
    await studio.readEmails()
    const leave = ({ bookingId, key }: (typeof people)[number]) =>
      studio.scheduling.cancelBookingEvent({ bookingId, key, eventId }, studio.as(null))
    return { studio, seriesId, eventId, people, leave }
  }

  it("offers a seat that opens to whoever has waited longest", async () => {
    const { studio, eventId, people, leave } = await fillUp("Robin Vale", "Mira Chen")
    await leave(people[0]!)
    expect(await studio.readEmails()).toEqual([
      {
        to: "robin@example.com",
        subject: "A seat is yours if you want it: Beginner guitar",
        lines: [
          "Tuesday, January 12, 6:00 to 7:30 PM (Europe/London)",
          "Confirm by 9:00 AM, or it goes to the next person."
        ]
      }
    ])
    const { bookingId, key } = people[2]!
    await studio.scheduling.answerBookingEvent({ bookingId, key, eventId, answer: "yes" }, studio.as(null))
    expect(await peopleOn(studio, eventId)).toEqual([
      "Julia Novak confirmed",
      "Robin Vale confirmed",
      "Mira Chen waitlisted 1"
    ])
    expect(await studio.readEmails()).toMatchObject([{ subject: "You have a seat: Beginner guitar" }])
  })

  it("goes on to the next person when nobody takes the seat in time", async () => {
    const { studio, eventId, people, leave } = await fillUp("Robin Vale", "Mira Chen")
    await leave(people[0]!)
    await studio.readEmails()
    await studio.goTo("2027-01-04T09:01")
    expect(await studio.readEmails()).toMatchObject([
      { to: "robin@example.com", subject: "No seat this time: Beginner guitar" },
      { to: "mira@example.com", subject: "A seat is yours if you want it: Beginner guitar" }
    ])
    expect(await peopleOn(studio, eventId)).toEqual(["Julia Novak confirmed", "Mira Chen offered"])
  })

  it("puts someone who leaves it and comes back at the end", async () => {
    const { studio, eventId, people, leave } = await fillUp("Robin Vale", "Mira Chen")
    await leave(people[2]!)
    const [back] = await signUp(studio, eventId, "Robin Vale")
    expect(back?.status).toBe("waitlisted")
    expect(await peopleOn(studio, eventId)).toEqual(
      expect.arrayContaining(["Mira Chen waitlisted 1", "Robin Vale waitlisted 2"])
    )
  })

  it("lets a host give anyone a seat, even in a full class", async () => {
    const { studio, eventId, people } = await fillUp("Robin Vale", "Mira Chen")
    await studio.scheduling.promoteBookingEvent({ bookingId: people[3]!.bookingId, eventId }, studio.as("grace"))
    expect(await peopleOn(studio, eventId)).toContain("Mira Chen confirmed")
    expect(await studio.readEmails()).toMatchObject([
      { to: "mira@example.com", subject: "You have a seat: Beginner guitar" }
    ])
  })

  it("offers the seats that a bigger class adds", async () => {
    const { studio, seriesId } = await fillUp("Robin Vale", "Mira Chen", "Sara Lind")
    await studio.scheduling.updateSeries({ seriesId, capacity: 4 }, studio.as("grace"))
    expect(await studio.readEmails()).toMatchObject(to("robin", "mira"))
  })
})

describe("one date of a class", () => {
  async function withPeople() {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass()
    const eventId = dates[0]!
    await signUp(studio, eventId, "Kofi Mensah", "Julia Novak", "Robin Vale")
    await studio.readEmails()
    return { studio, seriesId, dates, eventId }
  }

  it("tells everyone when it’s cancelled, and whoever has a seat when it’s back on", async () => {
    const { studio, eventId, dates } = await withPeople()
    await studio.scheduling.cancelEvent({ eventId, reason: "Snow" }, studio.as("grace"))
    const cancelled = await studio.readEmails()
    expect(cancelled).toHaveLength(3)
    expect(cancelled[0]).toMatchObject({
      subject: "Cancelled: Beginner guitar",
      lines: ["Tuesday, January 12, 6:00 to 7:30 PM (Europe/London)", "Snow"]
    })
    const other = await studio.scheduling.getEvent({ eventId: dates[1]! }, studio.as(null))
    expect(other.event.status).toBe("scheduled")

    await studio.scheduling.updateEvent({ eventId, status: "scheduled" }, studio.as("grace"))
    expect(await peopleOn(studio, eventId)).toEqual(["Kofi Mensah confirmed", "Julia Novak confirmed"])
    const back = await studio.readEmails()
    expect(back).toMatchObject(to("kofi", "julia"))
    expect(back[0]?.subject).toBe("Back on: Beginner guitar")
  })

  it("tells people who wait for the whole class that they’re still waiting", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ bookedAsWhole: true, capacity: 1 })
    for (const name of ["Kofi Mensah", "Julia Novak"]) {
      await studio.scheduling.book({ seriesId, ...guestCalled(name), waitlist: true }, studio.as(null))
    }
    await studio.scheduling.cancelEvent({ eventId: dates[1]! }, studio.as("grace"))
    await studio.readEmails()
    await studio.scheduling.updateEvent({ eventId: dates[1]!, status: "scheduled" }, studio.as("grace"))
    const back = await studio.readEmails()
    expect(Object.fromEntries(back.map((email) => [email.to, email.lines[1]]))).toEqual({
      "kofi@example.com": "This date was cancelled. It’s back on, and you still have your seat.",
      "julia@example.com": "This date was cancelled. It’s back on, and you still have your place on the waitlist."
    })
  })

  it("tells everyone once when it moves, also when it was cancelled before", async () => {
    const { studio, eventId } = await withPeople()
    const saturday = at("2027-01-16T11:00")
    await studio.scheduling.updateEvent({ eventId, startTime: saturday }, studio.as("grace"))
    const moved = await studio.readEmails()
    expect(moved).toMatchObject(to("kofi", "julia", "robin"))
    expect(moved[0]).toMatchObject({
      subject: "Moved: Beginner guitar",
      lines: [
        "From Tuesday, January 12, 6:00 to 7:30 PM (Europe/London)\nTo Saturday, January 16, 11:00 AM to 12:30 PM (Europe/London)"
      ]
    })

    await studio.scheduling.cancelEvent({ eventId }, studio.as("grace"))
    await studio.readEmails()
    await studio.scheduling.updateEvent(
      { eventId, status: "scheduled", startTime: at("2027-01-17T11:00") },
      studio.as("grace")
    )
    const back = await studio.readEmails()
    expect(back).toMatchObject(to("kofi", "julia"))
    expect(back.map(({ subject }) => subject)).toEqual(["Moved: Beginner guitar", "Moved: Beginner guitar"])
  })

  it("tells everyone once when it’s back on and shorter", async () => {
    const { studio, eventId } = await withPeople()
    await studio.scheduling.cancelEvent({ eventId }, studio.as("grace"))
    await studio.readEmails()
    await studio.scheduling.updateEvent({ eventId, status: "scheduled", durationMinutes: 60 }, studio.as("grace"))
    const back = await studio.readEmails()
    expect(back.map(({ subject }) => subject)).toEqual(["Moved: Beginner guitar", "Moved: Beginner guitar"])
    expect(back[0]?.lines[0]).toContain("To Tuesday, January 12, 6:00 to 7:00 PM")
  })

  it("says nothing to anyone when its details change", async () => {
    const { studio, seriesId } = await withPeople()
    await studio.scheduling.updateSeries({ seriesId, description: "Bring a pick." }, studio.as("grace"))
    expect(await studio.readEmails()).toEqual([])
  })

  it("keeps who came, with someone who walked in", async () => {
    const { studio, eventId } = await withPeople()
    await studio.goTo("2027-01-12T18:05")
    await studio.scheduling.book({ eventId, person: { name: "Sam Reyes" }, allowConflicts: true }, studio.as("grace"))
    const { attendees } = await studio.scheduling.listAttendees({ eventId, status: "confirmed" }, studio.as("grace"))
    expect(attendees.map(({ name }) => name)).toEqual(["Kofi Mensah", "Julia Novak", "Sam Reyes"])
    await studio.scheduling.markAttendance(
      {
        eventId,
        attendees: attendees.map(({ bookingId, name }) => ({ bookingId: bookingId!, attended: name !== "Julia Novak" }))
      },
      studio.as("grace")
    )
    const { counts } = await studio.scheduling.listAttendees({ eventId }, studio.as("grace"))
    expect(counts?.attended).toEqual({ true: 2, false: 1, none: 0 })
  })
})

describe("a class that people sign up for as a whole", () => {
  async function openWhole() {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({
      title: "Music theory",
      bookedAsWhole: true,
      closesAt: at("2027-01-19T18:00"),
      waitlist: null
    })
    return { studio, seriesId, dates }
  }

  it("puts someone on every date, and lets them miss one and keep their seat", async () => {
    const { studio, seriesId, dates } = await openWhole()
    const { booking } = await studio.scheduling.book({ seriesId, ...guestCalled("Robin Vale") }, studio.as(null))
    for (const eventId of dates) {
      expect(await peopleOn(studio, eventId)).toEqual(["Robin Vale confirmed"])
    }
    expect((await studio.readEmails())[0]?.lines[0]?.split("\n")).toHaveLength(4)

    const mine = { bookingId: booking.id, key: await studio.keyOf(booking.id) }
    const { events } = await studio.scheduling.answerBookingEvent(
      { ...mine, eventId: dates[1]!, answer: "no" },
      studio.as(null)
    )
    expect(events.map(({ status, answer }) => `${status} ${answer}`)[1]).toBe("confirmed no")
    expect(await peopleOn(studio, dates[1]!)).toEqual(["Robin Vale confirmed"])
  })

  it("can’t be booked for one date, or once sign-up has closed", async () => {
    const { studio, seriesId, dates } = await openWhole()
    const robin = guestCalled("Robin Vale")
    expect(await refusalOf(studio.scheduling.book({ eventId: dates[0]!, ...robin }, studio.as(null)))).toBe("CONFLICT")
    await studio.goTo("2027-01-19T18:01")
    expect(await refusalOf(studio.scheduling.book({ seriesId, ...robin }, studio.as(null)))).toBe("CLOSED")
    const { viewer } = await studio.scheduling.getSeries({ seriesId }, studio.as(null))
    expect(viewer).toMatchObject({ canBook: false, cannotBookReason: "closed" })
  })

  it("tells everyone when the rest of it is cancelled", async () => {
    const { studio, seriesId, dates } = await openWhole()
    await studio.scheduling.book({ seriesId, ...guestCalled("Robin Vale") }, studio.as(null))
    await studio.readEmails()
    await studio.goTo("2027-01-13T09:00")
    await studio.scheduling.cancelSeries({ seriesId, reason: "Grace is moving away." }, studio.as("grace"))
    expect(await studio.readEmails()).toMatchObject([
      { subject: "Cancelled: Music theory", lines: ["Every date that was left.", "Grace is moving away."] }
    ])
    const statuses = await Promise.all(
      dates.map(async (eventId) => (await studio.scheduling.getEvent({ eventId }, studio.as("grace"))).event.status)
    )
    expect(statuses).toEqual(["scheduled", "cancelled", "cancelled", "cancelled"])
  })
})
