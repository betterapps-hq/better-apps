import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, pick, press } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, signUp } from "../../test/studio"

stopTheClock()

/** What a day of the week has on it, each as its words. */
const entriesOn = async (day: string) => {
  const heading = await screen.findByRole("heading", { name: day })
  return within(heading.closest("li")!)
    .queryAllByRole("link")
    .map((link) => [...link.children].map(({ textContent }) => textContent))
}

/** A week with a lesson that's over, one that waits for an answer, and a class. */
async function withWeek() {
  const studio = await openStudio()
  const { id: piano } = await studio.addLesson()
  const { id: audition } = await studio.addLesson({ title: "Audition", requiresConfirmation: true }, "omar")
  const { seriesId, dates } = await studio.addClass({ startTime: "2027-01-05T18:00" })
  await studio.bookLesson(piano, "Robin Vale", "2027-01-04T09:45")
  await studio.bookLesson(audition, "Kofi Mensah", "2027-01-06T09:45")
  await signUp(studio, dates[0]!, "Julia Robinson")
  await studio.goTo("2027-01-04T12:00")
  return { studio, seriesId, dateId: dates[0]! }
}

describe("the calendar", () => {
  it("says which lessons are over or wait for an answer, and how full classes are", async () => {
    const { studio } = await withWeek()
    await openPage(studio, "/", "ada")
    await screen.findByRole("link", { name: /Robin Vale/ })
    expect(await entriesOn("Monday, January 4")).toEqual([["Robin Vale", "Piano lesson", "9:45 to 10:30 AM, over"]])
    expect(await entriesOn("Tuesday, January 5")).toEqual([["Beginner guitar", "1 of 2 coming", "6:00 to 7:30 PM"]])
    expect(await entriesOn("Wednesday, January 6")).toEqual([
      ["Kofi Mensah", "Audition", "9:45 to 10:30 AM, to confirm"]
    ])
    expect(await entriesOn("Thursday, January 7")).toEqual([])
  })

  it("shows one host’s week, and everyone’s again", async () => {
    const { studio } = await withWeek()
    const router = await openPage(studio, "/", "ada")
    await screen.findByRole("link", { name: /Robin Vale/ })
    await pick("Host", "Omar Haddad")
    await waitFor(() => expect(screen.queryByRole("link", { name: /Robin Vale/ })).toBeNull())
    expect(screen.getByRole("link", { name: /Kofi Mensah/ })).toBeTruthy()
    expect(router.state.location.search).toEqual({ host: "omar" })

    await pick("Host", "All hosts")
    expect(await screen.findByRole("link", { name: /Robin Vale/ })).toBeTruthy()
    expect(router.state.location.search).toEqual({})
  })

  it("goes a week back, ahead and to today", async () => {
    const { studio } = await withWeek()
    await openPage(studio, "/?week=2027-01-13", "ada")
    expect(await entriesOn("Tuesday, January 12")).toEqual([["Beginner guitar", "0 of 2 coming", "6:00 to 7:30 PM"]])
    await press("Next week")
    await screen.findByRole("heading", { name: "Monday, January 18" })
    await press("Previous week")
    await screen.findByRole("heading", { name: "Monday, January 11" })
    await press("Today")
    expect(await screen.findByRole("link", { name: /Robin Vale/ })).toBeTruthy()
  })

  it("opens a class on the date that was picked", async () => {
    const { studio, seriesId, dateId } = await withWeek()
    const router = await openPage(studio, "/", "ada")
    await click(await screen.findByRole("link", { name: /Beginner guitar/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}`))
    expect(router.state.location.search).toEqual({ date: dateId })
    expect(await screen.findByRole("heading", { name: "Tuesday, January 5" })).toBeTruthy()
  })
})
