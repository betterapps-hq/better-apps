import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, pickFrom, press, rowsOf, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio } from "../../test/studio"
import { allow, refuse } from "../../test/visit"

stopTheClock()

const datesIn = async () =>
  within(await screen.findByRole("list", { name: "Dates" }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent)

/** Presses a button in the question that's open, whose title is given. */
const answer = async (question: string, button: string) =>
  await click(within(await screen.findByRole("alertdialog", { name: question })).getByRole("button", { name: button }))

const guests = async () => (await rowsOf("Bookings")).map(([guest]) => guest)

describe("a host's bookings", () => {
  it("confirms a request", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ requiresConfirmation: true })
    await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await studio.readEmails()
    await openPage(studio, "/bookings?tab=to-confirm", "ada")

    await press("Confirm Robin Vale")

    await screen.findByText("No requests waiting for you.")
    expect((await studio.readEmails()).map(({ to, subject }) => [to, subject])).toEqual([
      ["robin@example.com", "You’re booked: Piano lesson"]
    ])
  })

  it("says which have other dates", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", { recurrenceCount: 3 })
    await studio.bookLesson(id, "Kofi Mensah", "2027-01-12T09:45", { recurrenceCount: 1 })
    await openPage(studio, "/bookings", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    expect((await rowsOf("Bookings")).map(([guest, , when]) => [guest, when])).toEqual([
      ["Robin Vale", "Mon, Jan 11, 9:45 AM, and other dates"],
      ["Kofi Mensah", "Tue, Jan 12, 9:45 AM"]
    ])
  })

  it("says when a date is at another time than the others", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    const { booking, events } = await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), recurrenceCount: 3, ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await studio.scheduling.rescheduleBooking(
      { bookingId: booking.id, eventId: events[1]!.id, startTime: at("2027-01-18T14:15") },
      studio.as("robin")
    )
    await openPage(studio, "/bookings", "ada")

    await click(await screen.findByRole("link", { name: "Robin Vale" }))

    expect(await datesIn()).toEqual(["Mon, Jan 11Confirmed", "Mon, Jan 18, 2:15 PMConfirmed", "Mon, Jan 25Confirmed"])
  })

  it("asks a guest to move, and leaves the lesson where it is until they answer", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await studio.readEmails()
    await openPage(studio, `/bookings?booking=${booking.id}`, "ada")

    await press("Ask to move")
    await press("11:15 AM")
    await press("Ask for Mon, Jan 11, 11:15 AM")

    expect(await screen.findByText("Waiting for Robin")).toBeTruthy()
    const { events } = await studio.scheduling.getBooking({ bookingId: booking.id }, studio.as("ada"))
    expect(events[0]?.startTime).toEqual(at("2027-01-11T09:45"))
    const [email, ...others] = await studio.readEmails()
    expect(email?.subject).toBe("Can we move this? Piano lesson")
    expect(email?.lines).toContain("It stays where it is until you answer.")
    expect(others).toEqual([])
  })

  it("cancels a lesson from its sheet", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    const { booking } = await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await openPage(studio, `/bookings?booking=${booking.id}`, "ada")

    await press("Cancel booking")
    const question = await screen.findByRole("alertdialog", { name: "Cancel Mon, Jan 11?" })
    await click(within(question).getByRole("button", { name: "Cancel booking" }))

    await waitFor(async () => expect(await datesIn()).toEqual(["Mon, Jan 11Cancelled"]))
  })

  it("sends a visitor to sign in, and back here after", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/bookings", null)
    await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"))
    expect(router.state.location.search).toEqual({ redirect: "/bookings" })
  })

  it("shows every booking to someone who only teaches, and lets them change their own", async () => {
    const studio = await openStudio()
    const piano = await studio.addLesson()
    const drums = await studio.addLesson({ title: "Drum lesson" }, "omar")
    for (const [{ id: eventTypeId }, name, startTime] of [
      [piano, "Kofi Mensah", at("2027-01-12T09:45")],
      [drums, "Julia Robinson", at("2027-01-11T09:45")]
    ] as const) {
      await studio.scheduling.book({ eventTypeId, startTime, ...guestCalled(name) }, studio.as(null))
    }
    await openPage(studio, "/bookings", "omar")
    await screen.findByRole("link", { name: "Julia Robinson" })
    expect((await rowsOf("Bookings")).map(([, title]) => title)).toEqual(["Drum lesson", "Piano lesson"])

    await click(screen.getByRole("link", { name: "Kofi Mensah" }))
    expect(await datesIn()).toEqual(["Tue, Jan 12Confirmed"])
    expect(screen.queryByRole("button", { name: "Cancel booking" })).toBeNull()
    await press("Close")
    await click(await screen.findByRole("link", { name: "Julia Robinson" }))
    expect(await screen.findByRole("button", { name: "Cancel booking" })).toBeTruthy()
  })
})

describe("a request", () => {
  async function openRequest() {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ requiresConfirmation: true })
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45")
    await studio.readEmails()
    const statusOf = async () =>
      (await studio.scheduling.getBooking({ bookingId: booking.id }, studio.as("ada"))).booking.status
    return { studio, bookingId: booking.id, statusOf }
  }

  it("is counted on its tab, and declined once that’s confirmed", async () => {
    const { studio, statusOf } = await openRequest()
    await openPage(studio, "/bookings", "ada")
    await click(await screen.findByRole("tab", { name: /To confirm\s*1/ }))
    await screen.findByRole("tab", { name: /To confirm/, selected: true })

    await press("Decline Robin Vale")
    await answer("Decline Robin Vale?", "Not now")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await statusOf()).toBe("pending")

    await press("Decline Robin Vale")
    await answer("Decline Robin Vale?", "Decline")
    await screen.findByText("No requests waiting for you.")
    expect(screen.getByRole("tab", { name: "To confirm" })).toBeTruthy()
    expect(await statusOf()).toBe("declined")
    expect(await studio.readEmails()).toMatchObject([{ to: "robin@example.com" }])

    await click(screen.getByRole("tab", { name: "Cancelled" }))
    await waitFor(async () => expect((await rowsOf("Bookings"))[0]?.at(-1)).toContain("Declined"))
  })

  it.each([
    { button: "Confirm", status: "confirmed", label: "Confirmed" },
    { button: "Decline", status: "declined", label: "Declined" }
  ])("is answered from beside the page: $button", async ({ button, status, label }) => {
    const { studio, bookingId, statusOf } = await openRequest()
    await openPage(studio, `/bookings?booking=${bookingId}`, "ada")
    await press(button)
    if (button === "Decline") {
      await answer("Decline Robin Vale?", "Decline")
    }
    await waitFor(async () => expect(await datesIn()).toEqual([`Mon, Jan 11${label}`]))
    expect(await statusOf()).toBe(status)
  })
})

describe("finding a booking", () => {
  /** Lessons with two hosts, of which one came from a link, one is over and one is cancelled. */
  async function withLessons() {
    const studio = await openStudio()
    const { id: piano } = await studio.addLesson()
    const { id: drums } = await studio.addLesson({ title: "Drum lesson" }, "omar")
    await studio.bookLesson(piano, "Sam Okafor", "2027-01-05T09:45")
    await studio.bookLesson(piano, "Kofi Mensah", "2027-01-12T09:45", { additionalFields: { via: "guitar" } })
    await studio.bookLesson(drums, "Julia Robinson", "2027-01-13T09:45")
    const { booking } = await studio.bookLesson(piano, "Ines Duarte", "2027-01-14T09:45")
    await studio.scheduling.cancelBooking({ bookingId: booking.id }, studio.as("ada"))
    await studio.goTo("2027-01-06T08:00")
    return studio
  }

  it("keeps what’s ahead, what’s over and what’s cancelled apart", async () => {
    await openPage(await withLessons(), "/bookings", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    expect(await guests()).toEqual(["Kofi Mensah", "Julia Robinson"])

    await click(screen.getByRole("tab", { name: "Past" }))
    await waitFor(async () => expect(await guests()).toEqual(["Sam Okafor"]))
    await click(screen.getByRole("tab", { name: "Cancelled" }))
    await waitFor(async () => expect(await guests()).toEqual(["Ines Duarte"]))
    await click(screen.getByRole("tab", { name: "Upcoming" }))
    await waitFor(async () => expect(await guests()).toEqual(["Kofi Mensah", "Julia Robinson"]))
  })

  it("searches by name or email, from the box or the address", async () => {
    const studio = await withLessons()
    const router = await openPage(studio, "/bookings", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    await type("Search people", "julia@")
    await waitFor(async () => expect(await guests()).toEqual(["Julia Robinson"]))
    expect(router.state.location.search).toEqual({ q: "julia@" })

    await type("Search people", "nobody")
    expect(await screen.findByText("Nobody matches. Try fewer filters.")).toBeTruthy()
    await type("Search people", "")
    await waitFor(async () => expect(await guests()).toHaveLength(2))

    await openPage(studio, "/bookings?q=kofi", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    expect(await guests()).toEqual(["Kofi Mensah"])
    expect(screen.getByLabelText<HTMLInputElement>("Search people").value).toBe("kofi")
  })

  it("narrows it to an event type or a host, and back", async () => {
    await openPage(await withLessons(), "/bookings", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    await pickFrom("Filter by event type", "Drum lesson")
    await waitFor(async () => expect(await guests()).toEqual(["Julia Robinson"]))
    await pickFrom("Event type: Drum lesson", "All event types")
    await waitFor(async () => expect(await guests()).toHaveLength(2))

    await pickFrom("Filter by host", "Ada Lovelace")
    await waitFor(async () => expect(await guests()).toEqual(["Kofi Mensah"]))
    await pickFrom("Host: Ada Lovelace", "All hosts")
    await waitFor(async () => expect(await guests()).toHaveLength(2))
  })

  it("shows what came from a link, and then everything again", async () => {
    await openPage(await withLessons(), "/bookings?via=guitar", "ada")
    await screen.findByRole("link", { name: "Kofi Mensah" })
    expect(await guests()).toEqual(["Kofi Mensah"])
    await press(/From \/s\/guitar/)
    await waitFor(async () => expect(await guests()).toEqual(["Kofi Mensah", "Julia Robinson"]))
  })

  it("shows fifty at a time", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ durationMinutes: 15 })
    for (let index = 0; index < 51; index++) {
      // Fourteen in a morning.
      const [day, quarter] = [5 + Math.floor(index / 14), index % 14]
      const time = `${String(9 + Math.floor(quarter / 4)).padStart(2, "0")}:${String((quarter % 4) * 15).padStart(2, "0")}`
      await studio.bookLesson(id, `Guest ${index + 1}`, `2027-01-0${day}T${time}`)
    }
    await openPage(studio, "/bookings", "ada")
    await screen.findByRole("link", { name: "Guest 50" })
    expect(await guests()).toHaveLength(50)
    await press("Show more")
    await screen.findByRole("link", { name: "Guest 51" })
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
  })
})

describe("what a host does with a booking", () => {
  /** Robin's three weeks, booked in Lisbon. */
  async function withWeeks() {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6, location: "Studio 2" })
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", {
      recurrenceCount: 3,
      timeZone: "America/New_York"
    })
    await studio.readEmails()
    return { studio, bookingId: booking.id }
  }

  it("opens it from its menu, with where it is and when that is for the guest", async () => {
    const { studio } = await withWeeks()
    await openPage(studio, "/bookings", "ada")
    await pickFrom("More for Robin Vale", "Open")
    expect(await screen.findByText(/3 dates, 9:45 to 10:30 AM\. Studio 2/)).toBeTruthy()
    expect(screen.getByText("4:45 AM for Robin, in America/New York")).toBeTruthy()
  })

  it("copies the link that opens it for the guest", async () => {
    const { studio, bookingId } = await withWeeks()
    await openPage(studio, "/bookings", "ada")
    await pickFrom("More for Robin Vale", "Copy guest link")
    await screen.findByText("Robin’s link copied")
    const link = new URL(await navigator.clipboard.readText())
    expect(link.pathname).toBe(`/book/hollis-street/bookings/${bookingId}`)

    await openPage(studio, `${link.pathname}${link.hash}`, null)
    expect(await screen.findByRole("heading", { name: "Piano lesson" })).toBeTruthy()
  })

  it("cancels every date from its menu", async () => {
    const { studio } = await withWeeks()
    await openPage(studio, "/bookings", "ada")
    await pickFrom("More for Robin Vale", "Cancel booking")
    await answer("Cancel every date that’s left for Robin Vale?", "Cancel booking")
    expect(await screen.findByText(/Nothing booked yet/)).toBeTruthy()
    expect(await studio.readEmails()).toMatchObject([{ to: "robin@example.com", subject: "Cancelled: Piano lesson" }])
  })

  it("cancels one date and keeps the others", async () => {
    const { studio, bookingId } = await withWeeks()
    await openPage(studio, `/bookings?booking=${bookingId}`, "ada")
    await pickFrom("More for Mon, Jan 18", "Cancel this date")
    await answer("Cancel Mon, Jan 18?", "Cancel booking")
    await waitFor(async () =>
      expect(await datesIn()).toEqual(["Mon, Jan 11Confirmed", "Mon, Jan 18Cancelled", "Mon, Jan 25Confirmed"])
    )
  })

  it("asks to move the date it’s asked from, and can change its mind", async () => {
    const { studio, bookingId } = await withWeeks()
    await openPage(studio, `/bookings?booking=${bookingId}`, "ada")
    await pickFrom("More for Mon, Jan 18", "Ask to move")
    const dialog = await screen.findByRole("dialog", { name: "Move Mon, Jan 18" })
    await click(within(dialog).getAllByRole("button", { name: "Close" })[0]!)
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Move Mon, Jan 18" })).toBeNull())
    expect(await datesIn()).toEqual(["Mon, Jan 11Confirmed", "Mon, Jan 18Confirmed", "Mon, Jan 25Confirmed"])

    await pickFrom("More for Mon, Jan 18", "Ask to move")
    await press("2:15 PM")
    await type("Say why", "I’m at a rehearsal.")
    await press("Ask for Mon, Jan 18, 2:15 PM")
    await screen.findByText("Waiting for Robin")
    expect(await datesIn()).toEqual(["Mon, Jan 11Confirmed", "Mon, Jan 18Asked to move", "Mon, Jan 25Confirmed"])
    const [email] = await studio.readEmails()
    expect(email?.lines.join("\n")).toContain("I’m at a rehearsal.")
  })

  it("says why a change was refused, and leaves the booking alone", async () => {
    const { studio, bookingId } = await withWeeks()
    await openPage(studio, `/bookings?booking=${bookingId}`, "ada")
    await screen.findByRole("list", { name: "Dates" })
    refuse("The calendar is down.", ({ method }) => method !== "GET")
    await press("Cancel booking")
    await answer("Cancel every date that’s left?", "Cancel booking")
    expect(await screen.findByText("The calendar is down.")).toBeTruthy()
    allow()
    const { booking } = await studio.scheduling.getBooking({ bookingId }, studio.as("ada"))
    expect(booking.status).toBe("confirmed")
  })
})
