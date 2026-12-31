import { useWindowEvent } from "@mantine/hooks"
import { useStore } from "@tanstack/react-form"
import { useEffect, useRef, useState } from "react"
import type { AnswerValues } from "../answers/answerValues"
import { fieldName, toAnswerValues, type FormValues } from "../answers/formValues"
import { useRefusal } from "../lib/useRefusal"
import type { Question } from "../questions/question"
import { goToFirstProblem, useAnswerForm } from "./useAnswerForm"

/** Why an answer isn't through yet, though nothing is wrong with it. */
export type Hold = "offline" | "busy"

/** What the server says to an answer that isn't through. */
type NotYet = { state: "busy" } | { state: "wrong"; problems: Record<string, string> }

interface AnswerSheetOptions {
  questions: readonly Question[]
  answers?: AnswerValues | undefined
  /** Sends the answer, and deals with it when it's through or can't be taken anymore. */
  send: (values: AnswerValues) => Promise<NotYet | undefined>
}

/** How long to wait before trying again by itself. */
const waits: Record<Hold, number> = { offline: 10_000, busy: 60_000 }

const isUploading = ({ uploading }: FormValues) => Object.values(uploading).some(Boolean)

/**
 * A sheet someone answers on, and sending it: it waits for files that are still going up, shows what the server found
 * wrong, and tries again by itself without a connection or when too many answers come at once.
 */
export function useAnswerSheet({ questions, answers, send }: AnswerSheetOptions) {
  const [hold, setHold] = useState<Hold | null>(null)
  const [isWaiting, setWaiting] = useState(false)
  // A mistake says so at its question as soon as someone leaves it. The bar over the sheet only comes from sending.
  const [isRejected, setRejected] = useState(false)
  const [refusal, setRefusal] = useState<Error | null>(null)
  const held = useRef<FormValues | null>(null)
  useRefusal(refusal)

  const form = useAnswerForm({
    questions,
    answers,
    onInvalid: () => {
      setRejected(true)
      setWaiting(false)
    },
    onSend: async (values) => {
      setRefusal(null)
      setWaiting(isUploading(values))
      if (isUploading(values)) {
        return
      }
      held.current = values
      try {
        const answer = await send(toAnswerValues(questions, values))
        setHold(answer?.state === "busy" ? "busy" : null)
        if (answer?.state === "wrong") {
          showProblems(answer.problems)
        }
      } catch (error) {
        // A browser without a connection throws a TypeError. Anything else is the server saying why.
        const isOffline = error instanceof TypeError
        setHold(isOffline ? "offline" : null)
        setRefusal(isOffline || !(error instanceof Error) ? null : error)
      }
    }
  })

  function showProblems(problems: Record<string, string>) {
    setRejected(true)
    for (const question of questions) {
      const words = problems[question.id]
      if (words) {
        form.setFieldMeta(fieldName(question), (meta) => ({
          ...meta,
          isTouched: true,
          errorMap: { ...meta.errorMap, onSubmit: words }
        }))
      }
    }
    setTimeout(goToFirstProblem, 30)
  }

  const hasUpload = useStore(form.store, ({ values }) => isUploading(values))
  useEffect(() => {
    if (isWaiting && !hasUpload) {
      void form.handleSubmit()
    }
  }, [isWaiting, hasUpload, form])

  /** Sends the same answer again. One that someone is changing waits for them. */
  function tryAgain() {
    if (hold && navigator.onLine && !form.state.isSubmitting && form.state.values === held.current) {
      void form.handleSubmit()
    }
  }
  const again = useRef(tryAgain)
  useEffect(() => {
    again.current = tryAgain
  })
  useWindowEvent("online", () => again.current())
  useEffect(() => {
    if (!hold) {
      return undefined
    }
    const timer = setInterval(() => again.current(), waits[hold])
    return () => clearInterval(timer)
  }, [hold])

  const wrong = useStore(
    form.store,
    ({ fieldMeta }) => Object.values(fieldMeta).filter((meta) => meta && meta.errors.length > 0).length
  )
  if (isRejected && wrong === 0) {
    // Everything's fixed, so the bar goes until the next time it's sent.
    setRejected(false)
  }
  const problems = isRejected ? wrong : 0
  return { form, hold: problems > 0 ? null : hold, isWaiting, problems }
}

export type AnswerSheetState = ReturnType<typeof useAnswerSheet>
