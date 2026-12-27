import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { openPage, press } from "../../test/page"
import { openStudio, stopTheClock } from "../../test/studio"
import { allow, refusal } from "../../test/visit"

stopTheClock()

/** Every page that loads something, with who opens it, where, and words that are there once it has. */
const pages = [
  ["the calendar", "ada", () => "/", /Robin Vale|Beginner guitar/],
  ["the bookings", "ada", () => "/bookings", /Robin Vale/],
  ["the event types", "ada", () => "/event-types", /Piano lesson/],
  ["an event type", "ada", ({ eventTypeId }) => `/event-types/${eventTypeId}`, /How long|Length/],
  ["someone’s hours", "ada", () => "/availability", /Working hours|Weekly hours/],
  ["the links", "ada", () => "/links", /Spring poster/],
  ["the domains", "ada", () => "/domains", /lessons\.example\.com/],
  ["a class", "grace", ({ seriesId }) => `/classes/${seriesId}`, /Tuesday, January 12/],
  ["a class to change", "grace", ({ seriesId }) => `/classes/${seriesId}/edit`, /Save changes/],
  ["checking people in", "grace", ({ seriesId, eventId }) => `/classes/${seriesId}/check-in/${eventId}`, /6:00 PM/],
  ["the free times", null, () => "/book/hollis-street/piano-lesson", /9:45 AM/],
  ["the dates of a class", null, () => "/book/hollis-street/beginner-guitar", /Tue, Jan 12/],
  ["what someone booked", "robin", () => "/book/hollis-street/bookings", /Coming up/],
  ["a booking", "robin", ({ bookingId }) => `/book/hollis-street/bookings/${bookingId}`, /9:45 to 10:30 AM/]
] as const satisfies readonly [string, unknown, (ids: Ids) => string, RegExp][]

interface Ids {
  eventTypeId: string
  seriesId: string
  eventId: string
  bookingId: string
}

async function openFullStudio() {
  const studio = await openStudio()
  const { id: eventTypeId } = await studio.addLesson()
  const { seriesId, dates } = await studio.addClass()
  const { booking } = await studio.bookLesson(eventTypeId, "Robin Vale", "2027-01-05T09:45", {}, "robin")
  await studio.app.api.domains.add({ kind: "custom", hostname: "lessons.example.com" }, studio.as("ada"))
  await studio.app.api.shortLinks.create(
    {
      target: { subjectType: schedulingSubjectTypes.series, subjectId: seriesId },
      owner: "org",
      metadata: { sharedOn: "Spring poster" }
    },
    studio.as("ada")
  )
  return { studio, ids: { eventTypeId, seriesId, eventId: dates[0]!, bookingId: booking.id } }
}

describe("when something doesn’t load", () => {
  it.each(pages)("%s says so, and loads on another try", async (_, who, pathOf, words) => {
    const { studio, ids } = await openFullStudio()
    await openPage(studio, pathOf(ids), who, {
      answerFirst: refusal("The calendar is down.", ({ url }) => url.includes("/api/") && !url.includes("/api/auth"))
    })
    expect((await screen.findAllByText("The calendar is down.")).length).toBeGreaterThan(0)
    expect(document.querySelector("main")?.textContent ?? document.body.textContent).not.toMatch(words)

    allow()
    // Each part that didn't load has its own button.
    for (const button of screen.getAllByRole("button", { name: "Try again" })) {
      button.click()
    }
    await waitFor(() => expect(document.body.textContent).toMatch(words))
    await waitFor(() => expect(screen.queryByText("The calendar is down.")).toBeNull())
  })

  it("a page that needs the server first says so too", async () => {
    // The app logs it as well.
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { studio } = await openFullStudio()
    await openPage(studio, "/bookings", "ada", { answerFirst: refusal("The server is down.") })
    expect(await screen.findByText("This page didn’t load")).toBeTruthy()
    expect(logged).toHaveBeenCalled()
    allow()
    await press("Try again")
    expect(await screen.findByText(/Robin Vale/)).toBeTruthy()
    logged.mockRestore()
  })
})
