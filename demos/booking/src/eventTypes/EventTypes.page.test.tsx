import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, pickFrom, press, rowsOf } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp } from "../../test/studio"
import { allow, refuse } from "../../test/visit"

stopTheClock()

const titlesIn = async (table: string) => (await rowsOf(table)).map(([title]) => title)

/** A studio with a lesson and a class on its booking page, open on the list of both. */
async function openList(who: "ada" | "omar" = "ada") {
  const studio = await openStudio()
  await studio.addLesson()
  const { seriesId, dates } = await studio.addClass()
  /** What anyone can book. */
  const offers = async () => {
    const [{ eventTypes }, { series }] = await Promise.all([
      studio.scheduling.listEventTypes({ orgId: studio.orgId }, studio.as(null)),
      studio.scheduling.listSeries({ orgId: studio.orgId, hasEventType: false }, studio.as(null))
    ])
    return [...eventTypes, ...series].map(({ title }) => title)
  }
  const router = await openPage(studio, "/event-types", who)
  await screen.findByRole("switch", { name: "Piano lesson is on your booking page" })
  return { studio, seriesId, dates, offers, router }
}

describe("the list of event types", () => {
  it("says how long each one is, where, and how it’s booked", async () => {
    const studio = await openStudio()
    await studio.addLesson({ title: "Trial lesson", durationMinutes: 30, location: "Studio 2" })
    await studio.addLesson({ title: "Audition", durationMinutes: 60, requiresConfirmation: true })
    await studio.addLesson({ title: "Coaching", recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    await studio.addClass({ capacity: null, waitlist: null })
    await studio.addClass({
      title: "Choir",
      startTime: "2027-01-13T18:00",
      recurrence: "FREQ=WEEKLY;COUNT=4",
      bookedAsWhole: true,
      capacity: 20
    })
    await studio.addClass({
      title: "Harp",
      startTime: "2027-01-14T18:00",
      recurrence: "FREQ=WEEKLY;COUNT=4",
      capacity: 1
    })
    await openPage(studio, "/event-types", "ada")
    await screen.findByRole("link", { name: "Trial lesson" })

    const about = Object.fromEntries(
      (await rowsOf("One-on-one")).map(([title, length, , where, booking]) => [title, [length, where, booking]])
    )
    expect(about).toEqual({
      "Trial lesson": ["30 minutes", "Studio 2", "Right away"],
      Audition: ["1 hour", "", "Host confirms"],
      Coaching: ["45 minutes", "", "Once or weekly"]
    })
    expect((await rowsOf("Classes")).map(([title, seats, , , signUpFor]) => [title, seats, signUpFor])).toEqual([
      ["Beginner guitar", "No limit on seats", "Any date"],
      ["Choir", "20 seats", "Whole class"],
      ["Harp", "1 seat", "Any date"]
    ])
  })

  it("names the room that a lesson is in, with its building", async () => {
    const studio = await openStudio()
    const { roomIds } = await studio.addLocation()
    await studio.addLesson({ title: "Drum lesson", resourceIds: [roomIds[1]!] })
    await openPage(studio, "/event-types", "ada")
    await screen.findByRole("link", { name: "Drum lesson" })
    expect((await rowsOf("One-on-one")).map(([title, , , where]) => [title, where])).toEqual([
      ["Drum lesson", "Drum room, The Annex"]
    ])
  })

  it("says what to do when there are none", async () => {
    await openPage(await openStudio(), "/event-types", "ada")
    expect(await screen.findByText("Nothing to book yet. Make an event type, such as a trial lesson.")).toBeTruthy()
    expect(screen.getByText("No classes yet. Make one, and people sign up.")).toBeTruthy()
  })

  it("leads to the form for a lesson or a class", async () => {
    const { router } = await openList()
    await pickFrom("New", "Class")
    await waitFor(() => expect(router.state.location.pathname).toBe("/classes/new"))
  })

  it.each(["Piano lesson", "Beginner guitar"])("takes %s off the booking page and puts it back", async (title) => {
    const { offers } = await openList()
    const turn = () => click(screen.getByRole("switch", { name: `${title} is on your booking page` }))

    await turn()
    await screen.findByText(`${title} is off your booking page`)
    expect(await offers()).not.toContain(title)

    await turn()
    await screen.findByText(`${title} is on your booking page`)
    expect(await offers()).toContain(title)
  })

  it("leaves an event type as it was when a change is refused, and says why", async () => {
    const { offers } = await openList()
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await click(screen.getByRole("switch", { name: "Piano lesson is on your booking page" }))
    expect(await screen.findByText("The calendar is down.")).toBeTruthy()
    allow()
    expect(await offers()).toContain("Piano lesson")
    expect(screen.getByRole("switch", { name: "Piano lesson is on your booking page", checked: true })).toBeTruthy()
  })

  it("copies the address people book at", async () => {
    await openList()
    await press("Copy the link to Beginner guitar")
    await screen.findByText("Link copied")
    expect(await navigator.clipboard.readText()).toBe("http://booking.localhost/book/hollis-street/beginner-guitar")
  })

  it("archives an event type once that’s confirmed, and brings it back", async () => {
    const { offers } = await openList()
    await pickFrom("More for Piano lesson", "Archive")
    await screen.findByRole("alertdialog", { name: "Archive Piano lesson?" })
    await press("Keep it")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await offers()).toContain("Piano lesson")

    await pickFrom("More for Piano lesson", "Archive")
    await press("Archive")
    await waitFor(async () => expect(await titlesIn("Archived")).toEqual(["Piano lesson"]))
    expect(await offers()).toEqual(["Beginner guitar"])

    await press("Restore")
    await waitFor(async () => expect(await titlesIn("One-on-one")).toEqual(["Piano lesson"]))
    expect(await offers()).toContain("Piano lesson")
    expect(screen.queryByRole("table", { name: "Archived" })).toBeNull()
  })

  it("cancels a class once that’s confirmed, and tells everyone in it", async () => {
    const { studio, dates } = await openList()
    await signUp(studio, dates[0]!, "Kofi Mensah")
    await signUp(studio, dates[2]!, "Julia Robinson")
    await studio.readEmails()

    await pickFrom("More for Beginner guitar", "Cancel class")
    const question = await screen.findByRole("alertdialog", { name: "Cancel Beginner guitar?" })
    await click(within(question).getByRole("button", { name: "Cancel class" }))

    expect(await screen.findByText("No classes yet. Make one, and people sign up.")).toBeTruthy()
    const emails = (await studio.readEmails()).map(({ to, subject }) => `${to}: ${subject}`)
    expect(emails.toSorted()).toEqual([
      "julia@example.com: Cancelled: Beginner guitar",
      "kofi@example.com: Cancelled: Beginner guitar"
    ])
  })

  it("lets someone who only teaches look, and not change what others host", async () => {
    const { router } = await openList("omar")
    const onPage = screen.getByRole("switch", { name: "Piano lesson is on your booking page" })
    expect(onPage.getAttribute("aria-disabled")).toBe("true")

    await press("More for Piano lesson")
    await screen.findByRole("menu")
    expect(screen.getAllByRole("menuitem").map(({ textContent }) => textContent)).toEqual([
      "Open the booking page",
      "See the details"
    ])
    await click(screen.getByRole("menuitem", { name: "See the details" }))
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/event-types\/./))
  })
})
