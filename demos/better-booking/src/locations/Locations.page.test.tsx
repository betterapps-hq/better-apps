import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { addFiles, pdf, photo } from "../../test/files"
import { labelled } from "../../test/labelled"
import { click, follow, openPage, pickFrom, press, type, user, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, type UserId } from "../../test/studio"
import { currentVisit, refuse } from "../../test/visit"

stopTheClock()

const itemsOf = async (list: string) =>
  within(await screen.findByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map(wordsIn)

/** The Annex on a Monday morning, with a lesson going on in one room and a class tonight in the other. */
async function withDay() {
  const studio = await openStudio()
  const { locationId, roomIds } = await studio.addLocation()
  const [hall, drumRoom] = roomIds
  const { id: lessonId } = await studio.addLesson({ title: "Drum lesson", resourceIds: [drumRoom!] }, "omar")
  await studio.bookLesson(lessonId, "Sam Okafor", "2027-01-04T10:00")
  const { seriesId, dates } = await studio.addClass({
    startTime: "2027-01-04T18:00",
    recurrence: "FREQ=WEEKLY;BYDAY=MO;COUNT=2",
    resourceIds: [hall!]
  })
  await studio.goTo("2027-01-04T10:15")
  return { studio, locationId, hall: hall!, drumRoom: drumRoom!, seriesId, dateId: dates[0]! }
}

describe("the locations", () => {
  it("say when each is open, and what its rooms have now", async () => {
    const { studio, locationId } = await withDay()
    const router = await openPage(studio, "/locations", "omar")
    expect(await screen.findByText("Open until 9 PM")).toBeTruthy()
    expect(screen.getByText("Mon to Fri, 10 AM to 9 PM. Sat, 10 AM to 6 PM")).toBeTruthy()
    await waitFor(async () =>
      expect(await itemsOf("Rooms at The Annex")).toEqual([
        "HallFits 16Free until 6 PM1 more today",
        "Drum roomFits 4Drum lesson until 10:45 AMFree after that"
      ])
    )
    // Omar only teaches here.
    expect(screen.queryByRole("button", { name: "Add location" })).toBeNull()

    await pickFrom("More for The Annex", "See its calendar")
    await waitFor(() => expect(router.state.location.search).toEqual({ view: "rooms", location: locationId }))
    expect(await screen.findByRole("heading", { level: 1, name: "Calendar" })).toBeTruthy()
  })

  it("open on their own page, with what’s still to come today", async () => {
    const { studio, seriesId, dateId } = await withDay()
    const router = await openPage(studio, "/locations", "grace")
    await follow("The Annex")
    expect(await screen.findByRole("heading", { level: 1, name: "The Annex" })).toBeTruthy()
    expect(screen.getByText("4 Mill Lane, London N1 6BD. Through the teal double doors")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Open in Maps" }).getAttribute("href")).toContain("4%20Mill%20Lane")

    const rooms = (await screen.findAllByRole("heading", { level: 3 })).map((heading) => heading.closest("li"))
    await waitFor(() =>
      expect(rooms.flatMap((room) => (room ? [wordsIn(room)] : []))).toEqual([
        "HallFits 16. Free until 6 PMBeginner guitar",
        "Drum roomFits 4. Drum lesson until 10:45 AMDrum lesson"
      ])
    )
    const toCome = within(screen.getByRole("heading", { name: "Still to come today" }).closest("section")!)
    expect(toCome.getAllByRole("listitem").map(wordsIn)).toEqual([
      expect.stringMatching(/^10:00 to 10:45 AMDrum roomSam OkaforDrum lesson/),
      expect.stringMatching(/^6:00 to 7:30 PMHallBeginner guitar0 of 2 coming/)
    ])
    await click(toCome.getByRole("link", { name: "Beginner guitar" }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}`))
    expect(router.state.location.search).toEqual({ date: dateId })
  })

  it("tell a colleague when a room is taken, and not by what when that keeps its place from them", async () => {
    const { studio, locationId } = await withDay()
    await openPage(studio, `/locations/${locationId}`, "omar")
    const heading = await screen.findByRole("heading", { name: "Still to come today" })
    const toCome = within(heading.closest("section")!)
    expect(toCome.getAllByRole("listitem").map(wordsIn)).toEqual([
      expect.stringMatching(/^10:00 to 10:45 AMDrum roomSam OkaforDrum lesson/),
      "6:00 to 7:30 PMHallTaken"
    ])
  })

  it("list the days that are different, next to the usual week", async () => {
    const { studio, locationId } = await withDay()
    const { locations } = await studio.app.api.locations.list({ orgId: studio.orgId }, studio.as("ada"))
    await studio.scheduling.updateSchedule(
      {
        scheduleId: locations[0]!.schedule.id,
        overrides: [
          { from: "2027-02-15", to: "2027-02-21", hours: [], note: "half-term" },
          { date: "2027-01-23", hours: [["10:00", "13:00"]] }
        ]
      },
      studio.as("ada")
    )
    await openPage(studio, `/locations/${locationId}`, "grace")
    expect(await screen.findByText("London time")).toBeTruthy()
    const changes = screen.getByRole("heading", { name: "Closed days and other hours" }).closest("section")!
    expect(within(changes).getAllByRole("listitem").map(wordsIn)).toEqual([
      "Sat, Jan 2310 AM to 1 PM",
      "Feb 15 to 21Closed, half-term"
    ])
  })

  it("invite whoever can to add the first, and tell others who can", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/locations", "omar")
    expect(await screen.findByRole("heading", { name: "No locations yet" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Add location" })).toBeNull()

    const asOwner = await openPage(studio, "/locations", "ada")
    await press("Add location")
    await waitFor(() => expect(asOwner.state.location.pathname).toBe("/locations/new"))
    expect(router).not.toBe(asOwner)
  })

  it("aren’t at an address that has none", async () => {
    await openPage(await openStudio(), "/locations/nope", "ada")
    expect(await screen.findByText("There’s nothing here")).toBeTruthy()
  })
})

describe("the form for a new location", () => {
  async function openForm(who: UserId = "ada") {
    const studio = await openStudio()
    const router = await openPage(studio, "/locations/new", who)
    await screen.findByLabelText(labelled("Name"))
    const made = async () =>
      (await studio.app.api.locations.list({ orgId: studio.orgId }, studio.as("ada"))).locations[0]
    return { studio, router, made }
  }

  it("adds a building with its rooms, its hours and a photo of each", async () => {
    const { router, made } = await openForm()
    await type("Name", "The Annex")
    await type("Address", "4 Mill Lane, London N1 6BD")
    await type("How to find it", "Through the teal double doors")
    await addFiles("Add a photo Drop one here or choose a file, up to 10 MB", photo("Annex.png"))
    expect(await screen.findByRole("button", { name: "Change photo" })).toBeTruthy()

    await type("Name of the room", "Hall")
    await type("How many people fit in Hall", "16")
    await addFiles("Add a photo of Hall", photo("Hall.png"))
    await press("Add another room")
    // The keyboard goes on in the new line.
    expect(document.activeElement).toBe(screen.getByLabelText(labelled("Name of room 2")))
    await user.keyboard("Drum room")
    await type("How many people fit in Drum room", "4")
    await press("Add location")

    await screen.findByText("The Annex is added")
    const annex = (await made())!
    expect(router.state.location.pathname).toBe(`/locations/${annex.id}`)
    expect(annex).toMatchObject({
      name: "The Annex",
      address: "4 Mill Lane, London N1 6BD",
      directions: "Through the teal double doors",
      photo: { url: expect.stringContaining("/api/") },
      schedule: { timeZone: "Europe/London", hours: { MO: [["09:00", "18:00"]] } },
      rooms: [
        { name: "Hall", people: 16, photo: { url: expect.stringContaining("/api/") } },
        { name: "Drum room", people: 4, photo: null }
      ]
    })
    expect(annex.schedule.hours.SU).toBeUndefined()
  })

  it("says which rooms have no name, or don’t fit a number of people", async () => {
    const { made } = await openForm()
    await type("Name", "The Annex")
    await type("How many people fit in the room", "1001")
    await press("Add location")
    expect(await screen.findByText("Enter a name.")).toBeTruthy()
    expect(screen.getByText("Enter 1 to 1,000.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(labelled("Name of the room"))))
    expect(await made()).toBeUndefined()
  })

  it("takes a room or a photo off again before it’s added", async () => {
    const { made } = await openForm()
    await type("Name", "Hollis Street")
    await addFiles("Add a photo Drop one here or choose a file, up to 10 MB", photo("Street.png"))
    await press("Remove the photo")
    await press("Remove the room")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a room" }))
    await press("Add location")
    await screen.findByText("Hollis Street is added")
    expect(await made()).toMatchObject({ photo: null, rooms: [] })
  })

  it("takes a photo that’s dropped on it, and says why another file can’t be one", async () => {
    await openForm()
    const area = screen.getByRole("group", { name: "Photo" })
    const drop = (file: File) => fireEvent.drop(area, { dataTransfer: { files: [file] } })
    drop(pdf("Lease.pdf"))
    expect((await screen.findByRole("alert")).textContent).toBe("Pick a JPG, PNG, WebP or AVIF photo.")
    drop(photo("Big.png", 11 * 1024 * 1024))
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("That photo is over 10 MB. Pick a smaller one.")
    )
    drop(photo("Annex.png"))
    expect(await screen.findByRole("button", { name: "Change photo" })).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("goes back to the photo it had when another one doesn’t get there", async () => {
    await openForm()
    await addFiles("Add a photo Drop one here or choose a file, up to 10 MB", photo("Annex.png"))
    const area = screen.getByRole("group", { name: "Photo" })
    await screen.findByRole("button", { name: "Change photo" })
    await waitFor(() => expect(within(area).queryByText("Uploading")).toBeNull())
    const before = area.querySelector("img")!.src
    refuse("The storage is down.")
    await addFiles("Change photo", photo("Other.png"))
    expect((await screen.findByRole("alert")).textContent).toBe("The storage is down.")
    expect(area.querySelector("img")!.src).toBe(before)
  })

  it("keeps the building when only its photo can’t be put on it", async () => {
    const { router, made } = await openForm()
    await type("Name", "The Annex")
    await type("Name of the room", "Hall")
    await addFiles("Add a photo of Hall", photo("Hall.png"))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Change the photo of Hall" }).getAttribute("aria-busy")).toBe("false")
    )
    refuse("The storage is down.", ({ url, method }) => method === "POST" && url.includes("attach"))
    await press("Add location")
    expect(
      await screen.findByText("The Annex is added, but not all of its photos are. Try them again here.")
    ).toBeTruthy()
    const annex = (await made())!
    expect(router.state.location.pathname).toBe(`/locations/${annex.id}`)
    expect(annex.rooms).toMatchObject([{ name: "Hall", photo: null }])
  })

  it("says why it can’t be added, and keeps what was filled in", async () => {
    const { router, made } = await openForm("omar")
    await type("Name", "Omar’s garage")
    await type("Name of the room", "Garage")
    await press("Add location")
    expect((await screen.findByRole("alert")).textContent).toBe("Only owners and admins can change locations.")
    expect(screen.getByLabelText<HTMLInputElement>(labelled("Name")).value).toBe("Omar’s garage")
    expect(router.state.location.pathname).toBe("/locations/new")
    expect(await made()).toBeUndefined()
    expect(currentVisit().wentTo).toEqual([])
  })
})
