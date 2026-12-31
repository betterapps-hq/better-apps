import { expect, it } from "vite-plus/test"
import { takesFile } from "./fileTypes"

it.each([
  ["photos", "image/heic", true],
  ["photos", "application/pdf", false],
  ["documents", "application/pdf", true],
  // A document on a computer that doesn't have its app.
  ["documents", "application/octet-stream", true],
  ["documents", "image/png", false],
  ["anything", "video/mp4", true]
] as const)("says whether a question for %s takes %s", (accepts, contentType, isTaken) => {
  expect(takesFile({ accepts }, contentType)).toBe(isTaken)
})
