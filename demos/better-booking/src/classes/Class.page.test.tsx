import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { addFiles, pdf } from "../../test/files"
import { labelled } from "../../test/labelled"
import { click, openPage, pick, press, rowsOf, type, wordsIn } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { guestCalled, openStudio, signUp } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

/** A class whose first date is full, with two people waiting. The first of them left and came back, so is last now. */
async function withWaitlist() {
  const studio = await openStudio()
  const { seriesId, dates } = await studio.addClass({ capacity: 1 })
  const eventId = dates[0]!
  const [, julia] = await signUp(studio, eventId, "Kofi Mensah", "Julia Robinson", "Sam Okafor")
  await studio.scheduling.cancelBooking({ bookingId: julia!.bookingId }, studio.as("grace"))
  await signUp(studio, eventId, "Julia Robinson")
  await studio.readEmails()
  return { studio, seriesId, dates, eventId }
}

const waiting = () =>
  screen
    .getAllByRole("button", { name: /^Give a seat to/ })
    .map((button) => button.getAttribute("aria-label")?.replace("Give a seat to ", ""))

describe("a class's page", () => {
  it("lists who’s waiting by their place in line, and gives them seats", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await screen.findByRole("button", { name: "Give a seat to Sam Okafor" })
    expect(waiting()).toEqual(["Sam Okafor", "Julia Robinson"])

    await press("Give a seat to Sam Okafor")

    await waitFor(() => expect(waiting()).toEqual(["Julia Robinson"]))
    expect((await rowsOf("Dates of Beginner guitar"))[0]?.[1]).toContain("2 of 1")
    expect((await studio.readEmails()).map(({ to }) => to)).toEqual(["sam@example.com"])
  })

  it("cancels the date that’s open and brings it back, with an email for each", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")

    await press("Cancel date")
    await press("Cancel this date")
    expect(await screen.findByText("This date is cancelled.")).toBeTruthy()
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Cancelled: Beginner guitar"
    )

    await press("Bring it back")
    await screen.findByRole("button", { name: "Cancel date" })
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Back on: Beginner guitar"
    )
  })

  it("moves the date that’s open, and tells the people on it", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await press("Move date")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    await click(within(dialog).getByRole("button", { name: /January 14/ }))
    await click(within(dialog).getByRole("button", { name: "Move date" }))

    await waitFor(async () =>
      expect((await rowsOf("Dates of Beginner guitar")).map(([day]) => day)).toContain("Thu, Jan 14")
    )
    expect((await studio.readEmails()).find(({ to }) => to === "kofi@example.com")?.subject).toBe(
      "Moved: Beginner guitar"
    )
    // It's still the one that's open.
    expect(screen.getByRole("heading", { name: "Thursday, January 14" })).toBeTruthy()
  })

  it("shows how many are coming, and not who, to people who don’t host it", async () => {
    const { studio, seriesId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "omar")
    expect(await screen.findByText(/1 person coming/)).toBeTruthy()
    expect(document.body.textContent).not.toContain("Kofi")
    expect(screen.queryByRole("button", { name: "Cancel date" })).toBeNull()
  })
})

describe("the dates of a class", () => {
  it("open on the ones that are over once none are left, with who came", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=2" })
    const people = await signUp(studio, dates[1]!, "Kofi Mensah", "Julia Robinson")
    await studio.goTo("2027-01-19T18:05")
    const [kofi, julia] = people.map(({ bookingId }) => bookingId)
    await studio.scheduling.markAttendance(
      {
        eventId: dates[1]!,
        attendees: [
          { bookingId: kofi!, attended: true },
          { bookingId: julia!, attended: false }
        ]
      },
      studio.as("grace")
    )
    await studio.goTo("2027-01-20T09:00")
    await openPage(studio, `/classes/${seriesId}`, "grace")

    await screen.findByRole("tab", { name: "Past", selected: true })
    expect((await rowsOf("Dates of Beginner guitar")).map(([day, , status]) => [day, status])).toEqual([
      ["Tue, Jan 19", "Over"],
      ["Tue, Jan 12", "Over"]
    ])
    expect(await screen.findByRole("tab", { name: /Signed up 2/ })).toBeTruthy()
    const signedUp = screen.getAllByRole("listitem").map(wordsIn)
    expect(signedUp.filter((words) => /(Came|come)$/.test(words))).toEqual([
      "Kofi Mensahkofi@example.comCame",
      "Julia Robinsonjulia@example.comDidn’t come"
    ])
    // What's over can't be changed any more.
    expect(screen.queryByRole("button", { name: "Cancel date" })).toBeNull()

    await click(screen.getByRole("tab", { name: "Coming up" }))
    expect(await screen.findByText("No dates left.")).toBeTruthy()
  })

  it("show twelve at a time, and lead to checking people in on the day", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=14" })
    await studio.goTo("2027-01-12T12:00")
    const router = await openPage(studio, `/classes/${seriesId}`, "grace")
    await screen.findByRole("link", { name: "Today" })
    expect(await rowsOf("Dates of Beginner guitar")).toHaveLength(12)
    await press("Show more")
    await waitFor(async () => expect(await rowsOf("Dates of Beginner guitar")).toHaveLength(14))

    await press("Check in")
    await waitFor(() => expect(router.state.location.pathname).toBe(`/classes/${seriesId}/check-in/${dates[0]}`))
  })

  it("open the one that’s picked, and say when nobody is on it", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass({ capacity: null, waitlist: null })
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await click(await screen.findByRole("link", { name: "Tue, Jan 26" }))
    expect(await screen.findByRole("heading", { name: "Tuesday, January 26" })).toBeTruthy()
    expect(await screen.findByText("Nobody yet.")).toBeTruthy()
    // Without a limit there's no waitlist, and only a number of people.
    expect(screen.queryByRole("tab", { name: /Waitlist/ })).toBeNull()
    expect((await rowsOf("Dates of Beginner guitar"))[0]?.[1]).toBe("0")
  })

  it("say why a date was cancelled", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass()
    await studio.scheduling.cancelEvent({ eventId: dates[1]!, reason: "The building is closed" }, studio.as("grace"))
    await openPage(studio, `/classes/${seriesId}?date=${dates[1]}`, "grace")
    expect(await screen.findByText("This date is cancelled. The building is closed.")).toBeTruthy()
    expect((await rowsOf("Dates of Beginner guitar"))[1]?.slice(1)).toEqual(["", "Cancelled"])
  })

  it("stay as they are when a host changes their mind, or a change is refused", async () => {
    const { studio, seriesId, eventId } = await withWaitlist()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    const statusOf = async () => (await studio.scheduling.getEvent({ eventId }, studio.as("grace"))).event.status

    await press("Cancel date")
    await press("Keep it")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await press("Move date")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    expect(within(dialog).getByRole("button", { name: "Move date" })).toHaveProperty("disabled", true)
    await click(within(dialog).getAllByRole("button", { name: "Close" })[0]!)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    refuse("The calendar is down.", ({ method }) => method !== "GET")
    await press("Cancel date")
    await press("Cancel this date")
    expect(await screen.findByText("The calendar is down.")).toBeTruthy()
    expect(await statusOf()).toBe("scheduled")
  })

  it("warn when a date moves onto something its host has already", async () => {
    const studio = await openStudio()
    const { id } = await studio.addLesson({}, "grace")
    await studio.bookLesson(id, "Robin Vale", "2027-01-14T14:15")
    const { seriesId } = await studio.addClass()
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await press("Move date")
    const dialog = await screen.findByRole("dialog", { name: "Move Tuesday, January 12" })
    await click(within(dialog).getByRole("button", { name: /January 14/ }))
    await pick("Starts", "2:00 PM")
    await click(within(dialog).getByRole("button", { name: "Move date" }))
    expect(
      await screen.findByText("Its host already has Piano lesson on Thu, Jan 14, 2:15 PM. Both are on the calendar.")
    ).toBeTruthy()
  })
})

describe("a class people sign up for as a whole", () => {
  it("has one waitlist for all of its dates", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass({ bookedAsWhole: true, capacity: 1 })
    for (const name of ["Kofi Mensah", "Sam Okafor"]) {
      await studio.scheduling.book({ seriesId, ...guestCalled(name), waitlist: true }, studio.as(null))
    }
    await openPage(studio, `/classes/${seriesId}`, "grace")
    expect(await screen.findByRole("tab", { name: /Waitlist 1/, selected: true })).toBeTruthy()
    await press("Give a seat to Sam Okafor")
    expect(await screen.findByText("Nobody is waiting.")).toBeTruthy()
    const { events } = await studio.scheduling.listEvents({ seriesId }, studio.as("grace"))
    expect(events.map(({ coming }) => coming)).toEqual([2, 2, 2, 2])
  })
})

describe("a class’s files", () => {
  it("are added and taken off by whoever hosts it", async () => {
    const studio = await openStudio()
    const { seriesId } = await studio.addClass()
    await studio.addFile(seriesId, "Chords.pdf")
    await openPage(studio, `/classes/${seriesId}`, "grace")
    await screen.findByText("Chords.pdf")
    await addFiles("Add", pdf("Rhythm.pdf"))
    expect(await screen.findByRole("button", { name: "Download Rhythm.pdf" })).toBeTruthy()

    await press("Remove Chords.pdf")
    await waitFor(() => expect(screen.queryByText("Chords.pdf")).toBeNull())
    await openPage(studio, `/classes/${seriesId}`, "omar")
    expect(await screen.findByText("Rhythm.pdf")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Remove Rhythm.pdf" })).toBeNull()
  })
})

describe("checking people in", () => {
  it("marks who’s here, and adds someone who walks in", async () => {
    const { studio, seriesId, eventId } = await withWaitlist()
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${eventId}`, "grace")

    await click(await screen.findByRole("checkbox", { name: "Kofi Mensah is here" }))
    await screen.findByText(/1 of 1 are here/)
    await press("Add someone")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Ines Duarte")
    await press("Add to class")

    await screen.findByText(/2 of 2 are here/)
    const { attendees } = await studio.scheduling.listAttendees({ eventId }, studio.as("grace"))
    expect(attendees.map(({ name, attended }) => [name, attended])).toEqual(
      expect.arrayContaining([
        ["Kofi Mensah", true],
        ["Ines Duarte", true]
      ])
    )
  })

  it("takes a mark back, and says when nobody has signed up", async () => {
    const { studio, seriesId, dates, eventId } = await withWaitlist()
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${eventId}`, "grace")
    const box = () => screen.findByRole("checkbox", { name: "Kofi Mensah is here" })
    await click(await box())
    await screen.findByText(/1 of 1 are here/)
    await click(await box())
    await screen.findByText(/0 of 1 are here/)
    const { attendees } = await studio.scheduling.listAttendees({ eventId }, studio.as("grace"))
    expect(attendees.find(({ name }) => name === "Kofi Mensah")?.attended).toBeNull()

    await openPage(studio, `/classes/${seriesId}/check-in/${dates[1]}`, "grace")
    expect(await screen.findByText("Nobody has signed up yet.")).toBeTruthy()
  })

  it("has everyone on it, also in a class that’s bigger than one request can list", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ capacity: 200 })
    const names = Array.from({ length: 103 }, (_, index) => `Guest ${index + 1}`)
    await signUp(studio, dates[0]!, ...names)
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${dates[0]}`, "grace")
    expect(await screen.findByText(/0 of 103 are here/)).toBeTruthy()
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(103))
  })

  it("signs someone who walks in up for the whole of a class that’s booked that way", async () => {
    const studio = await openStudio()
    const { seriesId, dates } = await studio.addClass({ bookedAsWhole: true })
    const add = async (name: string) => {
      await press("Add someone")
      await screen.findByLabelText(labelled("Name"))
      await type("Name", name)
      await press("Add to class")
    }
    const coming = async () => {
      const { events } = await studio.scheduling.listEvents({ seriesId }, studio.as("grace"))
      return events.map((event) => event.coming)
    }
    await studio.goTo("2027-01-12T17:50")
    await openPage(studio, `/classes/${seriesId}/check-in/${dates[0]}`, "grace")
    await add("Ines Duarte")
    await screen.findByText(/1 of 1 are here/)
    expect(await coming()).toEqual([1, 1, 1, 1])

    // Whoever joins once it has started has the dates that are left.
    await studio.goTo("2027-01-12T18:05")
    await add("Robin Vale")
    expect(await screen.findByText("Robin Vale has a seat from Tue, Jan 19")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(await coming()).toEqual([1, 2, 2, 2])
  })

  it("keeps the form open when someone can’t be added, and says why", async () => {
    const { studio, seriesId, eventId } = await withWaitlist()
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${eventId}`, "grace")
    await press("Add someone")
    await screen.findByLabelText(labelled("Name"))
    await type("Name", "Ines Duarte")
    refuse("The calendar is down.", ({ method }) => method === "POST")
    await press("Add to class")
    expect(await screen.findByText("The calendar is down.")).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>(labelled("Name")).value).toBe("Ines Duarte")
    await click(screen.getAllByRole("button", { name: "Close" })[0]!)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("only shows the list to someone who doesn’t host the class", async () => {
    const { studio, seriesId, eventId } = await withWaitlist()
    await studio.goTo("2027-01-12T18:05")
    await openPage(studio, `/classes/${seriesId}/check-in/${eventId}`, "omar")
    await screen.findByText(/Today, 6:00 PM/)
    expect(screen.queryByRole("button", { name: "Add someone" })).toBeNull()
    expect(document.body.textContent).not.toContain("Kofi")
  })
})
