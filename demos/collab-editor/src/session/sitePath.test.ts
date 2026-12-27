import { describe, expect, it } from "vite-plus/test"
import { sitePath } from "./sitePath"

describe("sitePath", () => {
  it.each(["/", "/pages/plan?thread=1#words", "/join/space"])("comes back to %s", (path) => {
    expect(sitePath(path)).toBe(path)
  })

  it.each([
    ["another site", "https://evil.example/pages"],
    ["another site without its protocol", "//evil.example"],
    ["another site the way browsers also read it", "/\\evil.example"],
    ["another site behind this one's path", "/.//evil.example"],
    ["an address that isn't one", "//["],
    ["the sign-in page, which would never end", "/sign-in?redirect=/"],
    ["a path without its start", "pages/plan"],
    ["something else than text", 5],
    ["nothing", undefined]
  ])("never leads to %s", (_, value) => {
    expect(sitePath(value)).toBeUndefined()
  })
})
