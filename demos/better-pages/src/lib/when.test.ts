import { describe, expect, it } from "vite-plus/test"
import { whenAt, whenIn, whenShort } from "./when"

// A Thursday.
const now = new Date(2026, 11, 24, 15, 0)
const ago = (hours: number) => new Date(now.getTime() - hours * 60 * 60_000)

describe("whenIn", () => {
  it.each([
    [0, "just now"],
    [0.5, "30 minutes ago"],
    [1, "1 hour ago"],
    [4, "4 hours ago"],
    [16, "yesterday"],
    [3 * 24, "on Monday"],
    [10 * 24, "on December 14"]
  ])("says when %d hours ago was", (hours, expected) => {
    expect(whenIn(ago(hours), now)).toBe(expected)
  })
})

describe("whenAt", () => {
  it.each([
    [2, "1:00 PM"],
    [24, "Yesterday"],
    [3 * 24, "Monday"],
    [10 * 24, "December 14"]
  ])("says when %d hours ago was", (hours, expected) => {
    expect(whenAt(ago(hours), now)).toBe(expected)
  })
})

describe("whenShort", () => {
  it("counts in the largest unit that fits", () => {
    expect(whenShort(now, now)).toBe("1 min")
    expect(whenShort(ago(0.5), now)).toBe("30 min")
    expect(whenShort(ago(5), now)).toBe("5 h")
    expect(whenShort(ago(50), now)).toBe("2 d")
  })
})
