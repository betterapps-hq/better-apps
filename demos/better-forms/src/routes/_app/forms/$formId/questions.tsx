import { createFileRoute } from "@tanstack/react-router"
import { getNewestAnswer } from "../../../../answers/answers.functions"
import { FormEditor } from "../../../../editor/FormEditor"

export const Route = createFileRoute("/_app/forms/$formId/questions")({
  loader: ({ params }) => getNewestAnswer({ data: { formId: params.formId } }),
  component: FormEditor
})
