import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { choose, click, openPage, pick, press, rowsOf, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp, type UserId } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

/**
 * Two buildings. A band has the Hall on the first two Tuesdays from five to six, and a choir has the Studio on the
 * second.
 */
async function withRooms() {
  const studio = await openStudio()
  const { roomIds: annex } = await studio.addLocation()
  const { roomIds: hollis } = await studio.addLocation({
    name: "Hollis Street",
    address: "18 Hollis Street, London N1 4QT",
    directions: "",
    rooms: [{ name: "Studio", people: 12 }]
  })
  const [hall, drumRoom] = annex
  const [studioRoom] = hollis
  const band = { title: "Samba band", durationMinutes: 60, startTime: "2027-01-12T17:00", resourceIds: [hall!] }
  await studio.addClass({ ...band, recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2" }, "omar")
  const choir = { title: "Choir", durationMinutes: 60, startTime: "2027-01-19T17:00", resourceIds: [studioRoom!] }
  await studio.addClass({ ...choir, recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1" }, "omar")
  return { studio, hall: hall!, drumRoom: drumRoom!, studioRoom: studioRoom! }
}

const roomsOf = async (studio: Awaited<ReturnType<typeof openStudio>>, seriesId: string) => {
  const { events } = await studio.scheduling.listEvents({ seriesId, limit: 100 }, studio.as("ada"))
  return events.map(({ startTime, resourceIds }) => [startTime.toISOString().slice(5, 10), ...resourceIds])
}

describe("the room of a new class", () => {
  /** The form for a class on three Tuesdays from half past five. */
  async function openForm(seats = "10", before?: (rooms: Awaited<ReturnType<typeof withRooms>>) => Promise<unknown>) {
    const rooms = await withRooms()
    await before?.(rooms)
    const { studio } = rooms
    const router = await openPage(studio, "/classes/new", "grace")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Ukulele club")
    await type("Seats", seats)
    await pick("Starts", "5:30 PM")
    await pick("Length", "1 hour")
    for (const [field, day] of [
      [/^First date/, /January 12/],
      [/^Until/, /January 26/]
    ] as const) {
      await press(field)
      const calendar = await screen.findByRole("dialog")
      while (!within(calendar).queryByRole("button", { name: day })) {
        await click(within(calendar).getByRole("button", { name: "Go to the Previous Month" }))
      }
      await click(within(calendar).getByRole("button", { name: day }))
      await press(field)
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    }
    const made = async () => {
      await press("Create class")
      await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/classes\/(?!new)/))
      const seriesId = router.state.location.pathname.split("/")[2]!
      return { rooms: await roomsOf(studio, seriesId), seriesId }
    }
    return { ...rooms, made }
  }

  const cardOf = (room: string) => screen.getByRole("radio", { name: room }).closest<HTMLElement>(".room-option")!
  const dates = () => within(screen.getByRole("region", { name: "Dates of this class" }))
  const canCreate = () => !screen.getByRole<HTMLButtonElement>("button", { name: "Create class" }).disabled

  it("says on how many of its dates each room is free, and leaves out what’s too small", async () => {
    await openForm()
    await waitFor(() => expect(wordsIn(cardOf("Hall"))).toContain("Free on 1 of 3 dates"))
    expect(wordsIn(cardOf("Studio"))).toContain("Hollis Street, fits 12Free on 2 of 3 dates")
    expect(within(cardOf("Hall")).getAllByRole("listitem").map(wordsIn)).toEqual([
      "Jan 12, taken",
      "Jan 19, taken",
      "Jan 26, free"
    ])
    expect(screen.queryByRole("radio", { name: "Drum room" })).toBeNull()
    expect(screen.getByText(/1 room is too small for 10 seats/)).toBeTruthy()
    await press("Show it")
    expect(wordsIn(cardOf("Drum room"))).toContain("Free on all 3 dates")
    await press("Hide it")
    expect(screen.queryByRole("radio", { name: "Drum room" })).toBeNull()
  })

  it("asks what to do where it isn’t free, and puts those dates in another room", async () => {
    const { made, hall, studioRoom } = await openForm()
    await choose("Hall")
    expect(await screen.findByText("The Hall isn’t free on 2 dates")).toBeTruthy()
    expect(canCreate()).toBe(false)
    expect(dates().getAllByRole("listitem").map(wordsIn)).toEqual([
      "Tue, Jan 12Samba band, 5:00 to 6:00 PM",
      "Tue, Jan 19Samba band, 5:00 to 6:00 PM",
      "Tue, Jan 26Free"
    ])
    expect(screen.getByText("The Studio at Hollis Street is on 1 of them.")).toBeTruthy()

    await press("Use the Studio on 1 of them")
    expect(await screen.findByText("The Hall isn’t free on Tue, Jan 19")).toBeTruthy()
    expect(screen.getByText("No other room that fits is free then.")).toBeTruthy()
    // What's settled shows its room, and only the last one still has something in the way.
    expect(dates().getAllByRole("listitem").map(wordsIn)).toEqual([
      "Tue, Jan 12Studio Hollis Street",
      "Tue, Jan 19Samba band, 5:00 to 6:00 PM",
      "Tue, Jan 26Hall The Annex"
    ])
    await press("Skip it")
    expect(await screen.findByText("Every date has a room")).toBeTruthy()
    expect(canCreate()).toBe(true)
    expect(wordsIn(cardOf("Studio"))).toContain("1 date")

    expect((await made()).rooms).toEqual([
      ["01-12", studioRoom],
      ["01-26", hall]
    ])
  })

  it("can stay in it anyway, which the host can take back", async () => {
    const { made, hall } = await openForm()
    await choose("Hall")
    await press("Keep the Hall anyway")
    expect(await screen.findByText("The Hall is taken or closed on 2 of them.")).toBeTruthy()
    await press("Undo")
    expect(await screen.findByText("The Hall isn’t free on 2 dates")).toBeTruthy()
    await press("Keep the Hall anyway")
    expect((await made()).rooms.map(([, room]) => room)).toEqual([hall, hall, hall])
  })

  it("saves nothing when someone just took one of them, and shows what’s free now", async () => {
    const { studio, made, drumRoom } = await openForm("4")
    await choose("Hall")
    await press("Use the Drum room on those 2")
    expect(await screen.findByText("Every date has a room")).toBeTruthy()
    const drums = { title: "Drum circle", startTime: "2027-01-19T17:00", durationMinutes: 60, resourceIds: [drumRoom] }
    await studio.addClass({ ...drums, recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1" }, "omar")

    await press("Create class")
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A room you picked isn’t free anymore, so nothing was saved."
    )
    const { events } = await studio.scheduling.listEvents({ orgId: studio.orgId, limit: 100 }, studio.as("ada"))
    expect(events.filter(({ title }) => title === "Ukulele club")).toEqual([])

    expect(await screen.findByText("The Hall isn’t free on Tue, Jan 19")).toBeTruthy()
    await press("Skip it")
    expect((await made()).rooms.map(([date]) => date)).toEqual(["01-12", "01-26"])
  })

  it("is known by the room that most of its dates are in, also when another one was picked first", async () => {
    // The Hall is taken on the third Tuesday too.
    const { studio, made, hall, studioRoom } = await openForm("10", async (rooms) => {
      const brass = { title: "Brass band", startTime: "2027-01-26T17:00", durationMinutes: 60 }
      await rooms.studio.addClass(
        { ...brass, recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1", resourceIds: [rooms.hall] },
        "omar"
      )
    })
    await choose("Hall")
    await press("Use the Studio on 2 of them")
    // Its only date in the Hall is one that it's not free on.
    await press("Keep the Hall anyway")
    expect(await screen.findByText("The Hall is taken or closed on 1 of them.")).toBeTruthy()

    const { rooms, seriesId } = await made()
    expect(rooms.map(([, room]) => room)).toEqual([studioRoom, hall, studioRoom])
    const { series } = await studio.scheduling.getSeries({ seriesId }, studio.as("ada"))
    expect(series.resourceIds).toEqual([studioRoom])
    expect(await screen.findByText(/in the Studio at Hollis Street/)).toBeTruthy()
  })

  it("offers a room that’s free on every date in its place", async () => {
    const { made, drumRoom } = await openForm("4")
    await choose("Hall")
    await press("Use the Drum room on those 2")
    expect(await screen.findByText("Every date has a room")).toBeTruthy()
    await press("Undo")
    await choose("Drum room")
    expect(await screen.findByText("People see where each one is.")).toBeTruthy()
    expect((await made()).rooms.map(([, room]) => room)).toEqual([drumRoom, drumRoom, drumRoom])
  })

  it("can be somewhere else, which only people who signed up see", async () => {
    const { studio, made } = await openForm()
    await choose("Hall")
    expect(screen.getByRole("switch", { name: "Show where on the booking page", checked: true })).toBeTruthy()
    await choose("Somewhere else")
    expect(screen.getByRole("switch", { name: "Show where on the booking page", checked: false })).toBeTruthy()
    await type("Where", "https://meet.example.com/ukulele")
    const { seriesId } = await made()
    const { series } = await studio.scheduling.getSeries({ seriesId }, studio.as("grace"))
    expect(series).toMatchObject({
      resourceIds: [],
      location: "https://meet.example.com/ukulele",
      isLocationPublic: false
    })
  })
})

describe("the room of a class", () => {
  it("changes for every date that’s ahead, and asks about the ones that clash", async () => {
    const { studio, hall, studioRoom } = await withRooms()
    const { seriesId } = await studio.addClass({
      title: "Ukulele club",
      startTime: "2027-01-12T17:30",
      durationMinutes: 60,
      recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=3",
      resourceIds: [studioRoom],
      allowConflicts: true
    })
    const router = await openPage(studio, `/classes/${seriesId}/edit`, "grace")
    await screen.findByLabelText(labelled("Name"))
    // Its own dates aren't in its way, and the choir is.
    await waitFor(() => expect(screen.getByRole("radio", { name: "Studio", checked: true })).toBeTruthy())
    await choose("Hall")
    expect(await screen.findByText("The Hall isn’t free on 2 dates")).toBeTruthy()
    await press("Keep the Hall anyway")
    await press("Save changes")
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}`))
    expect((await roomsOf(studio, seriesId)).map(([, room]) => room)).toEqual([hall, hall, hall])
  })
})

describe("the room of a class that only people with a place are told", () => {
  it("isn’t in a colleague’s list of dates, and is in its host’s", async () => {
    const { studio, hall } = await withRooms()
    const { seriesId } = await studio.addClass({ resourceIds: [hall] })
    const titles = () => screen.getAllByRole("columnheader").map(({ textContent }) => textContent)
    await openPage(studio, `/classes/${seriesId}`, "omar")
    await screen.findByRole("heading", { name: "Tuesday, January 12" })
    expect(titles()).not.toContain("Room")
    expect(screen.queryByText("No room yet")).toBeNull()

    await openPage(studio, `/classes/${seriesId}`, "grace")
    await waitFor(() => expect(titles()).toContain("Room"))
  })
})

describe("the room of one date", () => {
  async function openDate(who: UserId = "grace") {
    const rooms = await withRooms()
    const { studio, hall } = rooms
    const { seriesId, dates } = await studio.addClass({ capacity: 10, resourceIds: [hall], isLocationPublic: true })
    await signUp(studio, dates[0]!, "Kofi Mensah")
    await studio.readEmails()
    await openPage(studio, `/classes/${seriesId}`, who)
    await screen.findByRole("heading", { name: "Tuesday, January 12" })
    return { ...rooms, seriesId, dates }
  }

  it("changes on its own, and everyone coming hears where it is", async () => {
    const { studio, seriesId, hall, studioRoom } = await openDate()
    await press("Change room")
    const dialog = within(await screen.findByRole("dialog", { name: "Change the room" }))
    expect(dialog.getByText("Beginner guitar on Tuesday, January 12, 6:00 to 7:30 PM")).toBeTruthy()
    expect(dialog.getByRole("button", { name: "Change room" })).toHaveProperty("disabled", true)
    await choose("Studio")
    expect(dialog.getByText("We’ll email the one person coming")).toBeTruthy()
    await press("Change to the Studio")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect((await roomsOf(studio, seriesId)).map(([, room]) => room)).toEqual([studioRoom, hall, hall, hall])
    expect(await studio.readEmails()).toMatchObject([
      {
        to: "kofi@example.com",
        subject: "New room: Beginner guitar",
        lines: [
          "On Tuesday, January 12, Beginner guitar is in the Studio at Hollis Street, 18 Hollis Street, London N1 4QT. Same time, 6:00 PM."
        ]
      }
    ])
    const [first, second] = await rowsOf("Dates of Beginner guitar")
    expect(first?.join(" ")).toContain("Studio Hollis Street")
    expect(second?.join(" ")).toContain("Hall The Annex")
  })

  it("stays as it was when someone just took the other room, and then warns about that", async () => {
    const { studio, seriesId, hall, studioRoom } = await openDate()
    await press("Change room")
    await choose("Studio")
    const other = { title: "Rehearsal", startTime: "2027-01-12T19:00", resourceIds: [studioRoom] }
    await studio.addClass({ ...other, recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1" }, "omar")
    await press("Change to the Studio")
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A room you picked isn’t free anymore, so nothing was saved."
    )
    expect(await screen.findByText("Rehearsal, 7:00 to 8:30 PM. Both would be in it.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Change to the Studio anyway" })).toBeTruthy()
    expect((await roomsOf(studio, seriesId))[0]?.[1]).toBe(hall)
  })

  it("warns when the other room isn’t free then, and stays open when that isn’t saved", async () => {
    const { studio, seriesId, studioRoom } = await openDate()
    await studio.addClass(
      {
        title: "Rehearsal",
        startTime: "2027-01-12T19:00",
        recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=1",
        resourceIds: [studioRoom]
      },
      "omar"
    )
    await press("Change room")
    await choose("Studio")
    expect(await screen.findByText("The Studio isn’t free then")).toBeTruthy()
    expect(screen.getByText("Rehearsal, 7:00 to 8:30 PM. Both would be in it.")).toBeTruthy()

    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await press("Change to the Studio anyway")
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar is down.")
    await press("Keep the Hall")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect((await roomsOf(studio, seriesId))[0]?.[1]).not.toBe(studioRoom)
  })

  it("is only shown to someone who doesn’t host it", async () => {
    await openDate("omar")
    expect(await screen.findByText("4 Mill Lane, fits 16")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Change room" })).toBeNull()
  })

  it("warns when the date moves to a time that its room is closed", async () => {
    const { studio, dates } = await openDate()
    await press("Move date")
    const dialog = within(await screen.findByRole("dialog", { name: "Move Tuesday, January 12" }))
    await click(dialog.getByRole("button", { name: /January 16/ }))
    expect(await screen.findByText("The Annex closes at 6 PM.")).toBeTruthy()
    await press("Move date anyway")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const { event } = await studio.scheduling.getEvent({ eventId: dates[0]! }, studio.as("grace"))
    expect(event.startTime.toISOString()).toBe("2027-01-16T18:00:00.000Z")
  })
})

describe("the room of a lesson", () => {
  it("is picked with its event type, so people only see times it’s free", async () => {
    const { studio, hall } = await withRooms()
    const { id: eventTypeId } = await studio.addLesson({ title: "Band practice" })
    await openPage(studio, `/event-types/${eventTypeId}`, "ada")
    await screen.findByLabelText(labelled("Name"))
    expect(screen.getByRole("radio", { name: "Somewhere else", checked: true })).toBeTruthy()
    await choose("Hall")
    expect(wordsIn(screen.getByRole("radio", { name: "Hall" }).closest(".room-option")!)).toContain("Samba band")
    await press("Save changes")
    await screen.findByText("Changes saved")
    const { eventType } = await studio.scheduling.getEventType({ eventTypeId }, studio.as("ada"))
    expect(eventType).toMatchObject({ resourceIds: [hall], location: null, isLocationPublic: true })
  })

  it("can be another one for a booking", async () => {
    const { studio, hall, drumRoom } = await withRooms()
    const { id } = await studio.addLesson({ title: "Drum lesson", resourceIds: [hall] }, "omar")
    const { booking, events } = await studio.bookLesson(id, "Sam Okafor", "2027-01-05T10:00")
    await studio.readEmails()
    await openPage(studio, `/bookings?booking=${booking.id}`, "omar")
    await press("Change room")
    await choose("Drum room")
    expect(screen.getByText("We’ll email Sam Okafor")).toBeTruthy()
    await press("Change to the Drum room")
    await waitFor(async () => {
      const { event } = await studio.scheduling.getEvent({ eventId: events[0]!.id }, studio.as("omar"))
      expect(event.resourceIds).toEqual([drumRoom])
    })
    expect((await studio.readEmails()).map(({ to, subject }) => [to, subject])).toEqual([
      ["sam@example.com", "New room: Drum lesson"]
    ])
  })
})
