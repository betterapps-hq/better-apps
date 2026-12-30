import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio } from "../../test/studio"

stopTheClock()

const address = "/book/hollis-street/bookings"

/** What's in a part of the page, such as "Coming up". */
const listed = async (part: string) =>
  within(await screen.findByRole("region", { name: part }))
    .getAllByRole("listitem")
    .map(wordsIn)

describe("what someone has booked in this browser", () => {
  it("is what’s coming up and what’s over, and each opens", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 4 })
    await studio.bookLesson(id, "Robin Vale", "2027-01-05T09:45", {}, "robin")
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-14T14:15", { recurrenceCount: 2 }, "robin")
    // Somebody else's isn't theirs.
    await studio.bookLesson(id, "Kofi Mensah", "2027-01-13T09:45")
    await studio.goTo("2027-01-06T09:00")
    const router = await openPage(studio, address, "robin")
    expect(await listed("Coming up")).toEqual([
      "Piano lessonThursday, January 14, 2:15 to 3:00 PM, and other datesBooked"
    ])
    expect(await listed("Over")).toEqual(["Piano lessonTuesday, January 5, 9:45 to 10:30 AMDone"])

    const [ahead] = await within(screen.getByRole("region", { name: "Coming up" })).findAllByRole("link")
    await click(ahead!)
    await waitFor(() => expect(router.state.location.pathname).toBe(`${address}/${booking.id}`))
  })

  it("doesn’t call a lesson done while it’s still on", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson()
    await studio.bookLesson(id, "Robin Vale", "2027-01-05T09:45", {}, "robin")
    await studio.goTo("2027-01-05T10:00")
    await openPage(studio, address, "robin")
    expect(await listed("Coming up")).toEqual(["Piano lessonTuesday, January 5, 9:45 to 10:30 AMBooked"])
  })

  it("is only their own for a host too, who sees everyone’s on the host’s pages", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson()
    await studio.bookLesson(id, "Kofi Mensah", "2027-01-13T09:45")
    await studio.bookLesson(id, "Grace Osei", "2027-01-14T09:45", {}, "grace")
    await openPage(studio, address, "grace")
    expect(await listed("Coming up")).toEqual(["Piano lessonThursday, January 14, 9:45 to 10:30 AMBooked"])
  })

  it("says so when nothing’s ahead", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson()
    await studio.bookLesson(id, "Robin Vale", "2027-01-05T09:45", {}, "robin")
    await studio.goTo("2027-01-06T09:00")
    await openPage(studio, address, "robin")
    expect(await screen.findByText("Nothing coming up.")).toBeTruthy()
    expect(await listed("Over")).toHaveLength(1)
  })

  it("leads a visitor who hasn’t booked to what there is", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    const router = await openPage(studio, address, null)
    expect(await screen.findByText(/^Nothing booked in this browser yet/)).toBeTruthy()
    await click(screen.getByRole("button", { name: "See what to book" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/book/hollis-street"))
  })

  it("comes in parts when there’s a lot", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass({ recurrence: "FREQ=DAILY;COUNT=30" })
    for (const eventId of dates.slice(0, 22)) {
      await studio.scheduling.book({ eventId, ...guestCalled("Robin Vale") }, studio.as("robin"))
    }
    await openPage(studio, address, "robin")
    expect(await listed("Coming up")).toHaveLength(20)
    await press("Show more")
    await waitFor(async () => expect(await listed("Coming up")).toHaveLength(22))
  })
})
