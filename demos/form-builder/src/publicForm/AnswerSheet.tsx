import { useState } from "react"
import { readyQuestions } from "../forms/formContent"
import type { ShownFile } from "../server/files.server"
import type { PublicForm } from "../server/publicForm.server"
import type { KnownFiles } from "./fields/questionProps"
import { FormPage } from "./FormPage"
import { FormProgress } from "./FormProgress"
import { FormSheet } from "./FormSheet"
import { forgetAnswer, stillFits, type KeptAnswer } from "./keptAnswer"
import { sendResponse } from "./publicForm.functions"
import { SendArea } from "./SendArea"
import type { SentAnswer } from "./SentPage"
import { SheetBar } from "./SheetBar"
import { useAnswerSheet } from "./useAnswerSheet"
import { useKeepAnswer } from "./useKeepAnswer"

interface AnswerSheetProps {
  form: PublicForm
  via: string | null
  /** What someone filled in before, on this browser. */
  kept: KeptAnswer | null
  onSent: (sent: SentAnswer) => void
  onClosed: () => Promise<void>
}

/** An open form, while someone fills it in. */
export function AnswerSheet({ form: shown, via, kept, onSent, onClosed }: AnswerSheetProps) {
  const { id: formId, versionId, content, coverUrl, brand } = shown
  const questions = readyQuestions(content)
  const [secret] = useState(() => kept?.secret ?? crypto.randomUUID())
  const [files, setFiles] = useState<KnownFiles>(kept?.files ?? {})
  const [trap, setTrap] = useState("")
  const addFile = (file: ShownFile) => setFiles((before) => ({ ...before, [file.id]: file }))

  const sheet = useAnswerSheet({
    questions,
    answers: kept ? stillFits(questions, kept) : undefined,
    send: async (values) => {
      const result = await sendResponse({ data: { formId, versionId, secret, values, via, trap } })
      if (result.state === "sent") {
        forgetAnswer(formId)
        onSent({ number: result.number, changeUrl: result.changeUrl, values, files: result.files })
        return undefined
      }
      if (result.state === "closed") {
        await onClosed()
        return undefined
      }
      return result
    }
  })
  const { form, hold, isWaiting, problems } = sheet
  const isKept = useKeepAnswer({ formId, secret, questions, form, files, wasKept: Boolean(kept) })

  return (
    <FormPage
      content={content}
      coverUrl={coverUrl}
      brand={brand}
      isSlim={problems > 0 || Boolean(hold) || isWaiting}
      progress={<FormProgress name={content.name} questions={questions} form={form} />}
      bar={problems > 0 || hold ? <SheetBar sheet={sheet} /> : undefined}
    >
      <FormSheet form={form} questions={questions} files={files} onFile={addFile}>
        <SendArea sheet={sheet} questions={questions} label={content.sendLabel} busy="Sending" isKept={isKept}>
          <TrapField value={trap} onChange={setTrap} />
        </SendArea>
      </FormSheet>
    </FormPage>
  )
}

interface TrapFieldProps {
  value: string
  onChange: (value: string) => void
}

/** A box that nobody sees or reaches with the keyboard. A program that fills in every box gives itself away. */
function TrapField({ value, onChange }: TrapFieldProps) {
  return (
    <div className="form-trap" aria-hidden="true">
      <label>
        Leave this empty
        <input
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={value}
          onChange={({ target }) => onChange(target.value)}
        />
      </label>
    </div>
  )
}
