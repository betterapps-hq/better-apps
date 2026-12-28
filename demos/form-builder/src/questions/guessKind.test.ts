import { expect, it } from "vite-plus/test"
import { guessKind, readList } from "./guessKind"

it.each([
  ["Your name", "shortText"],
  ["Your e-mail", "email"],
  ["Add a photo", "file"],
  ["Send me the newsletter", "agreement"],
  ["Which Saturdays can you come?", "severalChoices"],
  ["When does it suit you?", "date"],
  ["How many people come?", "number"],
  ["How was your visit?", "rating"],
  ["Which size is it?", "oneChoice"],
  ["What could be better?", "longText"]
])("guesses what “%s” asks for", (title, kind) => {
  expect(guessKind(title)).toBe(kind)
})

it("reads each line of a list as a question", () => {
  expect(readList("1. Your name\r\n2) Your email\n\n- 3 things you like\n• Why?")).toEqual([
    "Your name",
    "Your email",
    "3 things you like",
    "Why?"
  ])
})
