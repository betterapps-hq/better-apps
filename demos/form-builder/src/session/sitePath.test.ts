import { describe, expect, it } from "vite-plus/test"
import { sitePath } from "./sitePath"

describe("where signing in leads back to", () => {
  it.each(["/", "/forms/1/answers?view=table#top", "/people"])("is a page of this site: %s", (path) => {
    expect(sitePath(path)).toBe(path)
  })

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "people",
    // It would lead here again, and never end.
    "/sign-in",
    "/sign-in?redirect=/people",
    "",
    42,
    undefined
  ])("is nowhere else: %s", (value) => {
    expect(sitePath(value)).toBeUndefined()
  })
})
