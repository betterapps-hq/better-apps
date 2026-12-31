import { createFileRoute } from "@tanstack/react-router"
import { AnswerGone } from "../../../../../publicForm/AnswerGone"
import { formHead } from "../../../../../publicForm/formHead"
import { loadForm } from "../../../../../publicForm/loadForm"
import { NoFormHere } from "../../../../../publicForm/NoFormHere"
import { OwnAnswerPage } from "../../../../../publicForm/OwnAnswerPage"
import { getOwnAnswer } from "../../../../../publicForm/publicForm.functions"

/** Someone's own answer, for whoever has its private link. */
export const Route = createFileRoute("/f/$site/$slug/answers/$responseId")({
  loader: async ({ params }) => {
    const [form, answer] = await Promise.all([
      loadForm(params),
      getOwnAnswer({ data: { responseId: params.responseId } })
    ])
    return { form, answer }
  },
  head: ({ loaderData }) => {
    const { meta } = formHead(loaderData?.form)
    return { meta: [...meta, { name: "robots", content: "noindex" }] }
  },
  component: OwnAnswerRoute,
  notFoundComponent: NoFormHere
})

function OwnAnswerRoute() {
  const { form, answer } = Route.useLoaderData()
  return answer ? <OwnAnswerPage key={answer.id} form={form} answer={answer} /> : <AnswerGone form={form} />
}
