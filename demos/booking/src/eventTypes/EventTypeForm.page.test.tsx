import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { choose, click, openPage, pick, press, tick, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, type UserId } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

const turn = async (name: string) => click(await screen.findByRole("switch", { name }))

describe("the form for a new event type", () => {
  it("puts it on the booking page", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/event-types/new", "ada")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Singing lesson")
    await press("Create event type")
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/event-types\/(?!new)/))

    await openPage(studio, "/book/hollis-street", null)
    await click(await screen.findByRole("button", { name: /Singing lesson/ }))
    expect(await screen.findByRole("list", { name: /Free times/ })).toBeTruthy()
  })
})

describe("the form for an event type", () => {
  async function openForm(
    settings: Parameters<Awaited<ReturnType<typeof openStudio>>["addLesson"]>[0] = {},
    who: UserId = "ada"
  ) {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson(settings)
    await openPage(studio, `/event-types/${eventTypeId}`, who)
    await screen.findByLabelText(labelled("Name"))
    const saved = async () => (await studio.scheduling.getEventType({ eventTypeId }, studio.as("ada"))).eventType
    return { studio, saved }
  }

  it("saves what it’s about, how long it is and its limits", async () => {
    const { saved } = await openForm()
    await type("Name", "Long piano lesson")
    await type("Description", "Scales, and a piece you like.")
    await type("Where", "18 Hollis Street")
    await turn("Show where on the booking page")
    await pick("Length", "1 hour")
    await pick("Notice", "2 days")
    await pick("How far ahead", "30 days")
    await pick("Break after", "15 minutes")
    await pick("Most in a day", "3 per host")
    await turn("Host confirms each one")
    await turn("Can repeat weekly")
    await pick("Up to", "8 weeks")
    await turn("Guests can add files")
    await press("Save changes")

    await screen.findByText("Changes saved")
    expect(await saved()).toMatchObject({
      title: "Long piano lesson",
      description: "Scales, and a piece you like.",
      location: "18 Hollis Street",
      isLocationPublic: true,
      durationMinutes: 60,
      minimumBookingNotice: 2 * 24 * 60,
      availableDaysInFuture: 30,
      bufferAfter: 15,
      maxPerDay: 3,
      requiresConfirmation: true,
      recurrence: "FREQ=WEEKLY",
      maxOccurrences: 8,
      metadata: { slug: "piano-lesson", canAddFiles: true }
    })
  })

  it("clears what’s taken out, and takes limits off", async () => {
    const { saved } = await openForm({
      description: "Scales.",
      location: "Studio 2",
      maxPerDay: 4,
      recurrence: "FREQ=WEEKLY",
      maxOccurrences: 6
    })
    await type("Description", "")
    await type("Where", "")
    await pick("Most in a day", "No limit")
    await turn("Can repeat weekly")
    await press("Save changes")

    await screen.findByText("Changes saved")
    expect(await saved()).toMatchObject({
      description: null,
      location: null,
      maxPerDay: null,
      recurrence: null,
      maxOccurrences: 1
    })
  })

  it("gives it to one person at a time", async () => {
    const { saved } = await openForm()
    await tick("Grace Hopper")
    await press("Save changes")
    await screen.findByText("Changes saved")
    expect((await saved()).hosts.map(({ userId }) => userId)).toEqual(["grace"])
  })

  it("shares it between hosts, and gives it back to one", async () => {
    const { saved } = await openForm()
    await choose("Take turns")
    await tick("Grace Hopper")
    await tick("Omar Haddad")
    await tick("Grace Hopper")
    await press("Save changes")
    await waitFor(async () =>
      expect(await saved()).toMatchObject({
        availabilityMethod: "maxAvailability",
        hosts: [{ userId: "ada" }, { userId: "omar" }]
      })
    )

    await choose("One host")
    await press("Save changes")
    await waitFor(async () => expect((await saved()).hosts.map(({ userId }) => userId)).toEqual(["ada"]))
  })

  it("always has a host, so the last one stays until there’s another", async () => {
    const { saved } = await openForm()
    await choose("Everyone together")
    await tick("Ada Lovelace")
    expect(screen.getByRole("checkbox", { name: "Ada Lovelace", checked: true })).toBeTruthy()

    await tick("Omar Haddad")
    await tick("Ada Lovelace")
    await press("Save changes")
    await waitFor(async () => expect((await saved()).hosts.map(({ userId }) => userId)).toEqual(["omar"]))
  })

  it("says why it wasn’t saved, and keeps what was filled in", async () => {
    const { saved } = await openForm()
    await type("Name", "Organ lesson")
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await press("Save changes")
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar is down.")
    expect(screen.getByLabelText<HTMLInputElement>(labelled("Name")).value).toBe("Organ lesson")
    expect((await saved()).title).toBe("Piano lesson")
  })

  it("copies the address people book at", async () => {
    await openForm()
    expect(screen.getByText("booking.localhost/book/hollis-street/piano-lesson")).toBeTruthy()
    await press("Copy link")
    await screen.findByText("Link copied")
    expect(await navigator.clipboard.readText()).toBe("http://booking.localhost/book/hollis-street/piano-lesson")
  })

  it("only shows someone who doesn’t host it, without the place that’s kept for guests", async () => {
    await openForm({ location: "Ada’s flat" }, "omar")
    expect(screen.getByLabelText(labelled("Name"))).toHaveProperty("disabled", true)
    expect(screen.queryByLabelText("Where")).toBeNull()
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()
  })
})
