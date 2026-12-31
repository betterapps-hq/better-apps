import { screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio, signUp } from "../../test/studio"

stopTheClock()

/** A studio with a lesson and a class, and someone booked on each. */
async function withBookings() {
  const studio = await openStudio()
  const { id: lessonId } = await studio.addLesson()
  const { seriesId, dates } = await studio.addClass()
  await signUp(studio, dates[0]!, "Kofi Mensah")
  const { booking } = await studio.scheduling.book(
    { eventTypeId: lessonId, startTime: at("2027-01-05T09:45"), ...guestCalled("Robin Vale") },
    studio.as("robin")
  )
  return { studio, lessonId, seriesId, dateId: dates[0]!, bookingId: booking.id }
}

type Ids = Awaited<ReturnType<typeof withBookings>>

describe("every page", () => {
  it.each<[path: string | ((ids: Ids) => string), heading: string]>([
    ["/", "Calendar"],
    ["/bookings", "Bookings"],
    ["/event-types", "Event types"],
    ["/event-types/new", "New event type"],
    [({ lessonId }) => `/event-types/${lessonId}`, "Piano lesson"],
    ["/classes/new", "New class"],
    [({ seriesId }) => `/classes/${seriesId}`, "Beginner guitar"],
    [({ seriesId }) => `/classes/${seriesId}/edit`, "Edit Beginner guitar"],
    [({ seriesId, dateId }) => `/classes/${seriesId}/check-in/${dateId}`, "Beginner guitar"],
    ["/availability", "Availability"],
    ["/locations", "Locations"],
    ["/locations/new", "New location"],
    ["/links", "Links"],
    ["/domains", "Domains"]
  ])("opens for a host: %s", async (path, heading) => {
    const ids = await withBookings()
    await openPage(ids.studio, typeof path === "string" ? path : path(ids), "ada")
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each<[path: string | ((ids: Ids) => string), heading: string]>([
    ["/book/hollis-street", "Book a lesson or join a class"],
    ["/book/hollis-street/piano-lesson", "Piano lesson"],
    ["/book/hollis-street/beginner-guitar", "Beginner guitar"],
    ["/book/hollis-street/bookings", "Your bookings"],
    [({ bookingId }) => `/book/hollis-street/bookings/${bookingId}`, "Piano lesson"]
  ])("opens for a guest: %s", async (path, heading) => {
    const ids = await withBookings()
    await openPage(ids.studio, typeof path === "string" ? path : path(ids), "robin")
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("the calendar", () => {
  it("has the week’s lessons and classes, and opens a booking", async () => {
    const { studio } = await withBookings()
    await openPage(studio, "/", "ada")
    await click(await screen.findByRole("link", { name: /Piano lesson/ }))
    expect(await screen.findByText("robin@example.com")).toBeTruthy()

    await press("Close")
    await click(await screen.findByRole("button", { name: "Next week" }))
    expect(await screen.findByRole("link", { name: /Beginner guitar/ })).toBeTruthy()
    expect(screen.queryByRole("link", { name: /Piano lesson/ })).toBeNull()
  })
})
