import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press, rowsOf } from "../../test/page"
import { at, guestCalled, openStudio, stopTheClock } from "../../test/studio"

stopTheClock()

const datesIn = async () =>
  within(await screen.findByRole("list", { name: "Dates" }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent)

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

    click(await screen.findByRole("link", { name: "Robin Vale" }))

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
    click(within(question).getByRole("button", { name: "Cancel booking" }))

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

    click(screen.getByRole("link", { name: "Kofi Mensah" }))
    expect(await datesIn()).toEqual(["Tue, Jan 12Confirmed"])
    expect(screen.queryByRole("button", { name: "Cancel booking" })).toBeNull()
    await press("Close")
    click(await screen.findByRole("link", { name: "Julia Robinson" }))
    expect(await screen.findByRole("button", { name: "Cancel booking" })).toBeTruthy()
  })
})
