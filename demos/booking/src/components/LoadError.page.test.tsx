import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vite-plus/test"
import { click, openPage, press } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio, signUp, type UserId } from "../../test/studio"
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
  classBookingId: string
}

async function openFullStudio() {
  const studio = await openStudio()
  const { id: eventTypeId } = await studio.addLesson()
  const { seriesId, dates } = await studio.addClass({ capacity: 1 })
  await signUp(studio, dates[0]!, "Kofi Mensah")
  await signUp(studio, dates[0]!, "Sam Okafor")
  const { booking } = await studio.bookLesson(eventTypeId, "Robin Vale", "2027-01-05T09:45", {}, "robin")
  const { booking: inClass } = await studio.scheduling.book(
    { eventId: dates[1]!, ...guestCalled("Robin Vale") },
    studio.as("robin")
  )
  await studio.app.api.domains.add({ kind: "custom", hostname: "lessons.example.com" }, studio.as("ada"))
  await studio.app.api.shortLinks.create(
    {
      target: { subjectType: schedulingSubjectTypes.series, subjectId: seriesId },
      owner: "org",
      metadata: { sharedOn: "Spring poster" }
    },
    studio.as("ada")
  )
  return {
    studio,
    ids: { eventTypeId, seriesId, eventId: dates[0]!, bookingId: booking.id, classBookingId: inClass.id }
  }
}

/** Parts of a page that load by themselves, with the requests they make, what's pressed to see them, and their words. */
const parts = [
  ["the dates of a class", "grace", ({ seriesId }) => `/classes/${seriesId}`, /\/events$/, [], /Tue, Jan 19/],
  ["the open date", "grace", ({ seriesId }) => `/classes/${seriesId}`, /\/events\/[^/]+$/, [], /Tuesday, January 12/],
  ["who’s coming", "grace", ({ seriesId }) => `/classes/${seriesId}`, /\/attendees$/, [/^Coming \d/], /Kofi Mensah/],
  ["who’s waiting", "grace", ({ seriesId }) => `/classes/${seriesId}`, /\/attendees$/, [], /Sam Okafor/],
  ["its files", "grace", ({ seriesId }) => `/classes/${seriesId}`, /\/attachments/, [], /No files yet/],
  [
    "an open booking",
    "ada",
    ({ bookingId }) => `/?booking=${bookingId}`,
    /\/bookings\/[^/]+$/,
    [],
    /robin@example.com/
  ],
  ["what a host can book", "ada", () => "/", /\/event-types$/, ["New"], /Who’s it for|Name/],
  [
    "where a guest’s date can move",
    "robin",
    ({ classBookingId }) => `/book/hollis-street/bookings/${classBookingId}`,
    /\/events$/,
    ["Move Tue, Jan 19"],
    /Jan 26/
  ],
  [
    "when a guest’s lesson can move",
    "robin",
    ({ bookingId }) => `/book/hollis-street/bookings/${bookingId}`,
    /\/availability$/,
    ["Move Tue, Jan 5"],
    /9:00 AM/
  ]
] as const satisfies readonly [string, UserId, (ids: Ids) => string, RegExp, (string | RegExp)[], RegExp][]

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

  it.each(parts)("%s says so, and loads on another try", async (_, who, pathOf, asked, presses, words) => {
    const { studio, ids } = await openFullStudio()
    const answerFirst = refusal("The calendar is down.", ({ url }) => asked.test(new URL(url).pathname))
    await openPage(studio, pathOf(ids), who, { answerFirst })
    for (const name of presses) {
      const isTab = name instanceof RegExp
      await click(await screen.findByRole(isTab ? "tab" : "button", { name }))
      if (isTab) {
        await screen.findByRole("tab", { name, selected: true })
      }
    }
    const alert = (await screen.findAllByRole("alert")).at(-1)!
    expect(alert.textContent).toBe("The calendar is down.Try again")
    expect(document.body.textContent).not.toMatch(words)

    allow()
    await click(within(alert).getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(document.body.textContent).toMatch(words))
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
