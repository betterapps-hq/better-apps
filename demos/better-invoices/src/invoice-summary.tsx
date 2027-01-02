import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import { EllipsisIcon, PrinterIcon } from "lucide-react"
import { useRef, useState, type ReactNode, type RefObject } from "react"
import type { Activity } from "./activity"
import { approvalOf, type Approvers } from "./approval"
import type { ApprovalPlan } from "./approvals.functions"
import { StatusLabel, statusLabels } from "./components"
import type { Invoice, InvoiceStatus } from "./db/schema"
import { dayOf, formatDate, formatMoney, plural } from "./format"
import {
  allOf,
  anyOf,
  ApprovalPanel,
  DraftStanding,
  useActivity,
  useApprovers,
  useInvoiceApproval
} from "./invoice-approval"
import { ShareInvoice } from "./invoice-share"
import { setInvoiceStatus } from "./invoices.functions"
import { InvoiceViewers } from "./InvoiceViewers"
import { alerts, modals } from "./ui"
import { useTeamMember } from "./viewer"

/** What the top of an invoice's page shows, as its loader returns it. */
export interface SummarizedInvoice extends Invoice {
  /** How many days ago payment was due, or 0 until then. */
  daysLate: number
  /** Whether whoever's reading is in the invoice's organization, rather than someone with a link. */
  isTeam: boolean
  showViewers: boolean
  /** Who its approval can ask. */
  approvers: Approvers
  activity: Activity[]
  plan: ApprovalPlan | null
}

type MoveTo = (status: InvoiceStatus, message: string) => Promise<void>

/**
 * Changes an invoice's status, then says so. Focus moves to the page's title, since the button may be gone. Whatever
 * starts a change is disabled while it's `busy` with one.
 */
function useMoveInvoice(invoice: Invoice, titleRef: RefObject<HTMLHeadingElement | null>) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  const moveTo: MoveTo = async (status, message) => {
    setBusy(true)
    try {
      await setInvoiceStatus({ data: { id: invoice.id, status } })
      await router.invalidate()
      alerts.dismiss("invoice-status")
      toast.add({ title: message, timeout: 4000 })
      titleRef.current?.focus()
    } catch (error) {
      alerts.error({
        id: "invoice-status",
        title: "The invoice couldn’t be changed",
        body: error instanceof Error ? error.message : "Try again in a moment."
      })
    } finally {
      setBusy(false)
    }
  }
  return { busy, moveTo }
}

/** The top of an invoice's page: which one it is and where it stands, then how much, by when and what to do about it. */
export function InvoiceSummary({ invoice }: { invoice: SummarizedInvoice }) {
  const member = useTeamMember()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const { busy, moveTo } = useMoveInvoice(invoice, titleRef)
  const { status } = invoice
  return (
    <>
      <InvoiceHeader invoice={invoice} titleRef={titleRef} busy={busy} moveTo={moveTo} />
      <section className="invoice-summary side-card" aria-label="Summary">
        <div>
          <p className="label">{{ draft: "Total", sent: "Amount due", overdue: "Amount due", paid: "Paid" }[status]}</p>
          <p className="invoice-amount">{formatMoney(invoice.amount, invoice.currency)}</p>
        </div>
        {member && invoice.showViewers && <InvoiceViewers key={invoice.id} invoiceId={invoice.id} />}
        {member && status === "draft" && (
          <ApprovalPanel
            invoice={invoice}
            isSending={busy}
            onSend={async () => moveTo("sent", `${invoice.number} marked as sent`)}
          />
        )}
        {member && (status === "sent" || status === "overdue") && (
          <RecordPayment invoice={invoice} busy={busy} moveTo={moveTo} />
        )}
        <Facts invoice={invoice} />
      </section>
    </>
  )
}

/** Where an invoice stands, in a few words. A late one says how late. */
function Standing({ invoice }: { invoice: SummarizedInvoice }) {
  const member = useTeamMember()
  const { status, daysLate } = invoice
  if (member && status === "draft") {
    return <DraftStanding invoiceId={invoice.id} />
  }
  return status === "overdue" && daysLate > 0 ? (
    <span className="status status-overdue">{plural(daysLate, "day", "days")} overdue</span>
  ) : (
    <StatusLabel status={status} />
  )
}

interface InvoiceHeaderProps {
  invoice: SummarizedInvoice
  titleRef: RefObject<HTMLHeadingElement | null>
  busy: boolean
  moveTo: MoveTo
}

/** The invoice's number, where it stands and who it's for, with what's done to it less often. */
function InvoiceHeader({ invoice, titleRef, busy, moveTo }: InvoiceHeaderProps) {
  const member = useTeamMember()
  const { status, number } = invoice
  return (
    <header className="invoice-head">
      <div className="invoice-name">
        <h1 ref={titleRef} tabIndex={-1}>
          {number}
        </h1>
        <Standing invoice={invoice} />
        <p>{invoice.customer}</p>
      </div>
      <div className="invoice-tools">
        {member && <ShareInvoice invoiceId={invoice.id} number={number} />}
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="outline" size="icon" aria-label="Print" onClick={() => window.print()} />}
          >
            <PrinterIcon />
          </TooltipTrigger>
          <TooltipContent>Print</TooltipContent>
        </Tooltip>
        {member && status !== "draft" && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}>
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" style={{ width: "auto" }}>
              {status === "sent" && (
                <DropdownMenuItem disabled={busy} onClick={() => void moveTo("overdue", `${number} marked as overdue`)}>
                  Mark as overdue
                </DropdownMenuItem>
              )}
              {status === "paid" && (
                <DropdownMenuItem disabled={busy} onClick={() => void moveTo("sent", `Payment for ${number} removed`)}>
                  Undo payment
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled={busy} onClick={() => void moveTo("draft", `${number} moved back to drafts`)}>
                Move back to drafts
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  )
}

interface RecordPaymentProps {
  invoice: SummarizedInvoice
  busy: boolean
  moveTo: MoveTo
}

/** A way for the team to say it's been paid. */
function RecordPayment({ invoice, busy, moveTo }: RecordPaymentProps) {
  async function recordPayment() {
    const confirmed = await modals.confirm({
      title: `Record payment for ${invoice.number}?`,
      description: `${invoice.customer} paid ${formatMoney(invoice.amount, invoice.currency)} in full today.`,
      confirmLabel: "Record payment"
    })
    if (confirmed) {
      await moveTo("paid", `${invoice.number} marked as ${statusLabels.paid.toLowerCase()}`)
    }
  }
  return (
    <div className="next-actions">
      <Button className="next-main" disabled={busy} focusableWhenDisabled onClick={() => void recordPayment()}>
        Record payment
      </Button>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

const Day = ({ on }: { on: string }) => <time dateTime={on}>{formatDate(on)}</time>

/** What's worth knowing about it at a glance: its dates, and who has approved it or will. */
function Facts({ invoice }: { invoice: SummarizedInvoice }) {
  const { status, dueOn, paidOn } = invoice
  const activity = useActivity(invoice.id, invoice.activity)
  const isAsked = useInvoiceApproval(approvalOf(invoice.id)).run?.state === "running"
  const approvers = useApprovers(invoice, invoice.plan).filter(({ people, isNow }) => !isNow && people.length > 0)
  const sent = status === "draft" ? undefined : activity.findLast(({ type }) => type === "sent")
  // What was approved before a change doesn't count.
  const approvals = activity
    .slice(activity.findLastIndex(({ type }) => type === "asked") + 1)
    .filter(({ type }) => type === "approved")
  return (
    <dl className="facts">
      {approvals.length > 0 && <Fact label="Approved by">{allOf(approvals.map(({ person }) => person))}</Fact>}
      {approvers.length > 0 && (
        <Fact label={isAsked ? "Next" : "Approvers"}>
          {approvers.map(({ people }) => anyOf(people)).join(", then ")}
        </Fact>
      )}
      {sent && (
        <Fact label="Sent">
          <Day on={dayOf(sent.at)} />
        </Fact>
      )}
      {status === "paid" && paidOn ? (
        <Fact label="Paid">
          <Day on={paidOn} />
        </Fact>
      ) : (
        <Fact label="Due">
          <Day on={dueOn} />
        </Fact>
      )}
    </dl>
  )
}
