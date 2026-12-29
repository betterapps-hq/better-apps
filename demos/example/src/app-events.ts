import { defineEvent } from "better-apps"
import type { Invoice, InvoiceEventType } from "./db/schema"

/** An invoice as other systems hear about it. */
export type EventInvoice = Pick<
  Invoice,
  | "id"
  | "orgId"
  | "number"
  | "customer"
  | "customerEmail"
  | "amount"
  | "currency"
  | "status"
  | "issuedOn"
  | "dueOn"
  | "paidOn"
>

/** What an event says about an invoice. The address, notes and line items stay in the app. */
export const toEventInvoice = (invoice: Invoice): EventInvoice => ({
  id: invoice.id,
  orgId: invoice.orgId,
  number: invoice.number,
  customer: invoice.customer,
  customerEmail: invoice.customerEmail,
  amount: invoice.amount,
  currency: invoice.currency,
  status: invoice.status,
  issuedOn: invoice.issuedOn,
  dueOn: invoice.dueOn,
  paidOn: invoice.paidOn
})

/** An event about an invoice, with what a test of it sends. */
const invoiceEvent = (example: Pick<EventInvoice, "status" | "paidOn">) =>
  defineEvent<{ invoice: EventInvoice }>({
    getOrgId: ({ invoice }) => invoice.orgId,
    getSubjects: ({ invoice }) => [{ subjectType: "invoice", subjectId: invoice.id }],
    example: {
      invoice: {
        id: "inv_example",
        orgId: "org_example",
        number: "INV-1001",
        customer: "Northwind Traders",
        customerEmail: "billing@northwind.example",
        amount: 125_000,
        currency: "USD",
        issuedOn: "2027-01-04",
        dueOn: "2027-02-03",
        ...example
      }
    }
  })

/** What the app itself tells about its invoices, next to what its features tell. */
export const appEvents = {
  "invoice.sent": invoiceEvent({ status: "sent", paidOn: null }),
  "invoice.overdue": invoiceEvent({ status: "overdue", paidOn: null }),
  "invoice.paid": invoiceEvent({ status: "paid", paidOn: "2027-01-20" }),
  "invoice.unpaid": invoiceEvent({ status: "sent", paidOn: null }),
  "invoice.reopened": invoiceEvent({ status: "draft", paidOn: null })
}

/** The event for what the timeline says about a change. */
export const appEventOf = {
  sent: "invoice.sent",
  markedOverdue: "invoice.overdue",
  paid: "invoice.paid",
  paymentRemoved: "invoice.unpaid",
  movedToDrafts: "invoice.reopened"
} as const satisfies Record<Exclude<InvoiceEventType, "created">, keyof typeof appEvents>
