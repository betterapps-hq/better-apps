import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { FileQuestionIcon, ReceiptTextIcon } from "lucide-react"
import { loadInvoiceActivity } from "../../activity.functions"
import { loadInvoiceApproval } from "../../approvals.functions"
import { loadInvoiceComments } from "../../comments.functions"
import type { InvoiceLine } from "../../db/schema"
import { formatDate, formatMoney } from "../../format"
import { InvoiceCommentsProvider } from "../../invoice-comments"
import { FilesPanel } from "../../invoice-files"
import { InvoiceSummary, type SummarizedInvoice } from "../../invoice-summary"
import { Timeline } from "../../invoice-timeline"
import { getInvoice } from "../../invoices.functions"
import { toSignIn } from "../../sign-in-redirect"
import { useViewer } from "../../viewer"

export const Route = createFileRoute("/invoices/$invoiceId")({
  loader: async ({ params, context, location }) => {
    const [invoice, comments, approval, activity] = await Promise.all([
      getInvoice({ data: { id: params.invoiceId } }),
      // If comments fail to load here, the panel loads them again and reports what went wrong.
      loadInvoiceComments({ data: { invoiceId: params.invoiceId } }).catch(() => null),
      // The same goes for its approval.
      loadInvoiceApproval({ data: { invoiceId: params.invoiceId } }).catch(() => null),
      loadInvoiceActivity({ data: { invoiceId: params.invoiceId } })
    ])
    if (!invoice) {
      throw toSignIn(location)
    }
    if (approval) {
      context.workflows.hydrate(approval.store)
    }
    if (comments) {
      context.comments.hydrate(comments)
    }
    return { ...invoice, activity, plan: approval?.plan ?? null }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData ? loaderData.number : "Invoice"} – Better Invoices` }]
  }),
  component: InvoicePage,
  notFoundComponent: InvoiceNotFound
})

/** An invoice with what it bills for, as the loader returns it. */
type LoadedInvoice = SummarizedInvoice & { lines: InvoiceLine[] }

const percent = (basisPoints: number) =>
  new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 }).format(basisPoints / 10_000)

function InvoicePage() {
  const invoice = Route.useLoaderData()
  const viewer = useViewer()
  // Someone signed out only gets here through a share link, which lets them read the comments, and add some if it was
  // shared for commenting.
  return (
    <InvoiceCommentsProvider subject={{ subjectType: "invoice", subjectId: invoice.id }}>
      <div className="invoice-layout">
        <InvoiceSummary invoice={invoice} />
        <InvoiceSheet invoice={invoice} />
        {viewer && <FilesPanel invoiceId={invoice.id} />}
        <Timeline invoice={invoice} activity={invoice.activity} plan={invoice.plan} />
      </div>
    </InvoiceCommentsProvider>
  )
}

/** The invoice as the customer gets it. */
function InvoiceSheet({ invoice }: { invoice: LoadedInvoice }) {
  const subtotal = invoice.lines.reduce((sum, line) => sum + line.quantity * line.unitAmount, 0)
  const tax = invoice.amount - subtotal
  const money = (amount: number) => formatMoney(amount, invoice.currency)

  return (
    <article className="invoice-sheet" aria-labelledby="sheet-title">
      <div className="sheet-top">
        <div className="sheet-from">
          <span className="brand-mark" aria-hidden="true">
            <ReceiptTextIcon size={16} />
          </span>
          <div>
            <p className="sheet-company">Better Apps Studio</p>
            <p className="address">410 Market Street, San Francisco, CA 94105</p>
          </div>
        </div>
        <p id="sheet-title" className="sheet-title">
          Invoice {invoice.number}
        </p>
      </div>
      <div className="sheet-parties">
        <div>
          <p className="label">Bill to</p>
          <p>{invoice.customer}</p>
          <p className="address">{invoice.customerEmail}</p>
          <p className="address">{invoice.customerAddress}</p>
        </div>
        <dl className="sheet-dates">
          <div>
            <dt className="label">Issued</dt>
            <dd>
              <time dateTime={invoice.issuedOn}>{formatDate(invoice.issuedOn)}</time>
            </dd>
          </div>
          <div>
            <dt className="label">Due</dt>
            <dd>
              <time dateTime={invoice.dueOn}>{formatDate(invoice.dueOn)}</time>
            </dd>
          </div>
          {invoice.paidOn && (
            <div>
              <dt className="label">Paid</dt>
              <dd>
                <time dateTime={invoice.paidOn}>{formatDate(invoice.paidOn)}</time>
              </dd>
            </div>
          )}
        </dl>
      </div>
      <div className="sheet-lines">
        <div className="sheet-heads" aria-hidden="true">
          <span>Description</span>
          <span>Quantity</span>
          <span>Price</span>
          <span>Amount</span>
        </div>
        <ul aria-label="What it’s for">
          {invoice.lines.map((line) => (
            <li key={line.id}>
              <p className="line-what">
                <span>{line.description}</span>
                <span className="line-each" data-single={line.quantity === 1 || undefined}>
                  <span>{line.quantity}</span>
                  <span className="line-times"> × </span>
                  <span>{money(line.unitAmount)}</span>
                </span>
              </p>
              <p className="line-amount">{money(line.quantity * line.unitAmount)}</p>
            </li>
          ))}
        </ul>
      </div>
      <div className="sheet-totals">
        <dl>
          {tax > 0 && (
            <>
              <div>
                <dt>Subtotal</dt>
                <dd>{money(subtotal)}</dd>
              </div>
              <div>
                <dt>Tax ({percent(invoice.taxRate)})</dt>
                <dd>{money(tax)}</dd>
              </div>
            </>
          )}
          <div className="grand">
            <dt>Total</dt>
            <dd>{money(invoice.amount)}</dd>
          </div>
          {invoice.status === "paid" && (
            <div>
              <dt>Amount due</dt>
              <dd>{money(0)}</dd>
            </div>
          )}
        </dl>
      </div>
      {invoice.notes && (
        <div className="sheet-notes">
          <p className="label">Notes</p>
          <p>{invoice.notes}</p>
        </div>
      )}
    </article>
  )
}

function InvoiceNotFound() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestionIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>Invoice not found</h1>
        </EmptyTitle>
        <EmptyDescription>There’s no invoice at this address. It may have been deleted.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/invoices" />} nativeButton={false}>
          All invoices
        </Button>
      </EmptyContent>
    </Empty>
  )
}
