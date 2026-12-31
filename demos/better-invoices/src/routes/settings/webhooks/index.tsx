import { createFileRoute } from "@tanstack/react-router"
import { requireOrganization } from "../../../require-organization"
import { WebhookSettings } from "../../../webhook-settings"

export const Route = createFileRoute("/settings/webhooks/")({
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
  },
  head: () => ({ meta: [{ title: "Webhooks – Better Invoices" }] }),
  // The webhooks load in the browser, so the server render never holds them.
  component: WebhookSettings
})
