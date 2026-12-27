import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { choose, click, openPage, press, rowsOf } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio, signUp } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

/** A lesson that Robin booked on another computer, with the address in the email about it. */
async function withLesson() {
  const studio = await openStudio()
  const { id: eventTypeId } = await studio.addLesson()
  const { booking, events } = await studio.scheduling.book(
    { eventTypeId, startTime: at("2027-01-11T09:45"), ...guestCalled("Robin Vale") },
    studio.as("robin")
  )
  await studio.readEmails()
  const address = `/book/hollis-street/bookings/${booking.id}#key=${await studio.keyOf(booking.id)}`
  return { studio, bookingId: booking.id, eventId: events[0]!.id, address }
}

describe("a guest's booking page", () => {
  it("opens from the link in an email, and moves the lesson", async () => {
    const { studio, address } = await withLesson()
    await openPage(studio, address, null)

    await press("Move Mon, Jan 11")
    await press("11:15 AM")
    await press("Move to Mon, Jan 11, 11:15 AM")

    await waitFor(async () => expect((await rowsOf("Your dates"))[0]?.[1]).toBe("11:15 AM to 12:00 PM"))
    // They moved it themselves, so there's nothing to tell them.
    expect(await studio.readEmails()).toEqual([])
  })

  it("asks before it cancels", async () => {
    const { studio, address, bookingId } = await withLesson()
    await openPage(studio, address, null)
    const statusOf = async () => (await studio.scheduling.getBooking({ bookingId }, studio.as("ada"))).events[0]?.status

    await press("Cancel Mon, Jan 11")
    await press("Keep it")
    expect(await statusOf()).toBe("confirmed")

    await press("Cancel Mon, Jan 11")
    await press("Cancel booking")
    await waitFor(async () => expect((await rowsOf("Your dates"))[0]?.[2]).toBe("Cancelled"))
    expect(await statusOf()).toBe("cancelled")
  })

  it("cancels one week and keeps the others", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), recurrenceCount: 3, ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await openPage(studio, `/book/hollis-street/bookings/${booking.id}`, "robin")

    await press("Cancel Mon, Jan 18")
    await press("Cancel booking")

    await waitFor(async () =>
      expect((await rowsOf("Your dates")).map(([day, , status]) => [day, status])).toEqual([
        ["Mon, Jan 11", "Booked"],
        ["Mon, Jan 18", "Cancelled"],
        ["Mon, Jan 25", "Booked"]
      ])
    )
  })

  it("moves the lesson to the time its host asked for", async () => {
    const { studio, address, bookingId, eventId } = await withLesson()
    await studio.scheduling.requestReschedule(
      {
        bookingId,
        eventId,
        answer: "maybe",
        comment: "I’m at a rehearsal.",
        proposedTime: { startTime: at("2027-01-12T14:15") }
      },
      studio.as("ada")
    )
    await openPage(studio, address, null)

    expect(await screen.findByText("Ada would like to move Mon, Jan 11")).toBeTruthy()
    await press("Move to Tue, Jan 12, 2:15 PM")

    await waitFor(async () =>
      expect((await rowsOf("Your dates"))[0]?.slice(0, 2)).toEqual(["Tue, Jan 12", "2:15 to 3:00 PM"])
    )
  })

  it("takes a seat that opened up, and the class’s files come with it", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ capacity: 1 })
    await studio.addFile(seriesId, "Chords.pdf")
    const eventId = dates[0]!
    const [kofi] = await signUp(studio, eventId, "Kofi Mensah")
    const { booking } = await studio.scheduling.book(
      { eventId, ...guestCalled("Robin Vale"), waitlist: true },
      studio.as("robin")
    )
    await studio.scheduling.cancelBooking({ bookingId: kofi!.bookingId }, studio.as("grace"))
    await openPage(studio, `/book/hollis-street/bookings/${booking.id}`, "robin")

    expect(await screen.findByText("A seat is yours if you want it: Tuesday, January 12")).toBeTruthy()
    expect(screen.queryByText("Chords.pdf")).toBeNull()
    await press("Take the seat")

    await waitFor(async () => expect((await rowsOf("Your dates"))[0]?.[2]).toBe("Booked"))
    expect(await screen.findByText("Chords.pdf")).toBeTruthy()
  })

  it("shows nothing to someone without the link", async () => {
    const { studio, bookingId } = await withLesson()
    await openPage(studio, `/book/hollis-street/bookings/${bookingId}`, null)
    expect(await screen.findByText("There’s nothing here")).toBeTruthy()
    expect(document.body.textContent).not.toContain("Piano lesson")
  })
})

/** Each of a guest's dates with its status. */
const statuses = async () => (await rowsOf("Your dates")).map(([day, , status]) => [day, status])

describe("a guest’s weekly lesson", () => {
  async function withWeeks(recurrenceCount: number) {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", { recurrenceCount }, "robin")
    return { studio, address: `/book/hollis-street/bookings/${booking.id}` }
  }

  it("folds away the weeks that are over, but for the last", async () => {
    const { studio, address } = await withWeeks(5)
    await studio.goTo("2027-01-26T09:00")
    await openPage(studio, address, "robin")
    expect(await statuses()).toEqual([
      ["Mon, Jan 25", "Done"],
      ["Mon, Feb 1", "Booked"],
      ["Mon, Feb 8", "Booked"]
    ])
    await press("Show 2 earlier dates")
    expect((await statuses()).map(([day]) => day)).toEqual([
      "Mon, Jan 11",
      "Mon, Jan 18",
      "Mon, Jan 25",
      "Mon, Feb 1",
      "Mon, Feb 8"
    ])
  })

  it("can be cancelled for every week that’s left, and what’s over stays", async () => {
    const { studio, address } = await withWeeks(3)
    await studio.goTo("2027-01-12T09:00")
    await openPage(studio, address, "robin")
    await press("Cancel every date that’s left")
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Cancel every date that’s left?")
    await press("Cancel booking")
    await waitFor(async () =>
      expect(await statuses()).toEqual([
        ["Mon, Jan 11", "Done"],
        ["Mon, Jan 18", "Cancelled"],
        ["Mon, Jan 25", "Cancelled"]
      ])
    )
    expect(screen.queryByRole("button", { name: /^Cancel/ })).toBeNull()
  })
})

describe("what a host asks of a guest", () => {
  it("can stay as it was", async () => {
    const { studio, address, bookingId, eventId } = await withLesson()
    await studio.scheduling.requestReschedule({ bookingId, eventId, answer: "maybe" }, studio.as("ada"))
    await openPage(studio, address, null)
    expect(await screen.findByText("It stays where it is until you answer.")).toBeTruthy()
    expect(await statuses()).toEqual([["Mon, Jan 11", "Ada asked to move"]])
    await press("Keep Mon, Jan 11")
    await waitFor(async () => expect(await statuses()).toEqual([["Mon, Jan 11", "Booked"]]))
    expect(screen.queryByText("Ada would like to move Mon, Jan 11")).toBeNull()
  })

  it("can move to a time the guest picks, when the host can’t make it", async () => {
    const { studio, address, bookingId, eventId } = await withLesson()
    await studio.scheduling.requestReschedule({ bookingId, eventId, answer: "no" }, studio.as("ada"))
    await openPage(studio, address, null)
    expect(await screen.findByText("Pick a time that suits you.")).toBeTruthy()
    // Ada can't be there, so there's nothing to keep.
    expect(screen.queryByRole("button", { name: "Keep Mon, Jan 11" })).toBeNull()
    await press("Pick another time")
    await screen.findByRole("dialog", { name: "Move Monday, January 11" })
    await press(/January 13/)
    await press("9:00 AM")
    await press("Move to Wed, Jan 13, 9:00 AM")
    await waitFor(async () => expect(await statuses()).toEqual([["Wed, Jan 13", "Booked"]]))
  })

  it("says why a time can’t be moved to, and leaves the dialog open", async () => {
    const { studio, address } = await withLesson()
    await openPage(studio, address, null)
    await press("Move Mon, Jan 11")
    expect(await screen.findByRole("button", { name: "Pick a time first" })).toHaveProperty("disabled", true)
    await press("11:15 AM")
    refuse("The calendar is down.", ({ method }) => method !== "GET")
    await press("Move to Mon, Jan 11, 11:15 AM")
    const dialog = screen.getByRole("dialog", { name: "Move Monday, January 11" })
    expect((await within(dialog).findByRole("alert")).textContent).toBe("The calendar is down.")
    await click(within(dialog).getAllByRole("button", { name: "Close" })[0]!)
    await waitFor(async () => expect((await rowsOf("Your dates"))[0]?.[1]).toBe("9:45 to 10:30 AM"))
  })

  it("shows a request that the host said no to", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ requiresConfirmation: true })
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", {}, "robin")
    await studio.scheduling.answerRequest(
      { bookingId: booking.id, requestId: booking.requestId!, status: "declined" },
      studio.as("ada")
    )
    await openPage(studio, `/book/hollis-street/bookings/${booking.id}`, "robin")
    expect(await statuses()).toEqual([["Mon, Jan 11", "Declined"]])
  })
})

describe("a guest’s class", () => {
  async function withClass(settings: Parameters<Awaited<ReturnType<typeof openStudio>>["addClass"]>[0] = {}) {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass(settings)
    const isWhole = settings.bookedAsWhole === true
    const robin = async () => {
      const { booking } = await studio.scheduling.book(
        { ...(isWhole ? { seriesId } : { eventId: dates[0]! }), ...guestCalled("Robin Vale"), waitlist: true },
        studio.as("robin")
      )
      return `/book/hollis-street/bookings/${booking.id}`
    }
    return { studio, seriesId, dates, robin }
  }

  it("moves to another of its dates with a seat", async () => {
    const { studio, dates, robin } = await withClass({ capacity: 1, waitlist: null })
    await studio.scheduling.book({ eventId: dates[1]!, ...guestCalled("Kofi Mensah") }, studio.as(null))
    await openPage(studio, await robin(), "robin")
    await press("Move Tue, Jan 12")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    // The 19th is full, and they're on the 12th.
    await within(dialog).findAllByRole("radio")
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent)
    ).toEqual(["Tue, Jan 266:00 to 7:30 PM1 seat left", "Tue, Feb 26:00 to 7:30 PM1 seat left"])
    expect(screen.getByRole("button", { name: "Pick a date first" })).toHaveProperty("disabled", true)
    await choose(/Jan 26/)
    await press("Move to Tue, Jan 26, 6:00 PM")
    await waitFor(async () => expect(await statuses()).toEqual([["Tue, Jan 26", "Booked"]]))
  })

  it("isn’t offered the date it’s on, also not to someone who opens the link in their email", async () => {
    const { studio, dates } = await withClass()
    const [robin] = await signUp(studio, dates[0]!, "Robin Vale")
    await openPage(studio, `/book/hollis-street/bookings/${robin!.bookingId}#key=${robin!.key}`, null)
    await press("Move Tue, Jan 12")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    await within(dialog).findByText("Tue, Jan 19")
    expect(within(dialog).queryByText("Tue, Jan 12")).toBeNull()
  })

  it("stays where it is when no other date has a seat", async () => {
    const { studio, robin } = await withClass({ recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1" })
    await openPage(studio, await robin(), "robin")
    await press("Move Tue, Jan 12")
    expect(await screen.findByText("No other date has a seat right now.")).toBeTruthy()
  })

  it("lets someone miss a date of the whole class, and come after all", async () => {
    const { studio, dates, robin } = await withClass({ bookedAsWhole: true })
    await openPage(studio, await robin(), "robin")
    const answerFor = async () => {
      const { attendees } = await studio.scheduling.listAttendees({ eventId: dates[1]! }, studio.as("grace"))
      return attendees[0]?.answer
    }
    await press("Can’t make it on Tue, Jan 19")
    await waitFor(async () => expect((await statuses())[1]).toEqual(["Tue, Jan 19", "You can’t make it"]))
    expect(await answerFor()).toBe("no")
    await press("I can make it on Tue, Jan 19")
    await waitFor(async () => expect((await statuses())[1]).toEqual(["Tue, Jan 19", "Booked"]))
    expect(await answerFor()).toBe("yes")
  })

  it("can be left as a whole", async () => {
    const { studio, robin } = await withClass({ bookedAsWhole: true })
    await openPage(studio, await robin(), "robin")
    await press("Leave the class")
    await press("Cancel booking")
    await waitFor(async () =>
      expect((await statuses()).map(([, status]) => status)).toEqual(Array(4).fill("Cancelled"))
    )
  })

  it("lets someone leave its waitlist, for all of it or for a date", async () => {
    const { studio, seriesId, robin } = await withClass({ bookedAsWhole: true, capacity: 1 })
    await studio.scheduling.book({ seriesId, ...guestCalled("Kofi Mensah") }, studio.as(null))
    await openPage(studio, await robin(), "robin")
    expect((await statuses())[0]).toEqual(["Tue, Jan 12", expect.stringMatching(/waitlist/i)])
    await press("Leave the waitlist")
    expect((await screen.findByRole("alertdialog")).textContent).toContain("You lose your place in line.")
    await press("Leave waitlist")
    await waitFor(async () => expect((await statuses())[0]).toEqual(["Tue, Jan 12", "Cancelled"]))

    const byDate = await withClass({ capacity: 1 })
    await signUp(byDate.studio, byDate.dates[0]!, "Kofi Mensah")
    await openPage(byDate.studio, await byDate.robin(), "robin")
    expect(await statuses()).toEqual([["Tue, Jan 12", "Waitlist, number 1"]])
    await press("Leave the waitlist for Tue, Jan 12")
    await press("Leave waitlist")
    await waitFor(async () => expect(await statuses()).toEqual([["Tue, Jan 12", "Cancelled"]]))
  })

  it("takes a held seat for every date of the whole class", async () => {
    const { studio, seriesId, robin } = await withClass({ bookedAsWhole: true, capacity: 1 })
    const { booking } = await studio.scheduling.book({ seriesId, ...guestCalled("Kofi Mensah") }, studio.as(null))
    const address = await robin()
    await studio.scheduling.cancelBooking({ bookingId: booking.id }, studio.as("grace"))
    await openPage(studio, address, "robin")
    // One seat is held, so it’s asked about once.
    expect(await screen.findAllByText("A seat is yours if you want it: Beginner guitar")).toHaveLength(1)
    await press("Take the seat")
    await waitFor(async () => expect((await statuses()).map(([, status]) => status)).toEqual(Array(4).fill("Booked")))
  })

  it("gives a held seat to the next person when someone doesn’t want it", async () => {
    const { studio, dates, robin } = await withClass({ capacity: 1 })
    const eventId = dates[0]!
    const [kofi] = await signUp(studio, eventId, "Kofi Mensah")
    const address = await robin()
    const [sam] = await signUp(studio, eventId, "Sam Okafor")
    await studio.scheduling.cancelBooking({ bookingId: kofi!.bookingId }, studio.as("grace"))
    await openPage(studio, address, "robin")
    expect(await screen.findByText("Take it by 9:00 AM, or it goes to the next person.")).toBeTruthy()
    await press("No, thanks")
    await waitFor(() => expect(screen.queryByRole("button", { name: "No, thanks" })).toBeNull())
    const { booking } = await studio.scheduling.getBooking({ bookingId: sam!.bookingId }, studio.as("grace"))
    expect(booking.status).toBe("offered")
  })
})
