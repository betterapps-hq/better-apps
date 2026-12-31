import { describe, expect, it } from "vite-plus/test"
import { repeatDays } from "./repeatDays"

const monday = { startTime: "2027-01-11T17:00:00Z", timeZone: "Europe/London" }
const days = (recurrence: string, length: "long" | "short" = "long") => repeatDays({ recurrence, ...monday }, length)

describe("the days something repeats on", () => {
  it("are in the order of the week", () => {
    expect(days("FREQ=WEEKLY;BYDAY=TH,TU;COUNT=8")).toBe("Tuesdays and Thursdays")
    expect(days("FREQ=WEEKLY;BYDAY=TH,TU;COUNT=8", "short")).toBe("Tue and Thu")
  })

  it("are its first date’s when the rule has none, where it is", () => {
    expect(days("FREQ=WEEKLY")).toBe("Mondays")
    const inAuckland = { recurrence: "FREQ=WEEKLY", ...monday, timeZone: "Pacific/Auckland" }
    expect(repeatDays(inAuckland, "long")).toBe("Tuesdays")
  })

  it("are only for something that’s on every week", () => {
    expect(days("FREQ=MONTHLY;BYDAY=1MO")).toBeNull()
    expect(days("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")).toBeNull()
  })
})
