import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, follow, openPage, pick, press, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp } from "../../test/studio"

stopTheClock()

/** What a day of the week has on it, each as its words. */
const entriesOn = async (day: string) => {
  const heading = await screen.findByRole("heading", { name: day })
  return within(heading.closest("li")!)
    .queryAllByRole("link")
    .map((link) => [...link.children].map(({ textContent }) => textContent))
}

/** A week with a lesson that's over, one that waits for an answer, and a class. */
async function withWeek() {
  const studio = await openStudio()
  const { id: piano } = await studio.addLesson()
  const { id: audition } = await studio.addLesson({ title: "Audition", requiresConfirmation: true }, "omar")
  const { seriesId, dates } = await studio.addClass({ startTime: "2027-01-05T18:00" })
  await studio.bookLesson(piano, "Robin Vale", "2027-01-04T09:45")
  await studio.bookLesson(audition, "Kofi Mensah", "2027-01-06T09:45")
  await signUp(studio, dates[0]!, "Julia Robinson")
  await studio.goTo("2027-01-04T12:00")
  return { studio, seriesId, dateId: dates[0]! }
}

describe("the calendar", () => {
  it("says which lessons are over or wait for an answer, and how full classes are", async () => {
    const { studio } = await withWeek()
    await openPage(studio, "/", "ada")
    await screen.findByRole("link", { name: /Robin Vale/ })
    expect(await entriesOn("Monday, January 4")).toEqual([["Robin Vale", "Piano lesson", "9:45 to 10:30 AM, over"]])
    expect(await entriesOn("Tuesday, January 5")).toEqual([["Beginner guitar", "1 of 2 coming", "6:00 to 7:30 PM"]])
    expect(await entriesOn("Wednesday, January 6")).toEqual([
      ["Kofi Mensah", "Audition", "9:45 to 10:30 AM, to confirm"]
    ])
    expect(await entriesOn("Thursday, January 7")).toEqual([])
  })

  it("shows one host’s week, and everyone’s again", async () => {
    const { studio } = await withWeek()
    const router = await openPage(studio, "/", "ada")
    await screen.findByRole("link", { name: /Robin Vale/ })
    await pick("Host", "Omar Haddad")
    await waitFor(() => expect(screen.queryByRole("link", { name: /Robin Vale/ })).toBeNull())
    expect(screen.getByRole("link", { name: /Kofi Mensah/ })).toBeTruthy()
    expect(router.state.location.search).toEqual({ host: "omar" })

    await pick("Host", "All hosts")
    expect(await screen.findByRole("link", { name: /Robin Vale/ })).toBeTruthy()
    expect(router.state.location.search).toEqual({})
  })

  it("goes a week back, ahead and to today", async () => {
    const { studio } = await withWeek()
    await openPage(studio, "/?week=2027-01-13", "ada")
    expect(await entriesOn("Tuesday, January 12")).toEqual([["Beginner guitar", "0 of 2 coming", "6:00 to 7:30 PM"]])
    await press("Next week")
    await screen.findByRole("heading", { name: "Monday, January 18" })
    await press("Previous week")
    await screen.findByRole("heading", { name: "Monday, January 11" })
    await press("Today")
    expect(await screen.findByRole("link", { name: /Robin Vale/ })).toBeTruthy()
  })

  it("opens a class on the date that was picked", async () => {
    const { studio, seriesId, dateId } = await withWeek()
    const router = await openPage(studio, "/", "ada")
    await click(await screen.findByRole("link", { name: /Beginner guitar/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}`))
    expect(router.state.location.search).toEqual({ date: dateId })
    expect(await screen.findByRole("heading", { name: "Tuesday, January 5" })).toBeTruthy()
  })
})

describe("the calendar by room", () => {
  /** A lesson and a class in one building, and another that's closed on Tuesday. */
  async function withBuildings() {
    const studio = await openStudio()
    const { locationId: annexId, roomIds } = await studio.addLocation()
    const { locationId: hollisId } = await studio.addLocation({
      name: "Hollis Street",
      address: "18 Hollis Street, London N1 4QT",
      hours: { MO: [["09:00", "17:00"]] },
      rooms: [{ name: "Studio", people: 12 }]
    })
    const { id } = await studio.addLesson({ title: "Drum lesson", resourceIds: [roomIds[1]!] }, "omar")
    const { booking } = await studio.bookLesson(id, "Sam Okafor", "2027-01-05T10:00")
    await studio.addClass({ startTime: "2027-01-05T18:00", resourceIds: [roomIds[0]!] })
    return { studio, annexId, hollisId, bookingId: booking.id }
  }

  /** What each room in a building has. */
  const roomsIn = (building: string) =>
    within(screen.getByRole("region", { name: building }))
      .getAllByRole("heading", { level: 3 })
      .map((heading) => {
        const list = within(heading.closest("li")!).getByRole("list")
        return [heading.textContent, ...within(list).queryAllByRole("link").map(wordsIn)]
      })

  it("has a row for each room, building by building, and opens a booking", async () => {
    const { studio, bookingId } = await withBuildings()
    const router = await openPage(studio, "/?week=2027-01-05", "ada")
    await click(await screen.findByRole("tab", { name: "Rooms" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ view: "rooms", day: "2027-01-05" }))
    await screen.findByRole("link", { name: /Sam Okafor/ })
    expect(roomsIn("The Annex")).toEqual([
      ["Hall", "Beginner guitar0 of 26:00 to 7:30 PM"],
      ["Drum room", "Sam OkaforDrum lesson10:00 to 10:45 AM"]
    ])
    expect(roomsIn("Hollis Street")).toEqual([["Studio"]])
    expect(within(screen.getByRole("region", { name: "Hollis Street" })).getByText("Closed")).toBeTruthy()

    await follow(/Sam Okafor/)
    expect(await screen.findByRole("dialog", { name: /Sam Okafor/ })).toBeTruthy()
    expect(router.state.location.search).toMatchObject({ booking: bookingId })
  })

  it("shows a colleague what a room is taken by, also when they aren’t told where that is", async () => {
    const { studio } = await withBuildings()
    const { events } = await studio.scheduling.listEvents({ orgId: studio.orgId, limit: 100 }, studio.as("omar"))
    expect(events.find(({ title }) => title === "Beginner guitar")).toMatchObject({ resourceIds: [] })
    await openPage(studio, "/?view=rooms&day=2027-01-05", "omar")
    await screen.findByRole("link", { name: /Sam Okafor/ })
    expect(roomsIn("The Annex")[0]).toEqual(["Hall", "Beginner guitar0 of 26:00 to 7:30 PM"])
  })

  it("goes a day back and ahead, and to one building", async () => {
    const { studio, hollisId } = await withBuildings()
    const router = await openPage(studio, "/?view=rooms", "ada")
    expect(await screen.findByText("Monday, January 4, 2027")).toBeTruthy()
    await press("Next day")
    expect(await screen.findByText("Tuesday, January 5, 2027")).toBeTruthy()
    expect(router.state.location.search).toEqual({ view: "rooms", day: "2027-01-05" })
    await press("Previous day")
    // It's today again, so the address doesn't hold on to a date.
    await waitFor(() => expect(router.state.location.search).toEqual({ view: "rooms" }))

    await pick("Location", "Hollis Street")
    await waitFor(() => expect(screen.queryByRole("region", { name: "The Annex" })).toBeNull())
    expect(router.state.location.search).toEqual({ view: "rooms", location: hollisId })
    await pick("Location", "Both locations")
    expect(await screen.findByRole("region", { name: "The Annex" })).toBeTruthy()

    await click(screen.getByRole("tab", { name: "Week" }))
    expect(await screen.findByRole("heading", { name: "Monday, January 4" })).toBeTruthy()
  })

  it("says that a day is still loading, by room and by week", async () => {
    const { studio } = await withBuildings()
    const { promise: held, resolve: letGo } = Promise.withResolvers<void>()
    await openPage(studio, "/?view=rooms&day=2027-01-05", "ada", {
      answerFirst: async (request) => {
        if (new URL(request.url).pathname.endsWith("/scheduling/events")) {
          await held
        }
        return undefined
      }
    })
    const annex = within(await screen.findByRole("region", { name: "The Annex" }))
    expect(annex.getAllByText("Loading")).toHaveLength(2)
    expect(annex.queryByText("Nothing booked")).toBeNull()

    await click(screen.getByRole("tab", { name: "Week" }))
    const monday = (await screen.findByRole("heading", { name: "Monday, January 4" })).closest("li")!
    expect(within(monday).getByText("Loading")).toBeTruthy()

    letGo()
    expect(await within(monday).findByText("Nothing booked")).toBeTruthy()
    expect(screen.queryByText("Loading")).toBeNull()
  })

  it("isn’t there without rooms", async () => {
    await openPage(await openStudio(), "/?view=rooms", "ada")
    expect(await screen.findByRole("heading", { name: "Monday, January 4" })).toBeTruthy()
    expect(screen.queryByRole("tab", { name: "Rooms" })).toBeNull()
  })
})
