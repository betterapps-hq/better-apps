import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, pickFrom, press, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio } from "../../test/studio"

stopTheClock()

const home = "/book/hollis-street"
const items = async (part: string) =>
  within(await screen.findByRole("region", { name: part }))
    .getAllByRole("listitem")
    .map((item) => {
      const onDesktop = item.cloneNode(true) as Element
      onDesktop.querySelectorAll(".phone-only").forEach((part) => part.remove())
      return wordsIn(onDesktop)
    })

describe("what an organization offers", () => {
  it("is its public lessons and classes, each leading to its page", async () => {
    const studio = await openStudio()
    await studio.addLesson({ description: "For any age.", location: "Studio 1", isLocationPublic: true })
    await studio.addLesson({ title: "Staff meeting", isPublic: false })
    await studio.addClass({ location: "Studio 2", isLocationPublic: true })
    await studio.addClass({ title: "Drums", location: "Grace’s house" })
    await studio.addClass({ title: "Band practice", isPublic: false })
    // Its own people see what everyone else does.
    const router = await openPage(studio, home, "ada")
    expect(await screen.findByRole("heading", { name: "Book a lesson or join a class" })).toBeTruthy()
    expect(screen.getByText("With Ada and Grace at Hollis Street Music")).toBeTruthy()
    expect(await items("One-on-one")).toEqual(["Piano lessonFor any age.45 minStudio 1Pick a time"])
    expect((await items("Classes")).toSorted()).toEqual([
      "Beginner guitarTuesdays, 6:00 to 7:30 PM, any dateStudio 22 seats left on Jan 12Sign up",
      // Only people who sign up see where this one is.
      "DrumsTuesdays, 6:00 to 7:30 PM, any date2 seats left on Jan 12Sign up"
    ])
    await click(screen.getByRole("button", { name: "Pick a time Piano lesson" }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`${home}/piano-lesson`))
  })

  it("says what’s left in a class that starts after a hundred dates of another", async () => {
    const studio = await openStudio()
    await studio.addClass({ title: "Open practice", recurrence: "FREQ=DAILY;COUNT=120", capacity: 5 })
    await studio.addClass({ title: "Summer choir", startTime: "2027-06-01T18:00" })
    await openPage(studio, home, null)
    expect((await items("Classes")).toSorted()).toEqual([
      expect.stringMatching(/^Open practice.*5 seats left on Jan 12Sign up$/),
      expect.stringMatching(/^Summer choir.*2 seats left on Jun 1Sign up$/)
    ])
  })

  it("says how many seats a whole class has left, and what to do when it’s full", async () => {
    const studio = await openStudio()
    const whole = { bookedAsWhole: true, capacity: 1 }
    const { seriesId: full } = await studio.addClass({ ...whole, title: "Choir" })
    const { seriesId: closed } = await studio.addClass({ ...whole, title: "Drums", waitlist: null })
    await studio.addClass({ ...whole, title: "Flute" })
    await studio.addClass({ ...whole, title: "Harp", capacity: null, waitlist: null, timeZone: "America/New_York" })
    for (const seriesId of [full, closed]) {
      await studio.scheduling.book({ seriesId, ...guestCalled("Kofi Mensah") }, studio.as(null))
    }
    await openPage(studio, home, null)
    expect(await screen.findByRole("heading", { name: "Join a class" })).toBeTruthy()
    const when = "Tuesdays, 6:00 to 7:30 PM"
    expect((await items("Classes")).toSorted()).toEqual([
      `Choir${when}, whole courseFullJoin waitlist`,
      `Drums${when}, whole courseFullSee dates`,
      `Flute${when}, whole course1 seat leftSign up`,
      `Harp${when} in New York, whole courseOpenSign up`
    ])
  })

  it("can be only lessons, or nothing yet", async () => {
    const studio = await openStudio()
    await openPage(studio, home, null)
    expect(await screen.findByText("Hollis Street Music has nothing to book right now.")).toBeTruthy()
    await studio.addLesson()
    await openPage(studio, home, null)
    expect(await screen.findByRole("heading", { name: "Pick what to book" })).toBeTruthy()
    expect(screen.queryByRole("region", { name: "Classes" })).toBeNull()
  })

  it("has a menu on a phone", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, home, null)
    await pickFrom("Menu", "Your bookings")
    await waitFor(() => expect(router.state.location.pathname).toBe(`${home}/bookings`))
    await pickFrom("Menu", "Book")
    await waitFor(() => expect(router.state.location.pathname).toBe(home))
  })
})

describe("an address with nothing at it", () => {
  it.each(["/book/hollis-street/harp-lesson", "/book/hollis-street/bookings/nope"])(
    "leads a guest at %s to what they can book",
    async (path) => {
      const studio = await openStudio()
      const router = await openPage(studio, path, null)
      expect(await screen.findByText("There’s nothing here")).toBeTruthy()
      await press("See what you can book")
      await waitFor(() => expect(router.state.location.pathname).toBe(home))
    }
  )

  it("doesn’t show a private lesson to a visitor", async () => {
    const studio = await openStudio()
    await studio.addLesson({ title: "Staff meeting", isPublic: false })
    await openPage(studio, `${home}/staff-meeting`, null)
    expect(await screen.findByText("There’s nothing here")).toBeTruthy()
    expect(document.body.textContent).not.toContain("Staff meeting")
  })

  it("leads a host to their calendar", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/classes/nope", "ada")
    expect(await screen.findByText("The page may have moved, or the link may be wrong.")).toBeTruthy()
    await press("Go to your calendar")
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
  })

  it("isn’t anybody’s booking page", async () => {
    const studio = await openStudio()
    await openPage(studio, "/book/nobody", null)
    expect(await screen.findByText("There’s nothing here")).toBeTruthy()
  })
})
