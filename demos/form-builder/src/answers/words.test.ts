import { expect, it } from "vite-plus/test"
import { newOption, newQuestion, type Question } from "../questions/question"
import { answerWords, joinWords } from "./words"

const kitchen = newOption("Kitchen")

it.each<[Partial<Question>, string, string]>([
  [{ kind: "shortText" }, "A toaster", "A toaster"],
  [{ kind: "oneChoice", options: [kitchen] }, kitchen.id, "Kitchen"],
  [{ kind: "dropdown", options: [kitchen] }, "o_gone", "o_gone"],
  [{ kind: "date" }, "2027-01-16", "Saturday, January 16, 2027"],
  [{ kind: "rating" }, "4", "4 of 5"],
  [{ kind: "file" }, "a-file-id", "A file"],
  [{ kind: "agreement" }, "yes", "Yes"]
])("writes an answer to %o as people read it", (question, value, words) => {
  expect(answerWords(newQuestion(question), value)).toBe(words)
})

it("writes several answers in one line", () => {
  expect(answerWords(newQuestion({ kind: "file" }), "id", "toaster.jpg")).toBe("toaster.jpg")
  expect(
    joinWords([
      { value: "1", words: "Kitchen" },
      { value: "2", words: "Bike" }
    ])
  ).toBe("Kitchen, Bike")
  expect(joinWords()).toBe("")
})
