import { Avatar, AvatarFallback } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { MessageSquareIcon } from "lucide-react"
import { useId, type CSSProperties, type ReactNode } from "react"
import { initials } from "./app-shell"
import { StatusLabel } from "./components"
import type { InvoiceStatus } from "./db/schema"
import { formatDate, formatMoney, formatMonth, plural, totalsByCurrency } from "./format"
import { DraftStanding, useWaitingForYou, type WaitingRequest } from "./invoice-approval"
import type { ListedInvoice } from "./invoices.functions"
import { commentsRepository } from "./repositories"

/** The two halves of the list: what still needs something, and what's done. */
export const invoiceViews = ["open", "paid"] as const

export type InvoiceView = (typeof invoiceViews)[number]

export const viewOf = ({ status }: ListedInvoice): InvoiceView => (status === "paid" ? "paid" : "open")

/** How the invoices in each group can be ordered. By date puts what's most urgent first. */
export const invoiceOrders = { date: "Date", amount: "Amount", customer: "Customer" } as const

export type InvoiceOrder = keyof typeof invoiceOrders

const comparators: Record<InvoiceOrder, (a: ListedInvoice, b: ListedInvoice) => number> = {
  date: (a, b) => (a.paidOn && b.paidOn ? b.paidOn.localeCompare(a.paidOn) : a.dueOn.localeCompare(b.dueOn)),
  amount: (a, b) => b.amount - a.amount,
  customer: (a, b) => a.customer.localeCompare(b.customer)
}

interface InvoiceGroup {
  title: string
  invoices: ListedInvoice[]
}

/** Open invoices by what they need, the most pressing first, and paid ones by the month they were paid. */
function groupsOf(invoices: readonly ListedInvoice[], waiting: ReadonlyMap<string, WaitingRequest>): InvoiceGroup[] {
  const mine = invoices.filter(({ id }) => waiting.has(id))
  const others = invoices.filter(({ id }) => !waiting.has(id))
  const inStatus = (status: InvoiceStatus) => others.filter((invoice) => invoice.status === status)
  const paid = inStatus("paid").toSorted(comparators.date)
  const months = Map.groupBy(paid, ({ paidOn, dueOn }) => formatMonth(paidOn ?? dueOn))
  return [
    { title: "Waiting for you", invoices: mine },
    { title: "Overdue", invoices: inStatus("overdue") },
    { title: "Sent", invoices: inStatus("sent") },
    { title: "Drafts", invoices: inStatus("draft") },
    ...[...months].map(([title, inMonth]) => ({ title, invoices: inMonth }))
  ].filter((group) => group.invoices.length > 0)
}

const list = new Intl.ListFormat("en-GB")

/** What invoices come to, with each currency on its own, such as "$1,200.00 and €300.00". */
const totalOf = (invoices: readonly ListedInvoice[]) =>
  list.format(totalsByCurrency(invoices).map(({ amount, currency }) => formatMoney(amount, currency)))

interface InvoiceGroupsProps {
  invoices: readonly ListedInvoice[]
  order: InvoiceOrder
}

/** Invoices in groups, each opening from anywhere on its row. */
export function InvoiceGroups({ invoices, order }: InvoiceGroupsProps) {
  const waiting = useWaitingForYou()
  const counts = commentsRepository.views.useThreadCounts(
    "invoice",
    invoices.map(({ id }) => id)
  )
  return groupsOf(invoices, waiting).map((group) => (
    <Group key={group.title} title={group.title} total={totalOf(group.invoices)} count={group.invoices.length}>
      {group.invoices.toSorted(comparators[order]).map((invoice) => (
        <InvoiceRow
          key={invoice.id}
          invoice={invoice}
          request={waiting.get(invoice.id)}
          openThreads={counts[invoice.id]?.open ?? 0}
        />
      ))}
    </Group>
  ))
}

interface GroupProps {
  title: string
  total: string
  count: number
  children: ReactNode
}

function Group({ title, total, count, children }: GroupProps) {
  const id = useId()
  return (
    <section className="invoice-group" aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        <span>
          <span className="visually-hidden">{plural(count, "invoice", "invoices")}, </span>
          <span aria-hidden="true">{count}</span>
        </span>
        {/* One invoice says its own amount. */}
        {count > 1 && <span className="group-total">{total}</span>}
      </header>
      <ul>{children}</ul>
    </section>
  )
}

interface InvoiceRowProps {
  invoice: ListedInvoice
  /** What someone asked the viewer for, when it waits on them. */
  request: WaitingRequest | undefined
  openThreads: number
}

/** A color for a customer's initials that stays the same everywhere, so theirs are easy to spot. */
function customerColor(customer: string) {
  const hues = [25, 75, 145, 195, 250, 320]
  const sum = [...customer].reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0)
  return { "--hue": hues[sum % hues.length] } as CSSProperties
}

/** Whose invoice it is and for how much, with what it's waiting for in between. */
function InvoiceRow({ invoice, request, openThreads }: InvoiceRowProps) {
  const { id, number, customer, amount, currency } = invoice
  return (
    <li className="invoice-row">
      <Avatar className="customer-mark" style={customerColor(customer)} aria-hidden="true">
        <AvatarFallback>{initials(customer)}</AvatarFallback>
      </Avatar>
      <Link to="/invoices/$invoiceId" params={{ invoiceId: id }}>
        {customer}
      </Link>
      <span className="row-number">
        {number}
        {openThreads > 0 && (
          <span className="comment-count">
            <MessageSquareIcon aria-hidden="true" />
            {openThreads}
            <span className="visually-hidden">
              {openThreads === 1 ? "open comment thread" : "open comment threads"}
            </span>
          </span>
        )}
      </span>
      <span className="row-state">{request ? request.title : <State invoice={invoice} />}</span>
      {request && <span className="row-detail">Asked by {request.askedBy}</span>}
      {!request && invoice.status !== "paid" && (
        <span className="row-detail">
          {invoice.status === "draft" && "Due "}
          <time dateTime={invoice.dueOn}>{formatDate(invoice.dueOn)}</time>
        </span>
      )}
      {request && (
        <span className="row-review" aria-hidden="true">
          Review
        </span>
      )}
      <span className="row-amount">{formatMoney(amount, currency)}</span>
    </li>
  )
}

/** Where it stands, beyond what its group says: when payment is or was due, when it came, or a draft's approval. */
function State({ invoice }: { invoice: ListedInvoice }) {
  const { id, status, paidOn, daysToDue } = invoice
  if (status === "draft") {
    return <DraftStanding invoiceId={id} />
  }
  if (status === "paid") {
    return paidOn ? <>Paid {formatDate(paidOn)}</> : <StatusLabel status="paid" />
  }
  if (daysToDue < 0) {
    return <span className="late">{plural(-daysToDue, "day", "days")} overdue</span>
  }
  if (daysToDue < 2) {
    return daysToDue === 0 ? "Due today" : "Due tomorrow"
  }
  return `Due in ${daysToDue} days`
}

/** What customers still owe, with how much of it is late, for each currency on its own. */
export function Owed({ invoices }: { invoices: readonly ListedInvoice[] }) {
  const owed = totalsByCurrency(invoices.filter(({ status }) => status === "sent" || status === "overdue"))
  const late = new Map(
    totalsByCurrency(invoices.filter(({ status }) => status === "overdue")).map((total) => [
      total.currency,
      total.amount
    ])
  )
  return (
    <section className="owed side-card" aria-labelledby="owed-title">
      <h2 id="owed-title">Owed to you</h2>
      {owed.length === 0 && <p className="muted">Every invoice you’ve sent is paid.</p>}
      {owed.map(({ currency, amount }) => {
        const overdue = late.get(currency) ?? 0
        return (
          <div key={currency}>
            <p className="invoice-amount">{formatMoney(amount, currency)}</p>
            <div className="owed-bar" aria-hidden="true">
              {overdue > 0 && <span style={{ flexGrow: overdue }} className="owed-late" />}
              {amount > overdue && <span style={{ flexGrow: amount - overdue }} />}
            </div>
            <p>
              {overdue > 0 ? (
                <>
                  <strong>{formatMoney(overdue, currency)}</strong> overdue
                </>
              ) : (
                "Nothing overdue"
              )}
            </p>
          </div>
        )
      })}
    </section>
  )
}
