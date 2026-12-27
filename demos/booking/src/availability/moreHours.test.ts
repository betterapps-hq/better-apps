import { describe, expect, it } from "vite-plus/test"
import { endAfter, hoursFrom, hoursTo } from "../times/timeChoices"
import { moreHours, type TimeRange } from "./moreHours"

describe("more hours in a day", () => {
  it("starts with the usual ones", () => {
    expect(moreHours([])).toEqual([["09:00", "17:00"]])
  })

  it("goes after the last part, else into a gap, else before the first", () => {
    expect(moreHours([["09:00", "12:00"]])).toEqual([
      ["09:00", "12:00"],
      ["13:00", "16:00"]
    ])
    expect(
      moreHours([
        ["09:00", "12:00"],
        ["16:00", "24:00"]
      ])?.[1]
    ).toEqual(["13:00", "15:00"])
    expect(moreHours([["09:00", "24:00"]])?.[0]).toEqual(["05:00", "08:00"])
  })

  it("leaves a full day alone", () => {
    expect(moreHours([["00:00", "24:00"]])).toBeNull()
  })

  it("never touches the parts around it", () => {
    let ranges: TimeRange[] | null = [["11:00", "12:00"]]
    while (ranges) {
      for (const [index, [from]] of ranges.entries()) {
        expect(index === 0 || ranges[index - 1]![1] < from).toBe(true)
      }
      ranges = moreHours(ranges)
    }
  })
})

describe("the times to pick from", () => {
  const values = (choices: { value: string }[]) => choices.map(({ value }) => value)

  it("stays between the parts before and after", () => {
    const between = { after: "12:00", before: "13:00" }
    expect(values(hoursFrom("12:15", between))).toEqual(["12:15", "12:30"])
    expect(values(hoursTo("12:15", "12:45", between))).toEqual(["12:30", "12:45"])
  })

  it("has the saved time, also when it isn’t on a quarter", () => {
    expect(values(hoursFrom("12:20", { after: "12:00", before: "13:00" }))).toEqual(["12:15", "12:20", "12:30"])
  })

  it("ends an hour later, or as late as it can", () => {
    expect(endAfter("09:00", {})).toBe("10:00")
    expect(endAfter("09:00", { before: "09:45" })).toBe("09:30")
    expect(endAfter("23:30", {})).toBe("24:00")
  })
})
