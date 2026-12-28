import { createFileRoute } from "@tanstack/react-router"
import { requireOrganization } from "../../../../require-organization"
import { WebhookConnectionDetails } from "../../../../webhook-connection"
import { connectionHeadingId } from "../../../../webhook-connections"

export const Route = createFileRoute("/settings/webhooks/connections/$connectionId")({
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
  },
  head: () => ({ meta: [{ title: "Stripe – Better Invoices" }] }),
  component: Connection
})

function Connection() {
  const { connectionId } = Route.useParams()
  return (
    <div className="narrow">
      <div className="page-head">
        {/* Focus lands here once a new connection is there. */}
        <h1 id={connectionHeadingId} tabIndex={-1}>
          Stripe
        </h1>
      </div>
      <WebhookConnectionDetails key={connectionId} connectionId={connectionId} />
    </div>
  )
}
