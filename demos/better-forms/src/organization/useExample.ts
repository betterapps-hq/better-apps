import { useLoaderData } from "@tanstack/react-router"
import { useState } from "react"
import type { FormContent } from "../forms/formContent"
import { templates } from "../forms/templates"

/** A made-up form, with ids that are the same on the server and in the browser. */
function makeStarter(): FormContent {
  const content = templates.find(({ id }) => id === "sign-up")!.make()
  return {
    ...content,
    questions: content.questions.map((question, at) => ({
      ...question,
      id: `example-${at}`,
      options: question.options.map((option, place) => ({ ...option, id: `example-${at}-${place}` }))
    }))
  }
}

/** The form that shows what people see, or a made-up one before the organization has published any. */
export function useExample() {
  const { shown, ...counts } = useLoaderData({ from: "/_app/_home/_manage" })
  const [starter] = useState(makeStarter)
  return { ...counts, form: shown ?? { content: starter, coverUrl: null, slug: "come-and-help" } }
}
