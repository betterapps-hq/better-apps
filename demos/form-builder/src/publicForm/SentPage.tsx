import { Button, buttonVariants } from "@buildkitgg/shadcn"
import { PencilIcon } from "lucide-react"
import type { AnswerValues } from "../answers/answerValues"
import { fillTitle } from "../answers/describeAnswer"
import { toAnswers } from "../answers/toAnswers"
import { readyQuestions } from "../forms/formContent"
import { copyText } from "../lib/copyText"
import type { PublicForm } from "../server/publicForm.server"
import { DonePage } from "./DonePage"
import type { KnownFiles } from "./fields/questionProps"
import { Ticket } from "./Ticket"

/** An answer that just went through. */
export interface SentAnswer {
  number: number
  /** The private link to change it with, unless the team turned that off. */
  changeUrl: string | null
  values: AnswerValues
  files: KnownFiles
}

interface SentPageProps {
  form: PublicForm
  sent: SentAnswer
  onAgain: () => void
}

/** Thanks for an answer, in the team's own words. */
export function SentPage({ form, sent: { number, changeUrl, values, files }, onAgain }: SentPageProps) {
  const { content } = form
  const { message, showsAnswers } = content.thanks
  const answers = toAnswers(readyQuestions(content), values, files)
  return (
    <DonePage form={form} isSlim title={fillTitle(content, answers) || "Thank you"} message={message}>
      {showsAnswers && <Ticket number={number} note={content.name} content={content} answers={answers} files={files} />}
      <div className="form-done-actions">
        {changeUrl && (
          <a href={changeUrl} className={buttonVariants({ variant: "outline", className: "button-line" })}>
            <PencilIcon />
            Change your answer
          </a>
        )}
        <Button variant="outline" className="button-line" onClick={onAgain}>
          Send another one
        </Button>
      </div>
      {changeUrl && (
        <p className="form-done-until">
          You can change it until the form closes. To come back later,{" "}
          <button type="button" className="text-link" onClick={() => void copyText(changeUrl, "Link")}>
            copy your link
          </button>
          .
        </p>
      )}
    </DonePage>
  )
}
