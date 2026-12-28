import { expect, it } from "vite-plus/test"
import { newOption, newQuestion, questionKinds, type Question } from "../questions/question"
import { whyNotAnswer } from "./whyNotAnswer"

const small = newOption("Small")
const large = newOption("Large")

const fileIds = (length: number) => Array.from({ length }, (_, index) => `file-${index}`)

it("takes no answer, unless the question has to be answered", () => {
  for (const kind of questionKinds) {
    expect(whyNotAnswer(newQuestion({ kind }), ["  "])).toBeUndefined()
    expect(whyNotAnswer(newQuestion({ kind, isRequired: true }), [])).toMatch(/\.$/)
  }
})

it.each<[Partial<Question>, string[], string | undefined]>([
  [{ kind: "shortText" }, ["a".repeat(200)], undefined],
  [{ kind: "shortText" }, ["a".repeat(201)], "Use at most 200 letters."],
  [{ kind: "longText" }, ["a".repeat(5001)], "Use at most 5,000 letters."],
  [{ kind: "email" }, ["alex@example.com"], undefined],
  [{ kind: "email" }, ["alex"], "Add an @ and the rest of the address."],
  [{ kind: "email" }, ["alex@example"], "Add the end of the address, such as .com"],
  [{ kind: "email" }, ["al ex@example.com"], "Check the address. It should look like alex@example.com"],
  [{ kind: "number" }, ["2.5"], undefined],
  [{ kind: "number" }, ["two"], "Type a number, such as 3."],
  [{ kind: "number", lowest: 1, highest: 3 }, ["4"], "That’s more than 3. Type a number from 1 to 3."],
  [{ kind: "number", highest: 3 }, ["4"], "That’s more than 3. Type 3 or less."],
  [{ kind: "number", lowest: 1 }, ["0"], "That’s less than 1. Type 1 or more."],
  [{ kind: "date" }, ["2027-01-16"], undefined],
  [{ kind: "date" }, ["January 16"], "Pick a day."],
  [{ kind: "date", firstDay: "2027-01-10" }, ["2027-01-09"], "Pick January 10 or later."],
  [{ kind: "date", lastDay: "2027-01-31" }, ["2027-02-01"], "Pick January 31 or earlier."],
  [{ kind: "oneChoice", options: [small, large] }, [small.id], undefined],
  [{ kind: "oneChoice", options: [small, large] }, [small.id, large.id], "Give one answer."],
  [{ kind: "dropdown", options: [small] }, [large.id], "Pick one of these."],
  [{ kind: "severalChoices", options: [small, large] }, [large.id, small.id], undefined],
  [{ kind: "severalChoices", options: [small, large] }, [small.id, small.id], "Pick from these."],
  [{ kind: "rating" }, ["5"], undefined],
  [{ kind: "rating" }, ["6"], "Pick from 1 to 5."],
  [{ kind: "rating" }, ["5", "5"], "Give one answer."],
  [{ kind: "shortText" }, ["Sam", "Sam"], "Give one answer."],
  [{ kind: "file" }, fileIds(10), undefined],
  [{ kind: "file" }, fileIds(11), "Add up to 10 files."],
  [{ kind: "file" }, ["a", "a"], "Add each file once."],
  [{ kind: "agreement" }, ["yes"], undefined],
  [{ kind: "agreement" }, ["no"], "Tick this to go on."]
])("checks an answer to %o", (question, values, problem) => {
  expect(whyNotAnswer(newQuestion(question), values)).toBe(problem)
})
