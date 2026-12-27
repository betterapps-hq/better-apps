import { screen, waitFor, within } from "@testing-library/react"
import type { Window } from "happy-dom"
import { describe, expect, it } from "vite-plus/test"
import { choose, click, follow, myDates, openDate, openPage, press, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio } from "../../test/studio"

stopTheClock()

const home = "/book/hollis-street"
const annexAddress = "4 Mill Lane, London N1 6BD"

/** Makes the browser's window this wide. */
const resizeTo = (width: number) => (window as unknown as Window).happyDOM.setViewport({ width })

const linesOf = (list: HTMLElement) => within(list).getAllByRole("listitem").map(wordsIn)

/** Piano is given at Hollis Street, and drums at The Annex, where a guitar class is too, except for its second date. */
async function withPlaces() {
  const studio = await openStudio()
  const { locationId: annexId, roomIds: annex } = await studio.addLocation()
  await studio.goTo("2027-01-04T09:00")
  const { locationId: hollisId, roomIds: hollis } = await studio.addLocation({
    name: "Hollis Street",
    address: "18 Hollis Street, London N1 4QT",
    directions: "",
    rooms: [{ name: "Studio", people: 12 }]
  })
  const [hall, drumRoom] = annex
  const [studioRoom] = hollis
  await studio.addLesson({ resourceIds: [studioRoom!], isLocationPublic: true })
  await studio.goTo("2027-01-04T09:01")
  await studio.addLesson({ title: "Drum lesson", resourceIds: [drumRoom!], isLocationPublic: true }, "omar")
  await studio.addLesson({ title: "Theory by video", location: "A video call", isLocationPublic: true })
  const { seriesId, dates } = await studio.addClass({
    capacity: 10,
    resourceIds: [hall!],
    isLocationPublic: true
  })
  await studio.scheduling.updateEvent({ eventId: dates[1]!, resourceIds: [studioRoom!] }, studio.as("grace"))
  await studio.readEmails()
  return { studio, annexId, hollisId, hall: hall!, studioRoom: studioRoom!, seriesId, dates }
}

describe("the booking page of an organization with two buildings", () => {
  it("shows where each is and whether it’s open, and only what’s at one of them", async () => {
    const { studio, annexId } = await withPlaces()
    const router = await openPage(studio, home, null)
    expect(await screen.findByText("With Ada, Grace and Omar, at The Annex and Hollis Street")).toBeTruthy()
    expect(linesOf(screen.getByRole("list", { name: "Locations" }))).toEqual([
      `The Annex${annexAddress}Opens at 10 AM`,
      "Hollis Street18 Hollis Street, London N1 4QTOpens at 10 AM"
    ])
    const offered = () => screen.getAllByRole("heading", { level: 3 }).map(wordsIn)
    expect(offered()).toEqual(["Piano lesson", "Drum lesson", "Beginner guitar"])
    expect(screen.getByText("Theory by video")).toBeTruthy()

    await follow(/^The Annex/)
    expect(await screen.findByRole("heading", { name: "At The Annex" })).toBeTruthy()
    expect(offered()).toEqual(["Drum lesson", "Beginner guitar"])
    // A call isn't at either.
    expect(screen.queryByText("Theory by video")).toBeNull()
    expect(router.state.location.search).toEqual({ location: annexId })

    await press("Show both")
    await waitFor(() => expect(offered()).toHaveLength(3))
    expect(router.state.location.search).toEqual({})
  })

  it("doesn’t say where something is that only people who booked it can know", async () => {
    const studio = await openStudio()
    const { roomIds } = await studio.addLocation()
    await studio.addClass({ title: "Band practice", resourceIds: [roomIds[0]!] })
    await openPage(studio, home, null)
    expect(await screen.findByRole("heading", { name: "Band practice" })).toBeTruthy()
    expect(screen.queryByText(/Annex|Hall|Mill Lane/)).toBeNull()
  })

  it("says on a phone when each lesson is free next", async () => {
    const { studio } = await withPlaces()
    await studio.goTo("2027-01-04T18:00")
    const { innerWidth: width } = window
    resizeTo(390)
    try {
      await openPage(studio, home, null)
      // Ada has a time today, and Omar's next is another day.
      expect(await screen.findAllByText(/^Free /)).toHaveLength(2)
    } finally {
      resizeTo(width)
    }
  })
})

describe("a lesson in a room", () => {
  it("says where it is while someone books it", async () => {
    const { studio } = await withPlaces()
    await openPage(studio, `${home}/drum-lesson`, null)
    expect(await screen.findByText("Drum room, The Annex")).toBeTruthy()
    expect(screen.getByText(annexAddress)).toBeTruthy()
    await click((await within(await screen.findByRole("list", { name: /Free times/ })).findAllByRole("button"))[0]!)
    await press(/^Continue|^Next/)
    expect(await screen.findByText(/In the Drum room at The Annex\.$/)).toBeTruthy()
  })
})

describe("a class with a date in another room", () => {
  it("says so where someone picks a date", async () => {
    const { studio } = await withPlaces()
    await openPage(studio, `${home}/beginner-guitar`, null)
    expect(await screen.findByText(new RegExp(`In the Hall at The Annex, ${annexAddress}`))).toBeTruthy()
    const dates = (await screen.findAllByRole("radio")).map((radio) => wordsIn(radio.closest("li")!))
    expect(dates.filter((date) => date.includes("Studio"))).toEqual([expect.stringMatching(/^Tue, Jan 19/)])
    expect(dates.join()).toContain("In the Studio at Hollis Street")
  })

  it("says so on the page of someone who comes to all of them", async () => {
    const { studio, hall, studioRoom } = await withPlaces()
    const { seriesId, dates } = await studio.addClass({
      title: "Ukulele club",
      startTime: "2027-01-13T18:00",
      recurrence: "FREQ=WEEKLY;BYDAY=WE;COUNT=3",
      capacity: 10,
      bookedAsWhole: true,
      resourceIds: [hall]
    })
    const { booking } = await studio.scheduling.book({ seriesId, ...guestCalled("Robin Vale") }, studio.as("robin"))
    await studio.scheduling.updateEvent({ eventId: dates[1]!, resourceIds: [studioRoom] }, studio.as("grace"))

    const router = await openPage(studio, `${home}/bookings/${booking.id}`, "robin")
    expect(await openDate()).toBe("Wednesday, January 13, 6:00 to 7:30 PM")
    expect(screen.getByText("In the Hall at The Annex.")).toBeTruthy()
    expect(screen.getByText(annexAddress)).toBeTruthy()
    expect(screen.getByText("Through the teal double doors")).toBeTruthy()
    expect(screen.getByText("Open 10 AM to 9 PM")).toBeTruthy()
    expect(screen.queryByText("New room for this date")).toBeNull()
    expect(await myDates()).toEqual([
      ["Wed, Jan 13", "Booked"],
      ["Wed, Jan 20", "Booked"],
      ["Wed, Jan 27", "Booked"]
    ])
    const [, second] = linesOf(screen.getByRole("list", { name: "Your dates" }))
    expect(second).toBe("Wed, Jan 20Studio, Hollis StreetOther roomBooked")

    await follow("Wed, Jan 20")
    await waitFor(async () => expect(await openDate()).toBe("Wednesday, January 20, 6:00 to 7:30 PM"))
    expect(router.state.location.search).toEqual({ date: dates[1] })
    expect(screen.getByText("New room for this date")).toBeTruthy()
    expect(screen.getByText("In the Studio at Hollis Street, not the Hall. Same time as always.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Open in Maps" }).getAttribute("href")).toContain("18%20Hollis%20Street")

    const file = screen.getByRole("button", { name: "Add to calendar" })
    expect(file.getAttribute("download")).toBe("ukulele-club.ics")
    expect(decodeURIComponent(file.getAttribute("href")!)).toContain("DTSTART:20270120T180000Z")
  })

  it("says whose time a building’s hours are in, for someone far away", async () => {
    const { studio, dates } = await withPlaces()
    const { booking } = await studio.scheduling.book(
      { eventId: dates[0]!, ...guestCalled("Robin Vale") },
      studio.as("robin")
    )
    await openPage(studio, `${home}/bookings/${booking.id}`, "robin")
    expect(await screen.findByText("At The Annex that day")).toBeTruthy()
    await click(screen.getByLabelText("Time zone"))
    await screen.findByLabelText("Search time zones")
    await type("Search time zones", "new york")
    await click(await screen.findByRole("option", { name: "America/New York" }))
    await waitFor(async () => expect(await openDate()).toBe("Tuesday, January 12, 1:00 to 2:30 PM"))
    expect(screen.getByText("Open 10 AM to 9 PM")).toBeTruthy()
    expect(screen.getByText("At The Annex that day, London time")).toBeTruthy()
  })

  it("says so where someone moves to another date, and in their bookings", async () => {
    const { studio, dates } = await withPlaces()
    await studio.scheduling.book({ eventId: dates[0]!, ...guestCalled("Robin Vale") }, studio.as("robin"))
    await openPage(studio, `${home}/bookings`, "robin")
    expect(await screen.findByText("In the Hall at The Annex")).toBeTruthy()
    await follow("Beginner guitar")
    await press("Move Tue, Jan 12")
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findAllByRole("radio")
    expect(dialog.getAllByRole("listitem").map(wordsIn)[0]).toContain("In the Studio at Hollis Street")
    await choose(/Jan 19/)
    await press("Move to Tue, Jan 19, 6:00 PM")
    await waitFor(async () => expect(await openDate()).toBe("Tuesday, January 19, 6:00 to 7:30 PM"))
    expect(screen.getByText("In the Studio at Hollis Street.")).toBeTruthy()
  })
})
