import { useDebouncedCallback, useWindowEvent } from "@mantine/hooks"
import { useStore } from "@tanstack/react-form"
import { useEffect, useState } from "react"
import { toAnswerValues } from "../answers/formValues"
import type { Question } from "../questions/question"
import type { KnownFiles } from "./fields/questionProps"
import { forgetAnswer, keepAnswer } from "./keptAnswer"
import type { AnswerForm } from "./useAnswerForm"

interface KeepAnswerOptions {
  formId: string
  responseId: string
  questions: readonly Question[]
  form: AnswerForm
  files: KnownFiles
  /** Whether it's one that was kept before. */
  wasKept: boolean
}

/** Keeps an answer in the browser while someone fills it in. Gives back whether it's kept now. */
export function useKeepAnswer({ formId, responseId, questions, form, files, wasKept }: KeepAnswerOptions): boolean {
  const values = useStore(form.store, (state) => state.values)
  const [isKept, setKept] = useState(wasKept)

  const keep = useDebouncedCallback(
    () => {
      const given = toAnswerValues(questions, form.state.values)
      if (Object.keys(given).length === 0) {
        forgetAnswer(formId)
        setKept(false)
        return
      }
      const used = new Set(Object.values(given).flat())
      const usedFiles = Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id)))
      setKept(keepAnswer(formId, { responseId, values: given, files: usedFiles }))
    },
    { delay: 300, flushOnUnmount: false }
  )

  useEffect(() => {
    if (form.state.isTouched) {
      keep()
    }
  }, [values, form, keep])
  useWindowEvent("pagehide", () => keep.flush())
  return isKept
}
