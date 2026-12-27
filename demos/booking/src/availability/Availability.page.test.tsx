import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, pick, press, type } from "../../test/page"
import { stopTheClock } from "../../test/stopTheClock"
import { at, openEmptyStudio, openStudio, timeZone, type UserId } from "../../test/studio"
import { refuse } from "../../test/visit"

stopTheClock()

/** Someone's hours, as they or someone else opens them. Ada and Grace can both be booked for a lesson. */
async function openHours(who: UserId = "ada", path = "/availability") {
  const studio = await openStudio()
  const { id: eventTypeId } = await studio.addLesson()
  await openPage(studio, path, who)
  await screen.findByRole("switch", { name: "Monday is available" })
  /** The days people can book Ada in the week of January 11. */
  const freeDays = async () => {
    const { slots } = await studio.scheduling.getAvailability(
      { eventTypeId, from: at("2027-01-11T00:00"), to: at("2027-01-16T00:00") },
      studio.as(null)
    )
    return [...new Set(slots.map(({ startTime }) => startTime.toISOString().slice(0, 10)))]
  }
  const hoursOf = async (userId: UserId) => {
    const { schedules } = await studio.scheduling.listSchedules({ userId }, studio.as("ada"))
    return schedules[0]
  }
  return { studio, freeDays, hoursOf }
}

const save = async () => {
  await press("Save changes")
  await screen.findByText("Changes saved")
}

describe("someone’s hours", () => {
  it("close a weekday, and people can’t book it any more", async () => {
    const { freeDays } = await openHours()
    await click(screen.getByRole("switch", { name: "Wednesday is available" }))
    await save()
    expect(await freeDays()).toEqual(["2027-01-11", "2027-01-12", "2027-01-14", "2027-01-15"])
  })

  it("open a day with the usual hours, and change when it starts and ends", async () => {
    const { hoursOf } = await openHours()
    await click(screen.getByRole("switch", { name: "Saturday is available" }))
    await pick("Saturday, from", "10:00 AM")
    await pick("Saturday, to", "2:30 PM")
    await save()
    expect((await hoursOf("ada"))?.hours.SA).toEqual([["10:00", "14:30"]])
  })

  it("keep an end after the start", async () => {
    const { hoursOf } = await openHours()
    await pick("Monday, part 2, from", "8:00 PM")
    await save()
    // The hour after it, as five o'clock would be before it.
    expect((await hoursOf("ada"))?.hours.MO).toEqual([
      ["09:00", "12:30"],
      ["20:00", "21:00"]
    ])
  })

  it("add a part to a day, and take one out", async () => {
    const { hoursOf } = await openHours()
    await press("Add hours on Tuesday")
    await press("Remove 9:00 AM to 12:30 PM on Tuesday")
    await save()
    expect((await hoursOf("ada"))?.hours.TU).toEqual([
      ["13:30", "17:00"],
      ["18:00", "21:00"]
    ])
  })

  it("don’t take another part once a day is full", async () => {
    const { hoursOf } = await openHours()
    await click(screen.getByRole("switch", { name: "Sunday is available" }))
    await pick("Sunday, from", "12:00 AM")
    await pick("Sunday, to", "Midnight")
    await press("Add hours on Sunday")
    await save()
    expect((await hoursOf("ada"))?.hours.SU).toEqual([["00:00", "24:00"]])
  })

  it("move to another time zone", async () => {
    const { hoursOf } = await openHours()
    await click(screen.getByLabelText("Time zone"))
    const search = await screen.findByLabelText("Search time zones")
    await type("Search time zones", "lisbon")
    await click(await screen.findByRole("option", { name: "Europe/Lisbon" }))
    await waitFor(() => expect(search.isConnected).toBe(false))
    await save()
    expect((await hoursOf("ada"))?.timeZone).toBe("Europe/Lisbon")
  })

  it("say why they weren’t saved", async () => {
    const { freeDays } = await openHours()
    await click(screen.getByRole("switch", { name: "Wednesday is available" }))
    refuse("The calendar is down.", ({ method }) => method === "PATCH")
    await press("Save changes")
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar is down.")
    expect(await freeDays()).toHaveLength(5)
  })
})

describe("time off and changes", () => {
  /** The changes on the page, each with its dates and what's different. */
  const changes = () =>
    screen
      .getAllByRole("button", { name: /^Remove .*Jan / })
      .map((button) => [...button.closest("li")!.querySelectorAll("strong, p")].map(({ textContent }) => textContent))

  async function add(days: RegExp[], fill?: () => Promise<void>) {
    await press("Add")
    const dialog = await screen.findByRole("dialog", { name: "Add time off or a change" })
    expect(within(dialog).getByRole("button", { name: "Pick a date first" })).toHaveProperty("disabled", true)
    for (const day of days) {
      await click(within(dialog).getByRole("button", { name: day }))
    }
    await fill?.()
    await click(within(dialog).getByRole("button", { name: "Add" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  }

  it("take a day off", async () => {
    const { freeDays } = await openHours()
    await add([/January 14/])
    expect(changes()).toEqual([["Thu, Jan 14", "Off"]])
    await save()
    expect(await freeDays()).toEqual(["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-15"])
  })

  it("give some days other hours, with a note", async () => {
    const { hoursOf } = await openHours()
    await add([/January 12/, /January 14/], async () => {
      await click(screen.getByRole("switch", { name: "Off all day" }))
      await pick("Hours, from", "10:00 AM")
      await press("Add hours")
      await type("Note", " half-term ")
    })
    expect(changes()).toEqual([["Jan 12 to 14", "10:00 AM to 12:30 PM and 1:30 to 4:30 PM only, half-term"]])
    await save()
    expect((await hoursOf("ada"))?.overrides).toMatchObject([
      {
        from: "2027-01-12",
        to: "2027-01-14",
        hours: [
          ["10:00", "12:30"],
          ["13:30", "16:30"]
        ],
        note: "half-term"
      }
    ])
  })

  it("come soonest first, and the same date again replaces what was there", async () => {
    await openHours()
    await add([/January 20/])
    await add([/January 14/])
    await add([/January 20/], async () => {
      await type("Note", "concert")
    })
    expect(changes()).toEqual([
      ["Thu, Jan 14", "Off"],
      ["Wed, Jan 20", "Off, concert"]
    ])
  })

  it("can be taken back, and leave the days as they were", async () => {
    const { studio, freeDays } = await openHours()
    await add([/January 14/])
    await save()
    await openPage(studio, "/availability", "ada")
    await press("Remove Thu, Jan 14")
    expect(screen.getByText("Nothing coming up.")).toBeTruthy()
    await save()
    expect(await freeDays()).toHaveLength(5)
  })

  it("are gone from the page once they’re over", async () => {
    const { studio } = await openHours()
    await add([/January 14/])
    await add([/January 20/, /January 21/])
    await save()
    await studio.goTo("2027-01-21T12:00")
    await openPage(studio, "/availability", "ada")
    // The second is on its last day.
    await screen.findByRole("button", { name: "Remove Jan 20 to 21" })
    expect(changes()).toEqual([["Jan 20 to 21", "Off"]])
  })

  it("aren’t added when someone changes their mind", async () => {
    await openHours()
    await press("Add")
    await click(await screen.findByRole("button", { name: /January 14/ }))
    await press("Cancel")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByText("Nothing coming up.")).toBeTruthy()
  })
})

describe("whose hours they are", () => {
  it("lets someone who runs the organization change another’s", async () => {
    const { hoursOf } = await openHours()
    await pick("Whose hours", "Omar Haddad")
    expect(await screen.findByText("People can only book Omar Haddad in these hours")).toBeTruthy()
    await click(screen.getByRole("switch", { name: "Friday is available" }))
    await save()
    expect((await hoursOf("omar"))?.hours.FR ?? []).toEqual([])
    expect((await hoursOf("ada"))?.hours.FR).toHaveLength(2)

    await pick("Whose hours", "Ada Lovelace")
    expect(await screen.findByText("People can only book you in these hours")).toBeTruthy()
  })

  it("only shows them to someone who teaches there", async () => {
    await openHours("omar", "/availability?person=ada")
    expect(screen.getByRole("switch", { name: "Monday is available" }).getAttribute("aria-disabled")).toBe("true")
    for (const name of ["Save changes", "Add", "Add hours on Monday"]) {
      expect(screen.queryByRole("button", { name })).toBeNull()
    }
  })

  it("start with the usual week for someone who has none", async () => {
    const studio = openEmptyStudio()
    await openPage(studio, "/availability", "ada")
    expect(await screen.findByText("Nobody can book you until these hours are saved")).toBeTruthy()
    await press("Save hours")
    await screen.findByText("Hours saved")
    const { schedules } = await studio.scheduling.listSchedules({ userId: "ada" }, studio.as("ada"))
    const usual = [["09:00", "17:00"]]
    expect(schedules).toMatchObject([
      { isDefault: true, timeZone, hours: { MO: usual, TU: usual, WE: usual, TH: usual, FR: usual } }
    ])
    expect(await screen.findByText("People can only book you in these hours")).toBeTruthy()
  })
})
