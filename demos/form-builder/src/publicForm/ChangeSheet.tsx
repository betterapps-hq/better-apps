import { Button } from "@buildkitgg/shadcn"
import { PencilIcon } from "lucide-react"
import { useState } from "react"
import { readyQuestions } from "../forms/formContent"
import { useDates } from "../lib/useDates"
import type { ShownFile } from "../server/files.server"
import type { PublicForm } from "../server/publicForm.server"
import type { OwnAnswer } from "../server/responses.server"
import type { KnownFiles } from "./fields/questionProps"
import { FormPage } from "./FormPage"
import { FormSheet } from "./FormSheet"
import { changeResponse } from "./publicForm.functions"
import { SendArea } from "./SendArea"
import { SheetBar } from "./SheetBar"
import { useAnswerSheet } from "./useAnswerSheet"

interface ChangeSheetProps {
  form: PublicForm
  answer: OwnAnswer
  onSaved: () => Promise<void>
  onClosed: () => Promise<void>
  onLeave: () => void
}

/** An answer that was sent, while whoever gave it changes it. It's on the form as it was when they answered. */
export function ChangeSheet({ form: shown, answer, onSaved, onClosed, onLeave }: ChangeSheetProps) {
  const dates = useDates()
  const { content } = answer
  const questions = readyQuestions(content)
  const [files, setFiles] = useState<KnownFiles>(answer.files)
  const addFile = (file: ShownFile) => setFiles((before) => ({ ...before, [file.id]: file }))
  const sheet = useAnswerSheet({
    questions,
    answers: Object.fromEntries(
      Object.entries(answer.answers).map(([id, items]) => [id, items.map(({ value }) => value)])
    ),
    send: async (values) => {
      const result = await changeResponse({ data: { responseId: answer.id, values } })
      if (result.state === "wrong") {
        return result
      }
      await (result.state === "changed" ? onSaved() : onClosed())
      return undefined
    }
  })
  return (
    <FormPage
      content={content}
      coverUrl={shown.coverUrl}
      brand={shown.brand}
      isSlim
      bar={
        <SheetBar sheet={sheet}>
          <div className="form-bar is-yellow">
            <PencilIcon className="icon" />
            <span className="only-narrow">You’re changing your answer</span>
            <span className="only-wide">You’re changing the answer you sent on {dates.day(answer.createdAt)}.</span>
          </div>
        </SheetBar>
      }
    >
      <FormSheet form={sheet.form} questions={questions} files={files} onFile={addFile} before={answer.answers}>
        <SendArea sheet={sheet} questions={questions} label="Save changes" busy="Saving">
          <Button variant="ghost" className="button-quiet" onClick={onLeave}>
            Leave it as it was
          </Button>
        </SendArea>
      </FormSheet>
    </FormPage>
  )
}
