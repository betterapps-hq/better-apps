import { describe, expect, it } from "vite-plus/test"
import { daysFromNow, expiryLabel } from "./linkExpiry"

const now = new Date(2026, 11, 24, 12).getTime()

describe("expiryLabel", () => {
  it("says the day a link stops working", () => {
    expect(expiryLabel(daysFromNow(24, now), now)).toBe("January 17")
  })

  it("says when it already has, and when it never does", () => {
    expect(expiryLabel(new Date(now - 1), now)).toBe("Expired")
    expect(expiryLabel(null, now)).toBe("Never")
  })
})
