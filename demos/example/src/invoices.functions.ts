import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { approvalOf } from "./approval"
import { app, identity } from "./better-apps.server"
import { db } from "./db/database.server"
import {
  invoice,
  invoiceEvent,
  invoiceLine,
  invoiceStatuses,
  type Invoice,
  type InvoiceEventType,
  type InvoiceStatus
} from "./db/schema"

/** How many days there are until a `YYYY-MM-DD` date, or since it when that's negative. */
function daysUntil(date: string) {
  const today = new Date().toISOString().slice(0, 10)
  return (Date.parse(date) - Date.parse(today)) / 86_400_000
}

/** An invoice as the list shows it. */
export interface ListedInvoice extends Invoice {
  /** How many days are left to pay it, or how many it's late when that's negative. */
  daysToDue: number
}

/** Every invoice, for someone signed in, or `null` for a signed-out visitor. */
export const listInvoices = createServerFn({ method: "GET" }).handler(async (): Promise<ListedInvoice[] | null> => {
  if (!(await identity.getActor(getRequest()))) {
    return null
  }
  const invoices = await db.select().from(invoice).orderBy(desc(invoice.issuedOn), desc(invoice.number))
  return invoices.map((found) => ({ ...found, daysToDue: daysUntil(found.dueOn) }))
})

/**
 * An invoice with what it bills for, for someone signed in or a visitor who opened a short link that shares it, or
 * `null` for anyone else, who needs to sign in.
 */
export const getInvoice = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const request = getRequest()
    const actor = await identity.getActor(request)
    // The request carries the short links its visitor opened, so a link that shares the invoice counts.
    if (!actor && !(await app.subjects.canView(null, { subjectType: "invoice", subjectId: data.id }, { request }))) {
      return null
    }
    const [found] = await db.select().from(invoice).where(eq(invoice.id, data.id))
    if (!found) {
      throw notFound()
    }
    const lines = await db
      .select()
      .from(invoiceLine)
      .where(eq(invoiceLine.invoiceId, data.id))
      .orderBy(asc(invoiceLine.position))
    return { ...found, lines, daysLate: Math.max(0, -daysUntil(found.dueOn)) }
  })

/** What moving an invoice from one status to another means, for its timeline. */
function eventTypeOf(from: InvoiceStatus, to: InvoiceStatus): InvoiceEventType {
  switch (to) {
    case "draft":
      return "movedToDrafts"
    case "sent":
      return from === "paid" ? "paymentRemoved" : "sent"
    case "overdue":
      return "markedOverdue"
    case "paid":
      return "paid"
  }
}

/**
 * Moves an invoice to another status for a signed-in person, and adds it to the invoice's timeline. A draft only leaves
 * drafts once it's approved. Paying records today's date, and anything else clears it. A real app would check who may
 * change the invoice.
 */
export const setInvoiceStatus = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string(), status: z.enum(invoiceStatuses) }))
  .handler(async ({ data }) => {
    const actor = await identity.getActor(getRequest())
    if (!actor) {
      throw new Error("Sign in to change invoices.")
    }
    const [current] = await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, data.id))
    if (!current) {
      throw notFound()
    }
    if (current.status === data.status) {
      return
    }
    if (current.status === "draft") {
      await app.api.workflows.requireApproval(approvalOf(data.id))
    }
    const now = new Date()
    const paidOn = data.status === "paid" ? now.toISOString().slice(0, 10) : null
    // Only from the status just checked, so one that went back to drafts meanwhile still needs its approval.
    const unchanged = and(eq(invoice.id, data.id), eq(invoice.status, current.status))
    // Both or neither, and the event goes first, while the status it depends on is still there.
    const [, updated] = await db.batch([
      db.insert(invoiceEvent).select(
        db
          .select({
            id: sql<string>`${crypto.randomUUID()}`.as("id"),
            invoiceId: invoice.id,
            type: sql<InvoiceEventType>`${eventTypeOf(current.status, data.status)}`.as("type"),
            userId: sql<string>`${actor.userId}`.as("user_id"),
            createdAt: sql<Date>`${now.getTime()}`.as("created_at")
          })
          .from(invoice)
          .where(unchanged)
      ),
      db.update(invoice).set({ status: data.status, paidOn }).where(unchanged).returning({ id: invoice.id })
    ])
    if (updated.length === 0) {
      throw new Error("Someone else just changed this invoice. Reload the page and try again.")
    }
  })
