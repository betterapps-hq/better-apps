import { describe, expect, it } from "vite-plus/test"
import { describeNextSeats } from "./nextSeats"

const now = new Date("2027-01-12T14:50:00Z")
const next = (startTime: string, seatsLeft = 3, capacity: number | null = 10) =>
  describeNextSeats({ startTime: `${startTime}:00Z`, seatsLeft, capacity }, now, "Europe/London")

describe("the seats on a class’s next date", () => {
  it("say which day in the words people use", () => {
    expect(next("2027-01-12T18:00")).toBe("3 seats left tonight")
    expect(next("2027-01-12T16:00", 1)).toBe("1 seat left today")
    expect(next("2027-01-13T18:00")).toBe("3 seats left tomorrow")
    expect(next("2027-01-16T11:00")).toBe("3 seats left Saturday")
    expect(next("2027-01-23T11:00")).toBe("3 seats left on Jan 23")
  })

  it("say so when there are none", () => {
    expect(next("2027-01-12T18:00", 0)).toBe("Full tonight")
  })
})
