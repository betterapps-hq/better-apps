import { BetterAppsProvider } from "@better-apps/react"
import { createFileRoute, Link, notFound } from "@tanstack/react-router"
import { createBetterAppsClient } from "better-apps/client"
import { useMemo } from "react"
import type { App } from "../../better-apps.server"
import { invoices, visitorHeader, visitors, type Visitor } from "../../demo"
import { InvoicePage } from "../../invoice-page"

export const Route = createFileRoute("/invoices/$invoiceId")({
  validateSearch: (search): { as: Visitor } => ({
    as: visitors.find(({ id }) => id === search.as)?.id ?? "ada"
  }),
  loader: ({ params }) => {
    const invoice = invoices.find(({ id }) => id === params.invoiceId)
    if (!invoice) {
      throw notFound()
    }
    return invoice
  },
  notFoundComponent: () => (
    <main className="page">
      <h1>Invoice not found</h1>
      <Link to="/">See all invoices</Link>
    </main>
  ),
  component: InvoiceRoute
})

function InvoiceRoute() {
  const invoice = Route.useLoaderData()
  const { as } = Route.useSearch()
  // Each visitor has a client of their own, so switching joins as someone else.
  const client = useMemo(() => createBetterAppsClient<App>({ headers: { [visitorHeader]: as } }), [as])
  return (
    <main className="page">
      <nav aria-label="View as">
        <span>View as</span>
        {visitors.map(({ id, name }) => (
          <Link
            key={id}
            to="/invoices/$invoiceId"
            params={{ invoiceId: invoice.id }}
            search={{ as: id }}
            aria-current={id === as ? "true" : undefined}
          >
            {name}
          </Link>
        ))}
      </nav>
      <BetterAppsProvider client={client}>
        <InvoicePage key={`${as} ${invoice.id}`} invoice={invoice} />
      </BetterAppsProvider>
    </main>
  )
}
