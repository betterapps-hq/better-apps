import { Button } from "@buildkitgg/shadcn"
import type { FormContent } from "../forms/formContent"
import type { Question } from "../questions/question"
import type { FormBrand } from "../server/publicForm.server"
import { FormPage } from "./FormPage"
import { FormProgress } from "./FormProgress"
import { FormSheet } from "./FormSheet"
import { useAnswerForm } from "./useAnswerForm"

interface FormPreviewProps {
  content: FormContent
  coverUrl: string | null
  brand: FormBrand
  questions: readonly Question[]
  /** The question that's open in the editor. */
  marked?: string | undefined
}

/**
 * A form's page, only to look at. A form keeps the answers it started with, so other questions need another `key`.
 */
export function FormPreview({ content, coverUrl, brand, questions, marked }: FormPreviewProps) {
  const answers = Object.fromEntries(questions.filter(({ kind }) => kind === "rating").map(({ id }) => [id, ["4"]]))
  const form = useAnswerForm({ questions, answers })
  return (
    <FormPage
      isPreview
      content={content}
      coverUrl={coverUrl}
      brand={brand}
      progress={<FormProgress name={content.name} questions={questions} form={form} />}
    >
      <FormSheet form={form} questions={questions} files={{}} onFile={() => undefined} marked={marked}>
        <Button>{content.sendLabel}</Button>
      </FormSheet>
    </FormPage>
  )
}
