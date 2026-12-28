import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { click, openPage, pick, press, rowsOf, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio } from "../../test/studio"

stopTheClock()

async function fillIn(name: string, email: string) {
  await screen.findByLabelText(labelled("Name"))
  await type("Name", name)
  await type("Email", email)
}

describe("booking for someone else", () => {
  it("books a time while they’re on the phone, and emails them", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    await openPage(studio, "/bookings", "ada")
    await press("New booking")
    expect(await screen.findByRole("button", { name: "Pick a time first" })).toHaveProperty("disabled", true)
    await press("11:15 AM")
    await fillIn("Kofi Mensah", "kofi@example.com")
    await press("Book Mon, Jan 4, 11:15 AM")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(async () =>
      expect((await rowsOf("Bookings")).map((cells) => cells.slice(0, 4))).toEqual([
        ["Kofi Mensah", "Piano lesson", "Today, 11:15 AM", "Ada"]
      ])
    )
    expect(await studio.readEmails()).toMatchObject([
      { to: "kofi@example.com", subject: "You’re booked: Piano lesson" }
    ])
  })

  it("books the same time each week, but for the weeks that someone else has", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 3 })
    await studio.bookLesson(id, "Julia Robinson", "2027-01-11T11:15")
    await openPage(studio, "/bookings", "ada")
    await press("New booking")
    await pick("How often", "Weekly, 3 times")
    await press("11:15 AM")
    await fillIn("Kofi Mensah", "kofi@example.com")
    await press("Book Mon, Jan 4, 11:15 AM")
    expect(await screen.findByText("Mon, Jan 11 isn’t free at this time.")).toBeTruthy()
    await press("Book the other 2")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const { bookings } = await studio.scheduling.listBookings({ search: "kofi" }, studio.as("ada"))
    expect(bookings[0]?.events.map(({ startTime }) => startTime.toISOString())).toEqual([
      "2027-01-04T11:15:00.000Z",
      "2027-01-18T11:15:00.000Z"
    ])
  })

  it("starts over when another event type is picked", async () => {
    const studio = await openStudio()
    await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 3 })
    await studio.addLesson({ title: "Audition", durationMinutes: 60 })
    await openPage(studio, "/", "ada")
    await press("New")
    await pick("Event type", "Piano lesson")
    await pick("How often", "Weekly, 3 times")
    await press("9:45 AM")
    await screen.findByRole("button", { name: "Book Mon, Jan 4, 9:45 AM" })

    await pick("Event type", "Audition")
    expect(await screen.findByRole("button", { name: "Pick a time first" })).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "How often" }).textContent).toContain("Once")
  })

  it("is only for its hosts and whoever runs the organization", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    await openPage(studio, "/bookings", "omar")
    await press("New booking")
    await press("9:45 AM")
    expect(
      await screen.findByText("Only its hosts, or someone who runs the organization, can book this for someone else.")
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Book Mon, Jan 4, 9:45 AM" })).toHaveProperty("disabled", true)
  })

  it("asks for an event type first when there are none", async () => {
    await openPage(await openStudio(), "/bookings", "ada")
    await press("New booking")
    expect(await screen.findByText("Make an event type first, so there’s something to book.")).toBeTruthy()
    await click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})
