import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { openPage, press, rowsOf } from "../../test/page"
import { at, guestCalled, openStudio, signUp, stopTheClock } from "../../test/studio"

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
