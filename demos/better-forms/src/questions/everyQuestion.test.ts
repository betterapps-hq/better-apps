import { expect, it } from "vite-plus/test"
import { everyQuestion } from "./everyQuestion"
import { newOption, newQuestion } from "./question"

it("keeps questions and choices that were taken off, after the ones that are there", () => {
  const [small, large] = [newOption("Small"), newOption("Large")]
  const size = newQuestion({ id: "q_size", title: "Size", kind: "oneChoice", options: [large] })
  const old = { ...size, title: "What size?", options: [small, large] }
  const gone = newQuestion({ id: "q_gone", title: "Your age" })
  const every = everyQuestion([{ questions: [size] }, { questions: [gone, old] }])
  expect(every.map(({ title }) => title)).toEqual(["Size", "Your age"])
  expect(every[0]?.options).toEqual([large, small])
})
