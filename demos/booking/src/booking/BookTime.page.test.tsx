import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { addFiles, pdf, program } from "../../test/files"
import { choose, click, openPage, pick, press, rowsOf, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, guestCalled, openEmptyStudio, openStudio, signUp } from "../../test/studio"
import { allow, currentVisit, refuse } from "../../test/visit"

stopTheClock()

async function fillIn(name: string) {
  await screen.findByLabelText("Name")
  await type("Name", name)
  await type("Email", guestCalled(name).email)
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

describe("finding a time for a lesson", () => {
  /** The times of the day that's open, once there are some. */
  const timesOn = async (day: string) =>
    within(await screen.findByRole("list", { name: `Free times, ${day}` }))
      .getAllByRole("button")
      .map(({ textContent }) => textContent)

  it("looks in another month, and keeps the time while someone goes back and forth", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    await openPage(studio, "/book/hollis-street/piano-lesson", null)
    await timesOn("Monday, January 4")
    expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true)

    await press("Go to the Next Month")
    await timesOn("Monday, February 1")
    // Nobody works at the weekend.
    expect(screen.getByRole("button", { name: /February 6/ })).toHaveProperty("disabled", true)
    await press(/February 4/)
    expect(await timesOn("Thursday, February 4")).toContain("11:15 AM")
    await press("11:15 AM")
    await press("Continue")
    expect(await screen.findByText("Thursday, February 4 at 11:15 AM, with Ada Lovelace.")).toBeTruthy()

    await press("Back")
    expect((await screen.findByRole("button", { name: "11:15 AM" })).getAttribute("aria-pressed")).toBe("true")
  })

  it("shows the times where the guest is", async () => {
    const studio = await openStudio()
    await studio.addLesson()
    await openPage(studio, "/book/hollis-street/piano-lesson", null)
    expect((await timesOn("Monday, January 4")).at(-1)).toBe("3:45 PM")
    await click(screen.getByLabelText("Time zone"))
    await screen.findByLabelText("Search time zones")
    await type("Search time zones", "new york")
    await click(await screen.findByRole("option", { name: "America/New York" }))
    await waitFor(async () => expect((await timesOn("Monday, January 4")).at(-1)).toBe("10:45 AM"))
  })

  it("books the same time for some weeks", async () => {
    const studio = await openStudio()
    await studio.addLesson({ recurrence: "FREQ=WEEKLY", maxOccurrences: 6 })
    await openPage(studio, "/book/hollis-street/piano-lesson", null)
    await pick("How often", "Weekly, 3 times")
    await press("9:45 AM")
    expect(await screen.findByText("The same time each week, 3 times")).toBeTruthy()
    await press("Continue")
    await fillIn("Robin Vale")
    await press("Book 3 dates")
    expect((await rowsOf("Your dates")).map(([day]) => day)).toEqual(["Mon, Jan 4", "Mon, Jan 11", "Mon, Jan 18"])
  })

  it("says when there are none", async () => {
    const studio = openEmptyStudio()
    await studio.addLesson()
    await openPage(studio, "/book/hollis-street/piano-lesson", null)
    expect(await screen.findByText("No free times this month.")).toBeTruthy()
  })

  it("says when someone else was faster", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson()
    await openPage(studio, "/book/hollis-street/piano-lesson", null)
    await press("9:45 AM")
    await press("Continue")
    await fillIn("Robin Vale")
    await studio.bookLesson(id, "Kofi Mensah", "2027-01-04T09:45")
    await press("Book this time")
    expect((await screen.findByRole("alert")).textContent).toBe("That time isn't open. Pick another one.")
    // Their details are still there for another time.
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Robin Vale")
  })
})

describe("files for a lesson", () => {
  async function openDetails() {
    const studio = await openStudio()
    const { id } = await studio.addLesson({ metadata: { canAddFiles: true } })
    const router = await openPage(
      studio,
      "/book/hollis-street/piano-lesson?time=2027-01-04T09:45:00.000Z&details=true",
      null
    )
    await fillIn("Robin Vale")
    return { studio, router, eventTypeId: id }
  }

  it("go with the booking, and its host can open them", async () => {
    const { studio, router } = await openDetails()
    const { accepted } = await addFiles("Add file", pdf("Etude.pdf"))
    expect(accepted).toContain("application/pdf")
    await screen.findByRole("button", { name: "Remove Etude.pdf" })
    await press("Book this time")

    await screen.findByRole("table", { name: "Your dates" })
    expect(await screen.findByText("2KB, from you")).toBeTruthy()
    await press("Download Etude.pdf")
    expect(currentVisit().wentTo).toEqual([expect.stringMatching(/download/)])

    const [, bookingId] = /bookings\/(.+)$/.exec(router.state.location.pathname)!
    const { files } = await studio.app.api.attachments.listFiles(
      { subjectType: "scheduling.booking", subjectIds: [bookingId!] },
      studio.as("ada")
    )
    expect(files[bookingId!]?.map(({ name, size }) => [name, size])).toEqual([["Etude.pdf", 2048]])
  })

  it("say why one can’t be added, and the others still can", async () => {
    await openDetails()
    const names = () => screen.getAllByRole("listitem").map(({ textContent }) => textContent)
    await addFiles("Add file", program("setup.exe"), pdf("Whole book.pdf", 11 * 1024 * 1024), pdf("Etude.pdf"))
    await screen.findByRole("button", { name: "Remove Etude.pdf" })
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2))
    expect(names()).toEqual([
      "setup.exeOnly PDFs, pictures, sound and plain text can be added.",
      "Whole book.pdfFiles can be up to 10MB.",
      "Etude.pdf2KB"
    ])
    for (const name of ["setup.exe", "Whole book.pdf"]) {
      await press(`Remove ${name}`)
    }
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(names()).toEqual(["Etude.pdf2KB"])
  })

  it("make a booking wait for them, unless they’re stopped", async () => {
    await openDetails()
    currentVisit().answerFirst = async (request) => {
      // It never gets there.
      return request.method === "PUT" ? new Promise(() => undefined) : undefined
    }
    await addFiles("Add file", pdf("Etude.pdf"))
    await screen.findByRole("button", { name: "Stop uploading Etude.pdf" })
    expect(screen.getByText("0B of 2KB")).toBeTruthy()
    await press("Book this time")
    expect((await screen.findByRole("alert")).textContent).toBe("Wait for your files to finish uploading.")

    await press("Stop uploading Etude.pdf")
    await press("Book this time")
    expect(await rowsOf("Your dates")).toHaveLength(1)
  })

  it("leave the booking as it is when they don’t get onto it", async () => {
    await openDetails()
    await addFiles("Add file", pdf("Etude.pdf"))
    await screen.findByRole("button", { name: "Remove Etude.pdf" })
    refuse("The storage is down.", ({ url, method }) => method === "POST" && url.includes("attach"))
    await press("Book this time")
    expect(
      await screen.findByText("Your files weren’t added to the booking. Add them again on this page.")
    ).toBeTruthy()
    expect((await rowsOf("Your dates"))[0]?.[2]).toBe("Booked")

    allow()
    await addFiles("Add file", pdf("Etude.pdf"))
    await screen.findByText("2KB, from you")
    await press("Remove Etude.pdf")
    expect(await screen.findByText("No files yet.")).toBeTruthy()
  })

  it("don’t go up without a session to keep them in", async () => {
    await openDetails()
    refuse("Too many visitors right now.", ({ url }) => url.includes("/api/auth/sign-in"))
    await addFiles("Add file", pdf("Etude.pdf"))
    expect((await screen.findByRole("alert")).textContent).toBe("Too many visitors right now.")
    await press("Book this time")
    expect((await screen.findByRole("alert")).textContent).toBe("Too many visitors right now.")
    expect(screen.queryByText("Etude.pdf")).toBeNull()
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
    await type("Do you have a guitar?", "Yes, an old one")
    await press("Sign up for the whole class")

    expect((await rowsOf("Your dates")).map(([day]) => day)).toEqual([
      "Tue, Jan 12",
      "Tue, Jan 19",
      "Tue, Jan 26",
      "Tue, Feb 2"
    ])
    expect(screen.getByRole("button", { name: "Leave the class" })).toBeTruthy()
  })

  /** What each date says about its seats. */
  const datesOnPage = async () => {
    await screen.findByRole("radiogroup", { name: "Dates" })
    return screen.getAllByRole("radio").map((radio) => {
      const label = radio.closest("li")?.querySelector("label")
      return [
        label?.querySelector("strong")?.textContent,
        label?.lastElementChild?.textContent,
        !radio.hasAttribute("data-disabled")
      ]
    })
  }

  it("signs someone up for every date with a seat, when there’s no waitlist", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass({ capacity: 1, waitlist: null })
    await studio.scheduling.book({ eventId: dates[1]!, ...guestCalled("Kofi Mensah") }, studio.as(null))
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect(await datesOnPage()).toEqual([
      ["Every date", "Where there’s a seat", true],
      ["Tue, Jan 12", "1 seat left", true],
      ["Tue, Jan 19", "Full", false],
      ["Tue, Jan 26", "1 seat left", true],
      ["Tue, Feb 2", "1 seat left", true]
    ])
    expect(screen.getByRole("button", { name: "Pick a date first" })).toHaveProperty("disabled", true)
    await choose(/Every date/)
    await fillIn("Robin Vale")
    await press("Sign up for every date")
    expect((await rowsOf("Your dates")).map(([day]) => day)).toEqual(["Tue, Jan 12", "Tue, Jan 26", "Tue, Feb 2"])
  })

  it("puts someone on the waitlist where it’s full, when they want every date", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass({ capacity: 1 })
    await signUp(studio, dates[1]!, "Kofi Mensah")
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect((await datesOnPage()).map(([, about]) => about)).toEqual([
      "With the waitlist where it’s full",
      "1 seat left",
      "Full, with a waitlist",
      "1 seat left",
      "1 seat left"
    ])
    await choose(/Every date/)
    await fillIn("Robin Vale")
    await press("Sign up for every date")
    expect((await rowsOf("Your dates")).map(([day, , status]) => [day, status])).toEqual([
      ["Tue, Jan 12", "Booked"],
      ["Tue, Jan 19", "Waitlist, number 1"],
      ["Tue, Jan 26", "Booked"],
      ["Tue, Feb 2", "Booked"]
    ])
  })

  it("shows twelve dates, and then the rest", async () => {
    const studio = await openStudio()
    await studio.addClass({ recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=14" })
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect(await datesOnPage()).toHaveLength(13)
    await press("Show more dates")
    await waitFor(async () => expect(await datesOnPage()).toHaveLength(15))
    expect(screen.queryByRole("button", { name: "Show more dates" })).toBeNull()
  })

  it("says why nobody can sign up, and doesn’t take their details", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass({ bookedAsWhole: true, capacity: 1, waitlist: null })
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect(await screen.findByText("1 seat left")).toBeTruthy()
    await studio.scheduling.book({ seriesId, ...guestCalled("Kofi Mensah") }, studio.as(null))
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect(await screen.findByText("Full.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Sign up for the whole class" })).toHaveProperty("disabled", true)

    await studio.scheduling.updateSeries({ seriesId, closesAt: at("2027-01-04T07:00") }, studio.as("grace"))
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect(await screen.findByText("Sign-up has closed.")).toBeTruthy()
  })

  it("doesn’t sign someone up twice", async () => {
    const studio = await openStudio()
    const { dates } = await studio.addClass()
    await studio.scheduling.book({ eventId: dates[0]!, ...guestCalled("Robin Vale") }, studio.as("robin"))
    await openPage(studio, "/book/hollis-street/beginner-guitar", "robin")
    expect((await datesOnPage())[1]).toEqual(["Tue, Jan 12", "You’ve signed up", false])
  })

  it("keeps what was filled in when it’s refused, and says why", async () => {
    const studio = await openStudio()
    await studio.addClass({ bookedAsWhole: true })
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    await fillIn("Robin Vale")
    refuse("Too many visitors right now.", ({ url }) => url.includes("/api/auth/sign-in"))
    await press("Sign up for the whole class")
    expect((await screen.findByRole("alert")).textContent).toBe("Too many visitors right now.")
    refuse("The calendar is down.", ({ method }) => method === "POST")
    await press("Sign up for the whole class")
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The calendar is down."))
    expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("robin@example.com")
  })

  it("doesn’t count seats in a class without a limit", async () => {
    const studio = await openStudio()
    await studio.addClass({ capacity: null, waitlist: null })
    await openPage(studio, "/book/hollis-street/beginner-guitar", null)
    expect((await datesOnPage())[1]).toEqual(["Tue, Jan 12", "Open", true])
  })
})
