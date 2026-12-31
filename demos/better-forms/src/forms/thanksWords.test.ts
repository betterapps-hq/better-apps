import { expect, it } from "vite-plus/test"
import { fromTitleWords, splitTitle, toTitleWords } from "./thanksWords"

const questions = [{ id: "q_name", title: "Your name" }]

it("keeps an answer’s question in a title, whatever its words are", () => {
  const saved = fromTitleWords("Thank you, {Your name}! {Not a question}", questions)
  expect(saved).toBe("Thank you, {q_name}! {Not a question}")
  expect(toTitleWords(saved, [{ id: "q_name", title: "Who are you?" }])).toBe(
    "Thank you, {Who are you?}! {Not a question}"
  )
})

it("leaves out the answer to a question that’s gone", () => {
  expect(toTitleWords("Thank you{q_gone}", questions)).toBe("Thank you")
})

it("tells the answers in a title from its words", () => {
  expect(splitTitle("Hi {Your name}{Nobody}", questions)).toEqual([
    { text: "Hi ", isAnswer: false },
    { text: "{Your name}", isAnswer: true },
    { text: "{Nobody}", isAnswer: false }
  ])
})
