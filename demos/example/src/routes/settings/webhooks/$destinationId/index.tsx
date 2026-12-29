import { createFileRoute } from "@tanstack/react-router"
import { listInvoiceNumbers } from "../../../../invoices.functions"
import { requireOrganization } from "../../../../require-organization"
import { isDeliveryStatus, type DeliveryFilter } from "../../../../webhook-deliveries"
import { WebhookDetails } from "../../../../webhook-details"

interface WebhookSearch {
  /** Which deliveries show: all of them unless it says one status. */
  status?: DeliveryFilter
}

export const Route = createFileRoute("/settings/webhooks/$destinationId/")({
  validateSearch: ({ status }: Record<string, unknown>): WebhookSearch => ({
    status: isDeliveryStatus(status) ? status : undefined
  }),
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
    return { invoiceNumbers: await listInvoiceNumbers() }
  },
  head: () => ({ meta: [{ title: "Webhook – Better Invoices" }] }),
  component: Webhook
})

function Webhook() {
  const { destinationId } = Route.useParams()
  const { status } = Route.useSearch()
  const { invoiceNumbers } = Route.useLoaderData()
  return (
    <WebhookDetails key={destinationId} webhookId={destinationId} filter={status} invoiceNumbers={invoiceNumbers} />
  )
}
