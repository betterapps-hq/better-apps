import { createFileRoute } from "@tanstack/react-router"
import { requireOrganization } from "../../../require-organization"
import { webhooksHeadingId } from "../../../webhook-parts"
import { WebhookSettings } from "../../../webhook-settings"

export const Route = createFileRoute("/settings/webhooks/")({
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
  },
  head: () => ({ meta: [{ title: "Webhooks – Better Invoices" }] }),
  component: Webhooks
})

function Webhooks() {
  return (
    <div className="narrow">
      <div className="page-head">
        <div>
          {/* Focus lands here after a removal, since the removed webhook's page is gone. */}
          <h1 id={webhooksHeadingId} tabIndex={-1}>
            Webhooks
          </h1>
          <p>Tell your own systems what happens to your invoices, as it happens.</p>
        </div>
      </div>
      {/* The webhooks load in the browser, so the server render never holds them. */}
      <WebhookSettings />
    </div>
  )
}
