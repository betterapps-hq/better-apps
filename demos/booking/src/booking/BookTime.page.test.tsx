import { screen } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { choose, openPage, press, rowsOf, type } from "../../test/page"
import { at, guestCalled, openStudio, signUp, stopTheClock } from "../../test/studio"

stopTheClock()

async function fillIn(name: string) {
  await screen.findByLabelText("Name")
  type("Name", name)
  type("Email", guestCalled(name).email)
}

describe("booking a lesson on its page", () => {
  it("goes from a free time to a booking", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    await openPage(studio, "/book/hollis-street/piano-lesson", null)

    await press("9:45 AM")
    await press("Continue")
    await fillIn("Robin Vale")
    await press("Book this time")

    expect(await rowsOf("Your dates")).toEqual([["Mon, Jan 4", "9:45 to 10:30 AM", "Booked", "MoveCancel"]])
    expect(await studio.readEmails()).toMatchObject([
      { to: "robin@example.com", subject: "You’re booked: Piano lesson" }
    ])
  })

  it("books the other weeks when one is taken", async () => {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    await studio.scheduling.book(
      { eventTypeId, startTime: at("2027-01-11T09:45"), ...guestCalled("Kofi Mensah") },
      studio.as(null)
    )
    await openPage(studio, "/book/hollis-street/piano-lesson?weeks=3", null)

    await press("9:45 AM")
    await press("Continue")
    await fillIn("Robin Vale")
    await press("Book 3 dates")
    await press("Book the other 2")

    expect((await rowsOf("Your dates")).map(([day]) => day)).toEqual(["Mon, Jan 4", "Mon, Jan 18"])
  })

  it("asks the host first when the lesson says so", async () => {
    const studio = await openStudio()
    await studio.addLesson({ requiresConfirmation: true })
    await openPage(studio, "/book/hollis-street/piano-lesson", null)

    await press("9:45 AM")
    await press("Continue")
    await fillIn("Robin Vale")
    await press("Ask for this time")

    expect(await screen.findByText("Waiting for Ada Lovelace")).toBeTruthy()
  })
})

describe("signing up for a class on its page", () => {
  it("puts someone on the waitlist of a full date", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass({ capacity: 1 })
    await signUp(studio, dates[0]!, "Kofi Mensah")
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)

    await choose(/Jan 12/)
    await fillIn("Robin Vale")
    await press("Join the waitlist for Tue, Jan 12")

    expect(await screen.findByText("You’re on the waitlist")).toBeTruthy()
    expect((await rowsOf("Your dates"))[0]?.slice(0, 2)).toEqual(["Tue, Jan 12", "6:00 to 7:30 PM"])
  })

  it("signs someone up for the whole class", async () => {
    const studio = await openStudio()
    await studio.addClass({ bookedAsWhole: true })
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)

    await fillIn("Robin Vale")
    type("Do you have a guitar?", "Yes, an old one")
    await press("Sign up for the whole class")

    expect((await rowsOf("Your dates")).map(([day]) => day)).toEqual([
      "Tue, Jan 12",
      "Tue, Jan 19",
      "Tue, Jan 26",
      "Tue, Feb 2"
    ])
    expect(screen.getByRole("button", { name: "Leave the class" })).toBeTruthy()
  })
})
