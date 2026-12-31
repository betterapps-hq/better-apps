import { expect, it } from "vite-plus/test"
import { toSlug, whyNotEnding, whyNotSlug } from "./slug"

it("turns words into the end of an address", () => {
  expect(toSlug("What’s broken?")).toBe("whats-broken")
  expect(toSlug("Café à Paris")).toBe("cafe-a-paris")
  expect(toSlug(`${"a".repeat(59)} b`)).toBe("a".repeat(59))
})

it("says why something can’t be the end of an address", () => {
  expect(whyNotEnding("")).toBe("Type what comes after the slash.")
  expect(whyNotEnding("two--dashes")).toBe("Use letters, numbers and single dashes.")
  expect(whyNotEnding("api")).toBeUndefined()
  expect(whyNotSlug("api")).toBe("We use that one ourselves. Try another.")
  expect(whyNotSlug("volunteer")).toBeUndefined()
})
