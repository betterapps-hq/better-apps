import { Button, buttonVariants } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { PencilIcon } from "lucide-react"
import { useDates } from "../lib/useDates"
import type { PublicForm } from "../server/publicForm.server"
import type { OwnAnswer } from "../server/responses.server"
import { DonePage } from "./DonePage"
import { Ticket } from "./Ticket"

interface OwnAnswerDoneProps {
  form: PublicForm
  answer: OwnAnswer
  /** Whether it was just changed. */
  isSaved: boolean
  onChange: () => void
}

/** Someone's own answer as the team has it: just saved, left as it was, or after the form closed. */
export function OwnAnswerDone({ form, answer, isSaved, onChange }: OwnAnswerDoneProps) {
  const dates = useDates()
  const { canChange, changedAt } = answer
  const { title, message } = whatHappened()

  function whatHappened(): { title: string; message: string } {
    const { name } = form.brand
    if (isSaved) {
      return { title: "Your changes are saved", message: `${name} sees your new answer.` }
    }
    if (canChange) {
      const day = dates.day(answer.createdAt)
      return { title: "Your answer is as it was", message: `${name} has the one you sent on ${day}.` }
    }
    return {
      title: "Your answer is in",
      message: answer.isOpen
        ? "Answers to this form can’t be changed."
        : "The form is closed, so your answer can’t be changed now."
    }
  }

  return (
    <DonePage form={{ ...form, content: answer.content }} isSlim={canChange} title={title} message={message}>
      <Ticket
        number={answer.number}
        note={isSaved && changedAt ? `Changed at ${dates.time(changedAt)}` : answer.content.name}
        content={answer.content}
        answers={answer.answers}
        files={answer.files}
      />
      {canChange && (
        <div className="form-done-actions">
          <Button variant="outline" className="button-line" onClick={onChange}>
            <PencilIcon />
            {isSaved ? "Change it again" : "Change your answer"}
          </Button>
          <Link
            from="/f/$site/$slug/answers/$responseId"
            to="/f/$site/$slug"
            className={buttonVariants({ variant: "outline", className: "button-line" })}
          >
            Send another one
          </Link>
        </div>
      )}
    </DonePage>
  )
}
