import { expect, it } from "vite-plus/test"
import { sitePath } from "./sitePath"

it("goes back to a page of this site", () => {
  expect(sitePath("/bookings?tab=past#top")).toBe("/bookings?tab=past#top")
})

it("never leaves for another site, or comes back to signing in", () => {
  const paths = [
    "//evil.example",
    "/\\evil.example",
    "/.//evil.example",
    "https://evil.example",
    "/sign-in",
    "",
    3,
    undefined
  ]
  expect(paths.map(sitePath)).toEqual(paths.map(() => undefined))
})
