import { formColors } from "../brand/formColors"
import { QuestionBox } from "../publicForm/QuestionBox"
import { useAnswerForm } from "../publicForm/useAnswerForm"
import type { Question } from "../questions/question"
import { useViewer } from "../session/useViewer"
import { useFormDraft } from "./useFormDraft"

/** One question the way people see it. */
export function QuestionLook({ question }: { question: Question }) {
  const { draft } = useFormDraft()
  const { organization } = useViewer()
  return (
    <section className="stack gap-2" aria-label="How it looks">
      <span className="setting-label" aria-hidden="true">
        How it looks
      </span>
      <div className="look form-colors" style={formColors(draft.color ?? organization.color)}>
        <Look key={`${question.id} ${question.kind}`} question={question} />
      </div>
    </section>
  )
}

function Look({ question }: { question: Question }) {
  const form = useAnswerForm({ questions: [question] })
  return (
    <div className="look-sheet paper" inert>
      <QuestionBox
        form={form}
        question={{ ...question, title: question.title || "What do you want to ask?" }}
        files={{}}
        onFile={() => undefined}
        isMarked={false}
      />
    </div>
  )
}
