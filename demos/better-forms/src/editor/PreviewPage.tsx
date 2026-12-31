import { getRouteApi } from "@tanstack/react-router"
import { readyQuestions } from "../forms/formContent"
import { FormPreview } from "../publicForm/FormPreview"
import { ThanksPreview } from "../publicForm/ThanksPreview"
import { useViewer } from "../session/useViewer"
import { thanksId } from "./ids"
import { sampleAnswers } from "./sampleAnswers"
import { useFormDraft } from "./useFormDraft"

const route = getRouteApi("/_app/forms/$formId/questions")

interface PreviewPageProps {
  /** What the editor has open. */
  marked: string | undefined
}

/** The form's page as it would be now. It's only to look at, so nobody sends an answer from here. */
export function PreviewPage({ marked }: PreviewPageProps) {
  const newest = route.useLoaderData()
  const { draft, coverUrl } = useFormDraft()
  const { organization } = useViewer()
  const questions = readyQuestions(draft)
  const page = { content: draft, coverUrl, brand: organization }
  return (
    <div className="preview-page" inert>
      {marked === thanksId ? (
        // The newest answer's thank-you page, or one that's made up before there are any.
        <ThanksPreview
          {...page}
          number={newest?.number ?? 1}
          answers={newest?.answers ?? sampleAnswers(questions)}
          files={newest?.files}
        />
      ) : (
        <FormPreview
          key={questions.map(({ id, kind }) => id + kind).join(" ")}
          {...page}
          questions={questions}
          marked={marked}
        />
      )}
    </div>
  )
}
