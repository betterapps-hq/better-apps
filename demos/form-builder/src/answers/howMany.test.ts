import { expect, it } from "vite-plus/test"
import { moreThan, mostShown } from "./howMany"

it("shows more answers a page at a time, for as long as there are any", () => {
  expect(moreThan(50, { shown: 50, found: 120 })).toBe(100)
  expect(moreThan(150, { shown: 120, found: 120 })).toBe(undefined)
})

it("stops at the most that a page lists", () => {
  expect(moreThan(4980, { shown: 4980, found: 9000 })).toBe(mostShown)
  expect(moreThan(mostShown, { shown: mostShown, found: 9000 })).toBe(undefined)
})
