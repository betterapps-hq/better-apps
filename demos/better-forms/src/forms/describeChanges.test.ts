import { expect, it } from "vite-plus/test"
import { newOption, newQuestion, type Question } from "../questions/question"
import { describeChanges } from "./describeChanges"
import { newFormContent } from "./formContent"

const name = newQuestion({ id: "q_name", title: "Your name", isRequired: true })
const size = newQuestion({ id: "q_size", title: "Which size?", kind: "oneChoice", options: [newOption("Small")] })
const published = { ...newFormContent(), name: "Sign up", questions: [name, size] }

const withQuestions = (...questions: Question[]) =>
  describeChanges(published, { ...published, questions }).map(({ title, what }) => ({ title, what }))

it("says nothing about a form that’s the same", () => {
  expect(describeChanges(published, structuredClone(published))).toEqual([])
})

it("says what’s different about a question, the most telling first", () => {
  expect(withQuestions({ ...name, title: "Who are you?", help: "First name", isRequired: false }, size)).toEqual([
    { title: "Who are you?", what: "New words, new help text, can be left empty" }
  ])
  expect(withQuestions(name, { ...size, kind: "dropdown", isRequired: true })).toEqual([
    { title: "Which size?", what: "Another kind, has to be answered" }
  ])
})

it("lists questions that are new, deleted or in another order", () => {
  expect(withQuestions(size, name)).toEqual([{ title: "The questions", what: "Another order" }])
  expect(withQuestions(name, newQuestion({ id: "q_new" }))).toEqual([
    { title: "A question without words", what: "New question" },
    { title: "Which size?", what: "Deleted" }
  ])
})

it("lists what’s different around the questions", () => {
  const draft = { ...published, name: "", color: "#A3246B", thanks: { ...published.thanks, message: "Bye!" } }
  expect(describeChanges(published, draft).map(({ title, what }) => `${title}: ${what}`)).toEqual([
    "Untitled form: New name",
    "Cover and color: Another color",
    "Thank-you page: New message"
  ])
  const other = { ...published, description: "Hi", coverFileId: "file", sendLabel: "Sign up" }
  expect(describeChanges(published, other).map(({ what }) => what)).toEqual([
    "New description",
    "Another photo",
    "New settings"
  ])
})
