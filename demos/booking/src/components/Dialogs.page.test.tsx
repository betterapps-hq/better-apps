import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { openPage, pickFrom, press } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { openStudio, type UserId } from "../../test/studio"

stopTheClock()

interface Ids {
  seriesId: string
  bookingId: string
}

/** Every dialog that asks for something, with its title, who opens it, where and how. */
const dialogs = [
  ["New booking", "ada", () => "/bookings", () => press("New booking")],
  ["Add time off or a change", "ada", () => "/availability", () => press("Add")],
  ["New link", "ada", () => "/links", () => press("New link")],
  ["Add a domain", "ada", () => "/domains", () => press("Add domain")],
  ["New organization", "ada", () => "/", () => pickFrom(/Hollis Street Music/, "New organization")],
  ["Move Tuesday, January 12", "grace", ({ seriesId }) => `/classes/${seriesId}`, () => press("Move date")],
  [
    "Move Monday, January 11",
    "robin",
    ({ bookingId }) => `/book/hollis-street/bookings/${bookingId}`,
    () => press(/^Move/)
  ]
] as const satisfies readonly [string, UserId, (ids: Ids) => string, () => Promise<void>][]

describe("a dialog", () => {
  it.each(dialogs)("closes on Escape without saving anything: %s", async (title, who, pathOf, open) => {
    const studio = await openStudio()
    const { id } = await studio.addLesson()
    const { seriesId } = await studio.addClass()
    const { booking } = await studio.bookLesson(id, "Robin Vale", "2027-01-11T09:45", {}, "robin")
    const writes: string[] = []
    await openPage(studio, pathOf({ seriesId, bookingId: booking.id }), who, {
      answerFirst: ({ method, url }) => {
        if (method !== "GET" && !url.includes("/_serverFn/")) {
          writes.push(`${method} ${url}`)
        }
        return undefined
      }
    })
    await open()
    const dialog = await screen.findByRole("dialog", { name: title })
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(writes).toEqual([])
    // What it was over is back, and it opens again.
    await open()
    expect(await screen.findByRole("dialog", { name: title })).toBeTruthy()
  })
})
