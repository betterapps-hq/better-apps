import { createFileRoute } from "@tanstack/react-router"
import { EditClassForm } from "../../classes/EditClassForm"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { PageSkeleton } from "../../components/PageSkeleton"
import { useSeries } from "../../lib/scheduling"
import { getClassTitle } from "../../lib/titles.functions"

export const Route = createFileRoute("/_host/classes/$id/edit")({
  loader: ({ params: { id } }) => getClassTitle({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `Edit ${loaderData ?? "class"} | Better Booking` }] }),
  component: EditClassPage
})

function EditClassPage() {
  const { id } = Route.useParams()
  const title = Route.useLoaderData()
  const { series, viewer, state, error, refresh, update, writeError } = useSeries(id)
  if (!series) {
    return (
      <>
        <PageHeader title={`Edit ${title}`} />
        {state === "error" ? <LoadError error={error} onRetry={refresh} /> : <PageSkeleton />}
      </>
    )
  }
  if (!viewer.canManage) {
    return (
      <>
        <PageHeader title={`Edit ${title}`} />
        <p className="muted">You can only change classes you host.</p>
      </>
    )
  }
  return <EditClassForm key={id} series={series} update={update} writeError={writeError} />
}
