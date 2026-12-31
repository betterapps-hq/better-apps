import { createFileRoute } from "@tanstack/react-router"
import { EditWebhook } from "../../../../edit-webhook"
import { requireOrganization } from "../../../../require-organization"

interface EditSearch {
  /** The field to start at, for someone who came because a queue stopped letting us in. */
  field?: "access" | undefined
}

export const Route = createFileRoute("/settings/webhooks/$destinationId/edit")({
  validateSearch: ({ field }: Record<string, unknown>): EditSearch => ({
    field: field === "access" ? field : undefined
  }),
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
  },
  head: () => ({ meta: [{ title: "Edit webhook – Better Invoices" }] }),
  component: Edit
})

function Edit() {
  const { destinationId } = Route.useParams()
  const { field } = Route.useSearch()
  return (
    <div className="narrow">
      <div className="page-head">
        <h1>Edit webhook</h1>
      </div>
      <EditWebhook key={destinationId} webhookId={destinationId} isForAccess={field === "access"} />
    </div>
  )
}
