import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { dialogCalled, dialogCloses, openAnnex } from "../../test/annex"
import { addFiles, photo } from "../../test/files"
import { labelled } from "../../test/labelled"
import { click, openPage, pickFrom, press, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { allow, refuse } from "../../test/visit"
import { roomType } from "./photoTypes"

stopTheClock()

const newPhoto = "Add a photo Drop one here or choose a file, up to 10 MB"
const isAttach = ({ url, method }: Request) => method === "POST" && url.includes("attach")
const roomNames = () => screen.getAllByRole("heading", { level: 3 }).map(wordsIn)

describe("a building’s rooms", () => {
  it("get another one, with a photo", async () => {
    const { saved } = await openAnnex("grace")
    await press("Add room")
    const dialog = await dialogCalled("Add a room")
    expect(dialog.getByText("At The Annex. It’s open whenever the building is.")).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(labelled("Name"))))
    await addFiles(newPhoto, photo("Rehearsal.png"))
    await type("Name", "Rehearsal room")
    await type("How many people fit", "8")
    await click(dialog.getByRole("button", { name: "Add room" }))

    await screen.findByText("Rehearsal room is added")
    await dialogCloses()
    expect(await screen.findByRole("heading", { level: 3, name: "Rehearsal room" })).toBeTruthy()
    expect((await saved())!.rooms[2]).toMatchObject({
      name: "Rehearsal room",
      people: 8,
      photo: { url: expect.stringContaining("/api/") }
    })
  })

  it("get one without its photo when only that’s refused", async () => {
    const { saved } = await openAnnex()
    await press("Add room")
    const dialog = await dialogCalled("Add a room")
    await addFiles(newPhoto, photo("Booth.png"))
    await type("Name", "Booth")
    refuse("The storage is down.", isAttach)
    await click(dialog.getByRole("button", { name: "Add room" }))
    expect(await screen.findByText("Booth is added, but its photo isn’t. Edit the room to try again.")).toBeTruthy()
    await dialogCloses()
    expect((await saved())!.rooms.map(({ name, photo: picture }) => [name, picture])).toEqual([
      ["Hall", null],
      ["Drum room", null],
      ["Booth", null]
    ])
  })

  it("change their name, how many fit and their photo", async () => {
    const { saved, hall } = await openAnnex("ada", async ({ studio, hall: id }) => studio.addPhoto(roomType, id))
    const before = (await saved())!.rooms[0]!.photo!
    await pickFrom("More for Hall", "Edit room")
    const dialog = await dialogCalled("Edit room")
    expect(dialog.getByText("At The Annex")).toBeTruthy()
    await type("Name", "Great hall")
    await type("How many people fit", "24")
    await addFiles("Change photo", photo("Hall.png"))
    await click(dialog.getByRole("button", { name: "Save" }))

    await screen.findByText("Changes saved")
    await dialogCloses()
    await waitFor(() => expect(roomNames()).toContain("Great hall"))
    const [room] = (await saved())!.rooms
    expect(room).toMatchObject({ id: hall, name: "Great hall", people: 24 })
    expect(room!.photo!.id).not.toBe(before.id)
  })

  it("keep their photo when something else changes, and lose it when it’s taken off", async () => {
    const { saved } = await openAnnex("ada", async ({ studio, hall }) => studio.addPhoto(roomType, hall))
    const before = (await saved())!.rooms[0]!.photo!
    await pickFrom("More for Hall", "Edit room")
    await type("How many people fit", "20")
    await press("Save")
    await dialogCloses()
    expect((await saved())!.rooms[0]).toMatchObject({ people: 20, photo: { id: before.id } })

    await pickFrom("More for Hall", "Edit room")
    await press("Remove the photo")
    await press("Save")
    await dialogCloses()
    expect((await saved())!.rooms[0]).toMatchObject({ people: 20, photo: null })
  })

  it("stay open to try the photo again", async () => {
    const { saved } = await openAnnex()
    await pickFrom("More for Hall", "Edit room")
    const dialog = await dialogCalled("Edit room")
    await type("Name", "Great hall")
    await addFiles(newPhoto, photo("Hall.png"))
    refuse("The storage is down.", isAttach)
    await click(dialog.getByRole("button", { name: "Save" }))
    expect((await dialog.findByRole("alert")).textContent).toBe("The storage is down.")
    allow()
    await click(dialog.getByRole("button", { name: "Save" }))
    await dialogCloses()
    expect((await saved())!.rooms[0]).toMatchObject({ name: "Great hall", photo: { id: expect.any(String) } })
  })

  it("go once nothing is in them, after a last question", async () => {
    const { saved } = await openAnnex()
    await pickFrom("More for Drum room", "Remove room")
    const question = within(await screen.findByRole("alertdialog", { name: "Remove Drum room?" }))
    await click(question.getByRole("button", { name: "Keep it" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect((await saved())!.rooms).toHaveLength(2)

    await pickFrom("More for Drum room", "Remove room")
    await press("Remove")
    await screen.findByText("Drum room is removed")
    await waitFor(() => expect(roomNames()).not.toContain("Drum room"))
    expect((await saved())!.rooms.map(({ name }) => name)).toEqual(["Hall"])
  })

  it("show what’s still in them, and where that gets another room", async () => {
    const { router, studio, locationId } = await openAnnex("ada", async ({ studio: made, hall, drumRoom }) => {
      await made.addClass({ recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270311", resourceIds: [hall] })
      const { dates } = await made.addClass({
        title: "Choir",
        startTime: "2027-01-13T18:00",
        recurrence: "FREQ=WEEKLY;BYDAY=WE;COUNT=3"
      })
      await made.scheduling.updateEvent({ eventId: dates[1]!, resourceIds: [hall] }, made.as("ada"))
      const { id } = await made.addLesson({ title: "Drum lesson", resourceIds: [hall] }, "omar")
      await made.bookLesson(id, "Sam Okafor", "2027-01-11T10:00")
      await made.scheduling.updateEventType({ eventTypeId: id, resourceIds: [drumRoom] }, made.as("ada"))
    })
    await pickFrom("More for Hall", "Remove room")
    const dialog = await dialogCalled("Hall is still in use")
    expect(dialog.getAllByRole("listitem").map(wordsIn)).toEqual([
      "Beginner guitarTuesdays and Thursdays, until Mar 11",
      "ChoirWed, Jan 20 at 6 PM",
      "Sam OkaforDrum lesson, Mon, Jan 11 at 10 AM"
    ])
    await click(dialog.getByRole("link", { name: /^Choir/ }))
    await waitFor(() => expect(router.state.location.search).toHaveProperty("date"))
    expect(await screen.findByRole("button", { name: "Change room" })).toBeTruthy()

    const again = await openPage(studio, `/locations/${locationId}`, "ada")
    await pickFrom("More for Hall", "Remove room")
    await click((await dialogCalled("Hall is still in use")).getByRole("link", { name: /^Beginner guitar/ }))
    await waitFor(() => expect(again.state.location.pathname).toMatch(/^\/classes\/.+\/edit$/))
  })

  it("open who booked them, and the event types that are held there", async () => {
    const { router, studio, locationId } = await openAnnex("ada", async ({ studio: made, drumRoom }) => {
      const { id } = await made.addLesson({ title: "Drum lesson", resourceIds: [drumRoom] }, "omar")
      await made.bookLesson(id, "Sam Okafor", "2027-01-11T10:00")
    })
    await pickFrom("More for Drum room", "Remove room")
    await click((await dialogCalled("Drum room is still in use")).getByRole("link", { name: "Drum lesson Event type" }))
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/event-types\//))

    await openPage(studio, `/locations/${locationId}`, "ada")
    await pickFrom("More for Drum room", "Remove room")
    await click((await dialogCalled("Drum room is still in use")).getByRole("link", { name: /^Sam Okafor/ }))
    expect(await screen.findByRole("dialog", { name: /Sam Okafor/ })).toBeTruthy()
  })

  it("say why they can’t be looked at or removed", async () => {
    await openAnnex()
    refuse("The calendar is down.", ({ url }) => url.includes("/uses"))
    await pickFrom("More for Hall", "Remove room")
    expect(await screen.findByText("The calendar is down.")).toBeTruthy()
    expect(screen.queryByRole("alertdialog")).toBeNull()
  })

  it("are only for whoever runs the studio to change", async () => {
    await openAnnex("omar")
    expect(screen.getByRole("button", { name: "Open in Maps" })).toBeTruthy()
    for (const name of [
      "Add room",
      "More for Hall",
      "Edit location",
      "Change opening hours",
      "Add a closed day or other hours"
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull()
    }
  })
})
