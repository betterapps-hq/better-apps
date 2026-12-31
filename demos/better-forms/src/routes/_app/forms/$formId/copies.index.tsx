import { createFileRoute } from "@tanstack/react-router"
import { getLatestCopies } from "../../../../copies/copies.functions"
import { CopiesPage } from "../../../../copies/CopiesPage"
import { useFreshCopies } from "../../../../copies/useFreshCopies"

export const Route = createFileRoute("/_app/forms/$formId/copies/")({
  loader: ({ params }) => getLatestCopies({ data: { formId: params.formId } }),
  component: Copies
})

function Copies() {
  const { formId } = Route.useParams()
  const { pulse, latest, copies } = Route.useLoaderData()
  useFreshCopies(pulse, formId)
  return <CopiesPage formId={formId} latest={latest} copies={copies} />
}
