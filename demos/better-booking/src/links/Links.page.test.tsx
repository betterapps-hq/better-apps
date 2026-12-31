import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { labelled } from "../../test/labelled"
import { click, openPage, pick, pickFrom, press, rowsOf, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openStudio } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

/** A studio whose guitar class is shared on a poster. */
async function withLink() {
  const studio = await openStudio()
  const { id: lessonId } = await studio.addLesson()
  const { seriesId } = await studio.addClass()
  const { link } = await studio.app.api.shortLinks.create(
    {
      code: "guitar",
      target: { subjectType: schedulingSubjectTypes.series, subjectId: seriesId },
      owner: "org",
      metadata: { sharedOn: "Library poster" }
    },
    studio.as("ada")
  )
  /** Where the link leads a visitor, or the status it answers with. */
  const follow = async () => {
    const response = await studio.app.handler(new Request(link.shortUrl!, { redirect: "manual" }))
    return response.headers.get("location") ?? response.status
  }
  return { studio, lessonId, seriesId, link, follow }
}

/** The links' address, page, place and clicks. */
const links = async () => (await rowsOf("Links")).map((cells) => cells.slice(0, 4))

describe("an organization's links", () => {
  it("lead to the page they’re made for, at the address someone gives them", async () => {
    const { studio } = await withLink()
    await openPage(studio, "/links", "grace")
    await press("New link")
    await screen.findByRole("dialog", { name: "New link" })
    await pick("Goes to", "Beginner guitar")
    await type("Shared on", "Café flyers")
    await type("Address", "strings")
    await press("Create link")

    await waitFor(async () => expect(await links()).toHaveLength(2))
    expect((await links())[0]).toEqual(["btap.app/s/strings", "Beginner guitar", "Café flyers", "0 clicks"])
    const response = await studio.app.handler(
      new Request("http://btap.app.booking.localhost/s/strings", { redirect: "manual" })
    )
    expect(response.headers.get("location")).toBe(
      "http://booking.localhost/book/hollis-street/beginner-guitar?via=strings"
    )
  })

  it("keep their form open when an address is taken", async () => {
    const { studio } = await withLink()
    await openPage(studio, "/links", "ada")
    await press("New link")
    const dialog = await screen.findByRole("dialog", { name: "New link" })
    await type("Shared on", "Newsletter")
    await type("Address", "guitar")
    await press("Create link")
    expect(await within(dialog).findByRole("alert")).toBeTruthy()
    expect(within(dialog).getByLabelText<HTMLInputElement>(labelled("Shared on")).value).toBe("Newsletter")
  })

  it("change where they’re shared, and nothing else", async () => {
    const { studio, follow } = await withLink()
    const before = await follow()
    await openPage(studio, "/links", "ada")
    await pickFrom("More for /s/guitar", "Change")
    const dialog = await screen.findByRole("dialog", { name: "Change link" })
    expect(within(dialog).queryByLabelText("Address")).toBeNull()
    await type("Shared on", "Bus stop")
    await press("Save changes")

    await waitFor(async () => expect((await links())[0]?.slice(1, 3)).toEqual(["Beginner guitar", "Bus stop"]))
    expect(await follow()).toBe(before)
  })

  it("turn off and on", async () => {
    const { studio, follow } = await withLink()
    const open = await follow()
    await openPage(studio, "/links", "ada")

    await pickFrom("More for /s/guitar", "Turn off")
    await waitFor(async () => expect((await links())[0]?.[0]).toContain("Off"))
    expect(await follow()).toBe(404)

    await pickFrom("More for /s/guitar", "Turn on")
    await waitFor(async () => expect((await links())[0]?.[0]).not.toContain("Off"))
    expect(await follow()).toBe(open)
  })

  it("are deleted only once someone says so", async () => {
    const { studio, follow } = await withLink()
    await openPage(studio, "/links", "ada")
    await pickFrom("More for /s/guitar", "Delete")
    await press("Keep it")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await links()).toHaveLength(1)

    await pickFrom("More for /s/guitar", "Delete")
    await press("Delete link")
    expect(await screen.findByText("No links yet. Make one for each place you share.")).toBeTruthy()
    expect(await follow()).toBe(404)
  })

  it("are copied, or shown to copy where the browser won’t", async () => {
    const { studio } = await withLink()
    await openPage(studio, "/links", "ada")
    await press("Copy /s/guitar")
    await screen.findByText("Link copied")
    expect(await navigator.clipboard.readText()).toBe("http://btap.app.booking.localhost/s/guitar")

    const { writeText } = navigator.clipboard
    navigator.clipboard.writeText = async () => Promise.reject(new Error("Not allowed"))
    try {
      await press("Copy /s/guitar")
      expect(
        await screen.findByText("Couldn’t copy it. Here it is: http://btap.app.booking.localhost/s/guitar")
      ).toBeTruthy()
    } finally {
      navigator.clipboard.writeText = writeText
    }
  })

  it("lead to the bookings that came from them", async () => {
    const { studio, lessonId } = await withLink()
    for (const [name, startTime, via] of [
      ["Kofi Mensah", at("2027-01-05T09:45"), "guitar"],
      ["Julia Robinson", at("2027-01-05T14:15"), undefined]
    ] as const) {
      await studio.scheduling.book(
        { eventTypeId: lessonId, startTime, ...guestCalled(name), additionalFields: via ? { via } : {} },
        studio.as(null)
      )
    }
    await openPage(studio, "/links", "ada")
    await click(await screen.findByRole("link", { name: "See bookings from /s/guitar" }))
    await waitFor(async () =>
      expect((await rowsOf("Bookings")).map(([guest]) => guest)).toEqual([expect.stringContaining("Kofi Mensah")])
    )

    await press(/Show bookings from everywhere/)
    await waitFor(async () => expect(await rowsOf("Bookings")).toHaveLength(2))
  })

  it("leave out the ones in guests’ emails, and look further for the studio’s own", async () => {
    const { studio, lessonId } = await withLink()
    const { booking } = await studio.scheduling.book(
      { eventTypeId: lessonId, startTime: at("2027-01-05T09:45"), ...guestCalled("Kofi Mensah") },
      studio.as(null)
    )
    const target = { subjectType: schedulingSubjectTypes.booking, subjectId: booking.id }
    // More than a page of them, all newer than the studio's own.
    for (let made = 0; made < 60; made += 1) {
      await studio.app.api.shortLinks.create({ target, grantsView: true })
    }
    await openPage(studio, "/links", "ada")
    await waitFor(async () => expect((await links()).map(([address]) => address)).toEqual(["btap.app/s/guitar"]))
  })

  it("say so when a page they lead to is over", async () => {
    const { studio, seriesId } = await withLink()
    await studio.scheduling.cancelSeries({ seriesId }, studio.as("grace"))
    await openPage(studio, "/links", "ada")
    await waitFor(async () => expect((await links())[0]?.[1]).toBe("Something that’s over"))
  })

  it("stay as they were when a change is refused", async () => {
    const { studio } = await withLink()
    await openPage(studio, "/links", "ada")
    await screen.findByRole("button", { name: "More for /s/guitar" })
    refuse("The links are down.", ({ method }) => method !== "GET")
    await pickFrom("More for /s/guitar", "Turn off")
    expect(await screen.findByText("The links are down.")).toBeTruthy()
    expect((await links())[0]?.[0]).not.toContain("Off")
  })
})
