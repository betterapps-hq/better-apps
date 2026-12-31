import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import type { Decorator } from "@storybook/react-vite"
import { getRouteApi, RouterContextProvider } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { AppProviders } from "../src/app-shell"
import { InvoiceCommentsProvider } from "../src/invoice-comments"
import type { SummarizedInvoice } from "../src/invoice-summary"
import { alerts } from "../src/ui"
import { openAt, startVisit, type OpenRouter, type Visit } from "./open"

interface AroundProps {
  router: OpenRouter
  children: ReactNode
}

/** What a part of a page finds around it in the app: links, what the page loaded, dialogs and short messages. */
function Around({ router, children }: AroundProps) {
  return (
    <RouterContextProvider router={router}>
      <AppProviders>
        <AlertRegion manager={alerts} label="Messages" />
        {children}
      </AppProviders>
    </RouterContextProvider>
  )
}

const inApp: Decorator = (Story, { loaded }) => (
  <Around router={(loaded as { router: OpenRouter }).router}>
    <Story />
  </Around>
)

export interface SectionVisit extends Visit {
  /** The address of the page that it's on. */
  on: string
}

/** Who looks at a part of a page, and what happened before. */
export const seenBy = (visit: SectionVisit) => ({ visit })

/** What the stories of a part of a page share. Each says who's looking with `seenBy`. */
export const section = {
  loaders: [
    async ({ parameters }: { parameters: Record<string, unknown> }) => {
      const { on, ...visit } = (parameters as ReturnType<typeof seenBy>).visit
      await startVisit(visit)
      return { router: await openAt(on) }
    }
  ],
  decorators: [inApp]
}

const invoicePage = getRouteApi("/invoices/$invoiceId")

interface OfInvoiceProps {
  children: (invoice: SummarizedInvoice) => ReactNode
}

/** Gives a part of an invoice's page the invoice, as the page loaded it. */
export function OfInvoice({ children }: OfInvoiceProps) {
  const invoice = invoicePage.useLoaderData()
  return (
    <InvoiceCommentsProvider subject={{ subjectType: "invoice", subjectId: invoice.id }}>
      {children(invoice)}
    </InvoiceCommentsProvider>
  )
}
