import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { click, openPage, pick, press, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

const turn = async (name: string) => click(await screen.findByRole("switch", { name }))

/** Opens the calendar of a field and picks days in it. */
async function pickDays(field: RegExp, ...days: RegExp[]) {
  await press(field)
  const calendar = await screen.findByRole("dialog")
  for (const day of days) {
    // It opens on the month of the day that's picked, which can be a later one.
    while (!within(calendar).queryByRole("button", { name: day })) {
      await click(within(calendar).getByRole("button", { name: "Go to the Previous Month" }))
    }
    await click(within(calendar).getByRole("button", { name: day }))
  }
  await press(field)
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
}

describe("the form for a new class", () => {
  async function openForm() {
    const studio = await openStudio()
    const router = await openPage(studio, "/classes/new", "grace")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Choir")
    const made = async () => {
      await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/classes\/(?!new)/))
      const { series } = await studio.scheduling.listSeries({ orgId: studio.orgId }, studio.as("grace"))
      const { events } = await studio.scheduling.listEvents({ seriesId: series[0]!.id, limit: 100 }, studio.as("grace"))
      return { series: series[0]!, starts: events.map(({ startTime }) => startTime.toISOString()) }
    }
    return { studio, router, made }
  }

  it("makes the class it describes, but for its days off", async () => {
    const { made } = await openForm()
    await pickDays(/^First date/, /January 12/)
    await press("Thursday")
    await pickDays(/^Until/, /January 22/)
    await pickDays(/^Days off/, /January 14/, /January 19/)
    await pick("Starts", "7:30 PM")
    await pick("Length", "90 minutes")
    // The dates show before it's made.
    const dates = within(screen.getByRole("region", { name: "Dates of this class" }))
    expect(dates.getByRole("heading", { name: "2 dates" })).toBeTruthy()
    expect(dates.getAllByRole("listitem").map(wordsIn)).toEqual(["Tue, Jan 12", "Thu, Jan 21"])
    await press("Create class")

    const { series, starts } = await made()
    expect(series).toMatchObject({
      title: "Choir",
      isPublic: true,
      timeZone: "Europe/London",
      durationMinutes: 90,
      bookedAsWhole: false,
      capacity: 10,
      hosts: [{ userId: "grace" }],
      waitlist: { mustConfirm: true, confirmWithin: 60 },
      metadata: { slug: "choir", question: "" }
    })
    expect(starts).toEqual(["2027-01-12T19:30:00.000Z", "2027-01-21T19:30:00.000Z"])
  })

  it("tells people where it is once they’ve signed up, or everyone when that’s on", async () => {
    for (const isShown of [false, true]) {
      const { studio, made } = await openForm()
      await type("Where", "18 Hollis Street")
      if (isShown) {
        await turn("Show where on the booking page")
      }
      await press("Create class")
      const { series } = await made()
      expect(series.location).toBe("18 Hollis Street")
      const seen = await studio.scheduling.getSeries({ seriesId: series.id }, studio.as(null))
      expect(seen.series.location).toBe(isShown ? "18 Hollis Street" : null)
    }
  })

  it("lets people sign up for the whole class, without a waitlist", async () => {
    const { made } = await openForm()
    await pick("People sign up for", "The whole class")
    await turn("Waitlist")
    await type("Seats", "4")
    await type("Ask people", "Which voice are you?")
    await press("Create class")
    expect((await made()).series).toMatchObject({
      bookedAsWhole: true,
      waitlist: null,
      capacity: 4,
      metadata: { question: "Which voice are you?" }
    })
  })

  it("moves the last date along with the first, and says how many days are off", async () => {
    await openForm()
    await pickDays(/^Until/, /January 22/)
    await pickDays(/^First date/, /January 25/)
    expect(screen.getByRole("button", { name: /^Until/ }).textContent).toContain("Mon, Jan 25")
    expect(screen.getByRole("button", { name: "Monday" })).toHaveProperty("disabled", true)
    expect(screen.getByRole("button", { name: /^Days off/ }).textContent).toContain("None")
  })

  it("keeps what was filled in when it can’t be made, and says why", async () => {
    const { router } = await openForm()
    refuse("The calendar is down.", ({ method }) => method === "POST")
    await press("Create class")
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar is down.")
    expect(screen.getByLabelText<HTMLInputElement>(labelled("Name")).value).toBe("Choir")
    expect(router.state.location.pathname).toBe("/classes/new")
  })

  it("warns about what its host has at the same time", async () => {
    const studio = await openStudio()
    await studio.addClass({ startTime: "2027-01-12T18:30", recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2" })
    await openPage(studio, "/classes/new", "grace")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Choir")
    await pickDays(/^First date/, /January 12/)
    await press("Create class")
    expect(
      await screen.findByText(
        "Its host already has Beginner guitar on Tue, Jan 12, 6:30 PM, and at 1 other time. Both are on the calendar."
      )
    ).toBeTruthy()
  })
})

describe("the form for a class", () => {
  it("changes it on every date that’s ahead", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ location: "Studio 2" })
    await signUp(studio, dates[1]!, "Kofi Mensah")
    const router = await openPage(studio, `/classes/${seriesId}/edit`, "ada")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Guitar for beginners")
    await type("Description", "Chords, strumming and a first song.")
    await type("Where", "")
    await pick("Host", "Omar Haddad")
    await type("Seats", "12")
    await type("Ask people", "")
    await turn("Waitlist")
    await press("Save changes")

    await screen.findByText("Changes saved")
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}`))
    const { events } = await studio.scheduling.listEvents({ seriesId }, studio.as("ada"))
    expect(events.map(({ title, capacity, location }) => [title, capacity, location])).toEqual(
      dates.map(() => ["Guitar for beginners", 12, null])
    )
    const { series } = await studio.scheduling.getSeries({ seriesId }, studio.as("ada"))
    expect(series).toMatchObject({
      description: "Chords, strumming and a first song.",
      hosts: [{ userId: "omar" }],
      waitlist: null,
      metadata: { slug: "beginner-guitar", question: "" }
    })
  })

  it("says why it wasn’t saved, and stays open", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass()
    const router = await openPage(studio, `/classes/${seriesId}/edit`, "grace")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Guitar for beginners")
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await press("Save changes")
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar is down.")
    expect(router.state.location.pathname).toBe(`/classes/${seriesId}/edit`)
  })

  it("is only for whoever hosts it or runs the organization", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass()
    await openPage(studio, `/classes/${seriesId}/edit`, "omar")
    expect(await screen.findByText("You can only change classes you host.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()
  })
})
