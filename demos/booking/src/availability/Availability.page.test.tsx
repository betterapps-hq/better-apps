import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press } from "../../test/page"
import { at, openStudio, stopTheClock } from "../../test/studio"

stopTheClock()

describe("someone’s hours", () => {
  async function openHours() {
    const studio = await openStudio()
    const { id: eventTypeId } = await studio.addLesson()
    await openPage(studio, "/availability", "ada")
    /** The days people can book in the week of January 11. */
    const freeDays = async () => {
      const { slots } = await studio.scheduling.getAvailability(
        { eventTypeId, from: at("2027-01-11T00:00"), to: at("2027-01-16T00:00") },
        studio.as(null)
      )
      return [...new Set(slots.map(({ startTime }) => startTime.toISOString().slice(0, 10)))]
    }
    return { freeDays }
  }

  it("close a weekday, and people can’t book it any more", async () => {
    const { freeDays } = await openHours()
    click(await screen.findByRole("switch", { name: "Wednesday is available" }))
    await press("Save changes")

    await screen.findByText("Changes saved")
    expect(await freeDays()).toEqual(["2027-01-11", "2027-01-12", "2027-01-14", "2027-01-15"])
  })

  it("take a day off", async () => {
    const { freeDays } = await openHours()
    await press("Add")
    click(await screen.findByRole("button", { name: /January 14/ }))
    click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add" }))
    expect(await screen.findByText("Thu, Jan 14")).toBeTruthy()
    await press("Save changes")

    await screen.findByText("Changes saved")
    expect(await freeDays()).toEqual(["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-15"])
  })
})
