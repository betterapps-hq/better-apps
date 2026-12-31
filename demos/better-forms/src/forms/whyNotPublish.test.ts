import { expect, it } from "vite-plus/test"
import { newQuestion, type Question } from "../questions/question"
import { newFormContent } from "./formContent"
import { whyNotPublish } from "./whyNotPublish"

const formWith = (question: Partial<Question>) =>
  newFormContent({ name: "Fix day", questions: [newQuestion({ id: "q_one", isRequired: true, ...question })] })

it.each<[string, Partial<Question>, string]>([
  [
    "a lowest number above the highest",
    { kind: "number", title: "How many?", lowest: 10, highest: 5 },
    "The lowest number for “How many?” is more than the highest. Change one before you publish it"
  ],
  [
    "a first day after the last",
    { kind: "date", title: "Which day?", firstDay: "2027-02-01", lastDay: "2027-01-31" },
    "The first day for “Which day?” is after the last. Change one before you publish it"
  ],
  [
    "a choice of nothing",
    { kind: "oneChoice", title: "Which one?", options: [] },
    "Add an option to “Which one?” before you publish it"
  ]
])("doesn’t publish %s, which nobody could answer", (_, question, words) => {
  expect(whyNotPublish(formWith(question))).toEqual({ where: "q_one", words })
})

it.each<[string, Partial<Question>]>([
  ["one number", { kind: "number", title: "How many?", lowest: 5, highest: 5 }],
  ["one end of a range", { kind: "number", title: "How many?", lowest: 5 }],
  ["one day", { kind: "date", title: "Which day?", firstDay: "2027-02-01", lastDay: "2027-02-01" }],
  ["limits of a kind it no longer is", { kind: "shortText", title: "How many?", lowest: 10, highest: 5 }]
])("publishes a question that allows %s", (_, question) => {
  expect(whyNotPublish(formWith(question))).toBeNull()
})
