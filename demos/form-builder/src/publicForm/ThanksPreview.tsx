import { Button } from "@buildkitgg/shadcn"
import { PencilIcon } from "lucide-react"
import type { Answers } from "../answers/answerValues"
import { fillTitle } from "../answers/describeAnswer"
import type { FormContent } from "../forms/formContent"
import { readyQuestions } from "../forms/formContent"
import type { ShownFile } from "../server/files.server"
import type { FormBrand } from "../server/publicForm.server"
import { DoneWords } from "./DoneWords"
import { FormPage } from "./FormPage"
import { Ticket } from "./Ticket"

interface ThanksPreviewProps {
  content: FormContent
  coverUrl: string | null
  brand: FormBrand
  /** The answer it thanks for. */
  number: number
  answers: Answers
  files?: Record<string, ShownFile>
}

/** What someone sees once their answer is sent, only to look at. */
export function ThanksPreview({ content, coverUrl, brand, number, answers, files = {} }: ThanksPreviewProps) {
  const { message, showsAnswers, allowsChanges } = content.thanks
  return (
    <FormPage isPreview isSlim content={content} coverUrl={coverUrl} brand={brand}>
      <div className="form-done">
        <DoneWords title={fillTitle(content, answers) || "Thank you"} message={message} />
        {showsAnswers && readyQuestions(content).length > 0 && (
          <Ticket number={number} note={content.name} content={content} answers={answers} files={files} />
        )}
        {allowsChanges && (
          <div className="form-done-actions">
            <Button variant="outline" className="button-line">
              <PencilIcon />
              Change your answer
            </Button>
          </div>
        )}
        {allowsChanges && <p className="form-done-until">You can change it until the form closes.</p>}
      </div>
    </FormPage>
  )
}
