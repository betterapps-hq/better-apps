import { toast } from "@buildkitgg/shadcn"
import { useState } from "react"
import { mostQuestions } from "../forms/formContent"
import { focusSoon } from "../lib/focusSoon"
import { readList } from "../questions/guessKind"
import { longestTitle, type Question } from "../questions/question"
import { rowId, thanksId } from "./ids"
import { useFormDraft } from "./useFormDraft"
import { askedAs, useQuestions } from "./useQuestions"

/** What the editor has open: a question or the thank-you page. */
export interface OpenPart {
  id: string
  /** Whether nobody asked anything with it yet, so its kind still follows its words. */
  isNew: boolean
}

/** Which part of the form is open to change, and what adding questions opens. */
export function useOpenPart() {
  const { missing } = useFormDraft()
  const { questions, setQuestions } = useQuestions()
  const [opened, setOpen] = useState<OpenPart | null>(null)
  // A question that's deleted isn't open anymore.
  const question = questions.find(({ id }) => id === opened?.id)
  const open = question || opened?.id === thanksId ? opened : null

  /** Opens a question. One that asks nothing yet is as new as one that was just added. */
  const show = (id: string) => setOpen({ id, isNew: questions.some((each) => each.id === id && !each.title.trim()) })

  const [found, setFound] = useState<typeof missing>(null)
  if (missing !== found) {
    setFound(missing)
    if (missing?.where.startsWith("q_")) {
      // Publishing opens the question that isn't ready.
      show(missing.where)
    }
  }

  /** Leaves a new question behind only when it has words, since nobody asked anything before. */
  const leave = (before: Question[]) =>
    open?.isNew && question && !question.title.trim() ? before.filter(({ id }) => id !== open.id) : before

  function openPart(id: string): void {
    setQuestions(leave)
    show(id)
  }

  function close(): void {
    if (open) {
      setQuestions(leave)
      focusSoon(rowId(open.id))
      setOpen(null)
    }
  }

  /** How many more questions fit. */
  const room = mostQuestions - leave(questions).length

  function addQuestion(): void {
    if (room === 0) {
      close()
      return
    }
    const added = askedAs("")
    setQuestions((before) => [...leave(before), added])
    setOpen({ id: added.id, isNew: true })
  }

  /** Adds each line of a pasted list as a question, as far as they fit. Gives back whether it was a list. */
  function addList(text: string): boolean {
    const titles = readList(text)
    if (titles.length < 2) {
      return false
    }
    const added = titles.slice(0, room).map((title) => askedAs(title.slice(0, longestTitle)))
    setQuestions((before) => [...leave(before), ...added])
    setOpen(null)
    focusSoon(rowId(added[0]!.id))
    if (added.length < titles.length) {
      toast.add({
        title: `Added ${added.length} of ${titles.length} questions. A form can have up to ${mostQuestions}.`
      })
    }
    return true
  }

  return { open, question, openPart, close, addQuestion, addList }
}

export type OpenParts = ReturnType<typeof useOpenPart>
