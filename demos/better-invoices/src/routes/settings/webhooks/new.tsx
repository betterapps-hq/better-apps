import { createFileRoute } from "@tanstack/react-router"
import { AddWebhook } from "../../../add-webhook"
import { requireOrganization } from "../../../require-organization"

export const Route = createFileRoute("/settings/webhooks/new")({
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
  },
  head: () => ({ meta: [{ title: "Add a webhook – Better Invoices" }] }),
  component: NewWebhook
})

function NewWebhook() {
  return (
    <div className="narrow">
      <div className="page-head">
        <div>
          <h1>Add a webhook</h1>
          <p>Your system hears what happens to your invoices, as it happens.</p>
        </div>
      </div>
      <AddWebhook />
    </div>
  )
}
