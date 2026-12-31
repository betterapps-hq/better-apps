import { expect, it } from "vite-plus/test"
import { count, fileSize, firstName, initials, isSameName, joinNames } from "./words"

it("writes names", () => {
  expect(joinNames(["Alex", "Nadia", "Theo"])).toBe("Alex, Nadia, and Theo")
  expect(firstName(" Alex  Moreno ")).toBe("Alex")
  expect(initials("Alex Maria Moreno")).toBe("AM")
  expect(initials("alex")).toBe("AL")
})

it("counts", () => {
  expect(count(1, "answer")).toBe("1 answer")
  expect(count(1200, "answer")).toBe("1,200 answers")
  expect(count(2, "person", "people")).toBe("2 people")
})

it("takes a typed name for the same one, however it’s written", () => {
  expect(isSameName("  what's   BROKEN?", "What’s broken?")).toBe(true)
  expect(isSameName("What’s broken", "What’s broken?")).toBe(false)
})

it.each([
  [10, "1 KB"],
  [300 * 1024, "300 KB"],
  [2.4 * 1024 * 1024, "2.4 MB"],
  [24.4 * 1024 * 1024, "24 MB"]
])("writes %i bytes as %s", (bytes, words) => {
  expect(fileSize(bytes)).toBe(words)
})
