import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { newOption, newQuestion, questionKinds } from "../questions/question"
import { sampleAnswers } from "./sampleAnswers"

beforeEach(() => vi.useFakeTimers({ now: new Date("2027-01-12T14:30:00Z") }))
afterEach(() => vi.useRealTimers())

it("answers every kind of question but a file", () => {
  const questions = questionKinds.map((kind) =>
    newQuestion({
      kind,
      id: `q_${kind.toLowerCase()}`,
      title: "Which one?",
      options: [newOption(), newOption("Kitchen")]
    })
  )
  const words = Object.entries(sampleAnswers(questions)).map(([id, [item]]) => [id.slice(2), item!.words])
  expect(Object.fromEntries(words)).toEqual({
    shorttext: "A few words",
    longtext: "A little more about it.",
    email: "priya@example.com",
    number: "3",
    date: "Tuesday, January 12, 2027",
    onechoice: "Kitchen",
    severalchoices: "Kitchen",
    dropdown: "Kitchen",
    rating: "4 of 5",
    agreement: "Yes"
  })
})

it("goes by what the question says", () => {
  const answers = sampleAnswers([
    newQuestion({ id: "q_name", title: "Your name" }),
    newQuestion({ id: "q_thing", title: "What is it?", example: "A toaster" }),
    newQuestion({ id: "q_age", kind: "number", lowest: 16 }),
    newQuestion({ id: "q_day", kind: "date", firstDay: "2027-01-16" }),
    newQuestion({ id: "q_empty", kind: "oneChoice" })
  ])
  expect(Object.values(answers).map(([item]) => item!.words)).toEqual([
    "Priya Nair",
    "A toaster",
    "16",
    "Saturday, January 16, 2027"
  ])
})
