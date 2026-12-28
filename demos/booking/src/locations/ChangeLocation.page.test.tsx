import { screen, waitFor, within } from "@testing-library/react"
import type { Window } from "happy-dom"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { dialogCalled, dialogCloses, openAnnex } from "../../test/annex"
import { labelled } from "../../test/labelled"
import { click, pick, pickFrom, press, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

describe("a building", () => {
  it("changes its name and where it is", async () => {
    const { saved } = await openAnnex()
    await press("Edit location")
    const dialog = await dialogCalled("Edit location")
    await type("Name", "The Barn")
    await type("Address", "5 Mill Lane, London N1 6BE")
    await type("How to find it", "")
    await click(dialog.getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("heading", { level: 1, name: "The Barn" })).toBeTruthy()
    expect(screen.getByText("5 Mill Lane, London N1 6BE")).toBeTruthy()
    expect(await saved()).toMatchObject({ name: "The Barn", address: "5 Mill Lane, London N1 6BE", directions: "" })
  })

  it("keeps what was filled in when it isn’t saved", async () => {
    await openAnnex()
    await press("Edit location")
    const dialog = await dialogCalled("Edit location")
    await type("Name", "The Barn")
    refuse("The studio is down.", ({ method }) => method === "PATCH")
    await click(dialog.getByRole("button", { name: "Save" }))
    expect((await dialog.findByRole("alert")).textContent).toBe("The studio is down.")
    expect(screen.getByLabelText<HTMLInputElement>(labelled("Name")).value).toBe("The Barn")
    await click(dialog.getByRole("button", { name: "Cancel" }))
    await dialogCloses()
    expect(screen.getByRole("heading", { level: 1, name: "The Annex" })).toBeTruthy()
  })

  it("goes with its rooms once nothing is in any of them", async () => {
    const { router, studio, saved } = await openAnnex("ada", async ({ studio: made, hall }) =>
      made.addClass({ resourceIds: [hall] })
    )
    await press("Edit location")
    await press("Remove location")
    const dialog = await dialogCalled("The Annex is still in use")
    expect(dialog.getAllByRole("listitem").map(wordsIn)).toEqual(["Beginner guitarTuesdays, until Feb 2"])
    await click(
      within(dialog.getByRole("link").closest("[role=dialog]")!).getAllByRole("button", { name: "Close" })[0]!
    )
    await dialogCloses()
    expect((await saved())!.rooms).toHaveLength(2)

    await studio.goTo("2027-02-03T09:00")
    await press("Edit location")
    await press("Remove location")
    await click(
      within(await screen.findByRole("alertdialog", { name: "Remove The Annex?" })).getByRole("button", {
        name: "Remove"
      })
    )
    expect(await screen.findByRole("heading", { name: "Add the places you teach" })).toBeTruthy()
    expect(router.state.location.pathname).toBe("/locations")
    expect(await saved()).toBeUndefined()
  })
})

describe("a building’s opening hours", () => {
  it("change, and its rooms can only be booked in the new ones", async () => {
    const { studio, hall, saved } = await openAnnex()
    await press("Change opening hours")
    const dialog = await dialogCalled("Opening hours")
    await click(dialog.getByRole("switch", { name: "Saturday is open" }))
    await pick("Monday, to", "1:00 PM")
    await press("Add hours on Monday")
    await click(dialog.getByRole("button", { name: "Save" }))
    await screen.findByText("Opening hours saved")
    await dialogCloses()
    const { schedule } = (await saved())!
    expect(schedule.hours.SA ?? []).toEqual([])
    expect(schedule.hours.MO).toEqual([
      ["10:00", "13:00"],
      ["14:00", "17:00"]
    ])
    const { slots } = await studio.scheduling.getAvailability(
      { resourceIds: [hall], from: at("2027-01-09T00:00"), to: at("2027-01-12T00:00") },
      studio.as("omar")
    )
    expect(slots.map(({ startTime, endTime }) => [startTime, endTime])).toEqual([
      [at("2027-01-11T10:00"), at("2027-01-11T13:00")],
      [at("2027-01-11T14:00"), at("2027-01-11T17:00")]
    ])
  })

  it("say why they weren’t saved", async () => {
    await openAnnex()
    await press("Change opening hours")
    const dialog = await dialogCalled("Opening hours")
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await click(dialog.getByRole("button", { name: "Save" }))
    expect((await dialog.findByRole("alert")).textContent).toBe("The calendar is down.")
  })

  it("have days it’s closed, until those are taken off again", async () => {
    const { saved } = await openAnnex("grace")
    await press("Add a closed day or other hours")
    const dialog = await dialogCalled("Add a closed day or other hours")
    await click(dialog.getByRole("button", { name: /January 20/ }))
    await click(dialog.getByRole("button", { name: /January 22/ }))
    expect(dialog.getByRole("switch", { name: "Closed all day" })).toBeTruthy()
    await type("Note", "new floor")
    await click(dialog.getByRole("button", { name: "Add" }))
    await dialogCloses()
    const changes = within(screen.getByRole("heading", { name: "Closed days and other hours" }).closest("section")!)
    await waitFor(() =>
      expect(changes.getAllByRole("listitem").map(wordsIn)).toEqual(["Jan 20 to 22Closed, new floor"])
    )

    await press("Remove Jan 20 to 22")
    await press("Keep it")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await press("Remove Jan 20 to 22")
    await press("Remove")
    await screen.findByText("Jan 20 to 22 is as usual again")
    expect(await changes.findByText("Nothing coming up.")).toBeTruthy()
    expect((await saved())!.schedule.overrides).toEqual([])
  })

  it("keep a day that someone else closed meanwhile", async () => {
    const { studio, saved } = await openAnnex()
    const scheduleId = (await saved())!.schedule.id
    const training = { from: "2027-01-15", to: "2027-01-15", hours: [], note: "Training" }
    const holiday = { from: "2027-01-20", to: "2027-01-20", hours: [], note: null }
    await studio.scheduling.updateSchedule({ scheduleId, overrides: [training] }, studio.as("grace"))

    await press("Add a closed day or other hours")
    const dialog = await dialogCalled("Add a closed day or other hours")
    await click(dialog.getByRole("button", { name: /January 20/ }))
    await click(dialog.getByRole("button", { name: "Add" }))
    await dialogCloses()
    expect((await saved())!.schedule.overrides).toEqual([training, holiday])

    await studio.scheduling.updateSchedule(
      { scheduleId, overrides: [training, holiday, { ...holiday, from: "2027-02-01", to: "2027-02-02" }] },
      studio.as("grace")
    )
    await press(/^Remove .*Jan 20$/)
    await press("Remove")
    await screen.findByText(/Jan 20 is as usual again$/)
    expect((await saved())!.schedule.overrides.map(({ from }) => from)).toEqual(["2027-01-15", "2027-02-01"])
  })

  it("keep the days in the dialog when they aren’t saved", async () => {
    await openAnnex()
    await press("Add a closed day or other hours")
    const dialog = await dialogCalled("Add a closed day or other hours")
    await click(dialog.getByRole("button", { name: /January 20/ }))
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await click(dialog.getByRole("button", { name: "Add" }))
    expect((await dialog.findByRole("alert")).textContent).toBe("The calendar is down.")
  })
})

describe("on a phone", () => {
  const resizeTo = (width: number) => (window as unknown as Window).happyDOM.setViewport({ width })
  afterEach(() => resizeTo(1024))

  it("a building has a menu, and its dialogs come up from the bottom", async () => {
    resizeTo(390)
    const { saved } = await openAnnex()
    await pickFrom("More for The Annex", "Edit location")
    const sheet = await dialogCalled("Edit location")
    await type("Name", "The Barn")
    await click(sheet.getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("heading", { level: 1, name: "The Barn" })).toBeTruthy()
    await dialogCloses()
    expect(await saved()).toMatchObject({ name: "The Barn" })

    await press("Add room")
    await click((await dialogCalled("Add a room")).getByRole("button", { name: "Close" }))
    await dialogCloses()
    expect((await saved())!.rooms).toHaveLength(2)
  })
})
