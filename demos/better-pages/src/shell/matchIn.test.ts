import { describe, expect, it } from "vite-plus/test"
import { matchIn } from "./matchIn"

const page = { title: "Running order", words: "Ten: doors open.\nNoon: sandwiches for everyone, if Ada remembers." }

describe("matchIn", () => {
  it("shows the line with the words in it, from close before them", () => {
    expect(matchIn(page, "DOORS")).toBe("Ten: doors open.")
    expect(matchIn(page, "remembers")).toBe("…for everyone, if Ada remembers.")
  })

  it("shows what was found where there's no space before it to start at", () => {
    const address = "https://example.com/the/museum/of/machines and more"
    expect(matchIn({ title: "Links", words: address }, "machines")).toBe("…ample.com/the/museum/of/machines and more")
    expect(matchIn({ title: "Links", words: address.replace(" and more", "") }, "machines")).toBe(
      "…ample.com/the/museum/of/machines"
    )
  })

  it("shows the first line when the title has them, or nothing was typed", () => {
    expect(matchIn(page, "running")).toBe("Ten: doors open.")
    expect(matchIn(page, " ")).toBe("Ten: doors open.")
  })

  it("leaves out a page without them", () => {
    expect(matchIn(page, "kettle")).toBeNull()
  })
})
