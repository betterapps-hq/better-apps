import { describe, expect, it } from "vite-plus/test"
import { sitePath } from "./sitePath"

describe("where signing in leads back to", () => {
  it.each(["/", "/bookings?tab=past#top", "/classes/1/check-in/2"])("is a page of this site: %s", (path) => {
    expect(sitePath(path)).toBe(path)
  })

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "bookings",
    // It would lead here again, and never end.
    "/sign-in",
    "/sign-in?redirect=/bookings",
    "",
    42,
    undefined
  ])("is nowhere else: %s", (value) => {
    expect(sitePath(value)).toBeUndefined()
  })
})
