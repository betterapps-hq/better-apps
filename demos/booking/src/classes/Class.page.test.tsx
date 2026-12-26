import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press, rowsOf, type } from "../../test/page"
import { at, openStudio, signUp, stopTheClock } from "../../test/studio"

stopTheClock()

/** A class whose first date is full, with two people waiting. The first of them left and came back, so is last now. */
async function withWaitlist() {
  const studio = await openStudio()
  const { seriesId, dates } = await studio.addClass({ capacity: 1 })
  const eventId = dates[0]!
  const [, julia] = await signUp(studio, eventId, "Kofi Mensah", "Julia Robinson", "Sam Okafor")
  await studio.scheduling.cancelBooking({ bookingId: julia!.bookingId }, studio.as("grace"))
  await signUp(studio, eventId, "Julia Robinson")
  await studio.readEmails()
  return { studio, seriesId, dates, eventId }
}

const waiting = () =>
  screen
    .getAllByRole("button", { name: /^Give a seat to/ })
    .map((button) => button.getAttribute("aria-label")?.replace("Give a seat to ", ""))

describe("a class's page", () => {
  it("lists who’s waiting by their place in line, and gives them seats", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await screen.findByRole("button", { name: "Give a seat to Sam Okafor" })
    expect(waiting()).toEqual(["Sam Okafor", "Julia Robinson"])

    await press("Give a seat to Sam Okafor")

    await waitFor(() => expect(waiting()).toEqual(["Julia Robinson"]))
    expect((await rowsOf("Dates of Beginner guitar"))[0]?.[1]).toContain("2 of 1")
    expect((await studio.readEmails()).map(({ to }) => to)).toEqual(["sam@example.com"])
  })

  it("cancels the date that’s open and brings it back, with an email for each", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")

    await press("Cancel date")
    await press("Cancel this date")
    expect(await screen.findByText("This date is cancelled.")).toBeTruthy()
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Cancelled: Beginner guitar"
    )

    await press("Bring it back")
    await screen.findByRole("button", { name: "Cancel date" })
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Back on: Beginner guitar"
    )
  })

  it("moves the date that’s open, and tells the people on it", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await press("Move date")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    click(within(dialog).getByRole("button", { name: /January 14/ }))
    click(within(dialog).getByRole("button", { name: "Move date" }))

    await waitFor(async () =>
      expect((await rowsOf("Dates of Beginner guitar")).map(([day]) => day)).toContain("Thu, Jan 14")
    )
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Moved: Beginner guitar"
    )
    // It's still the one that's open.
    expect(screen.getByRole("heading", { name: "Thursday, January 14" })).toBeTruthy()
  })

  it("shows how many are coming, and not who, to people who don’t host it", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "omar")
    expect(await screen.findByText(/1 person coming/)).toBeTruthy()
    expect(document.body.textContent).not.toContain("Kofi")
    expect(screen.queryByRole("button", { name: "Cancel date" })).toBeNull()
  })
})

describe("checking people in", () => {
  it("marks who’s here, and adds someone who walks in", async () => {
    const { studio, seriesId, eventId } = await withWaitlist()
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${eventId}`, "grace")

    click(await screen.findByRole("checkbox", { name: "Kofi Mensah is here" }))
    await screen.findByText(/1 of 1 are here/)
    await press("Add someone")
    await screen.findByLabelText("Name")
    type("Name", "Ines Duarte")
    await press("Add to class")

    await screen.findByText(/2 of 2 are here/)
    const { attendees } = await studio.scheduling.listAttendees({ eventId }, studio.as("grace"))
    expect(attendees.map(({ name, attended }) => [name, attended])).toEqual(
      expect.arrayContaining([
        ["Kofi Mensah", true],
        ["Ines Duarte", true]
      ])
    )
  })
})

describe("the form for a new class", () => {
  it("makes the class it describes", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/classes/new", "grace")
    await screen.findByLabelText("Name")
    type("Name", "Choir")
    await press("Wednesday")
    await press("Create class")

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/classes\/(?!new)/))
    const { series } = await studio.scheduling.listSeries({ orgId: studio.orgId }, studio.as("grace"))
    expect(series).toMatchObject([{ title: "Choir", isPublic: true, timeZone: "Europe/London" }])
    expect(at("2027-01-04T08:00") < new Date(series[0]!.firstStartTime)).toBe(true)
  })
})
