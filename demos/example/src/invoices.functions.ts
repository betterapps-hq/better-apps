import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { appEventOf, toEventInvoice } from "./app-events"
import { approvalOf, type Approvers } from "./approval"
import { app } from "./better-apps.server"
import { organization } from "./db/auth-schema"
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
import { keepWorking } from "./event-delivery.server"
import { identity } from "./identity.server"
import { isInOrganization } from "./invoices.server"
import { findApprovers } from "./organizations.server"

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

/** Every invoice of the organization that someone's in, or `null` for a signed-out visitor. */
export const listInvoices = createServerFn({ method: "GET" }).handler(async (): Promise<ListedInvoice[] | null> => {
  const actor = await identity.getActor(getRequest())
  if (!actor) {
    return null
  }
  if (actor.orgId === null) {
    return []
  }
  const invoices = await db
    .select()
    .from(invoice)
    .where(eq(invoice.orgId, actor.orgId))
    .orderBy(desc(invoice.issuedOn), desc(invoice.number))
  return invoices.map((found) => ({ ...found, daysToDue: daysUntil(found.dueOn) }))
})

const nobody: Approvers = { accountant: [], owner: [] }

/**
 * An invoice with what it bills for and who it's from, for someone in its organization or whoever opened a short link
 * that shares it. Or `null` for anyone else who's signed out, who needs to sign in.
 */
export const getInvoice = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const request = getRequest()
    const actor = await identity.getActor(request)
    // The request carries the short links its visitor opened, so a link that shares the invoice counts.
    if (!(await app.subjects.canView(actor, { subjectType: "invoice", subjectId: data.id }, { request }))) {
      if (!actor) {
        return null
      }
      throw notFound()
    }
    const [found] = await db
      .select({ invoice, organization: { name: organization.name, address: organization.address } })
      .from(invoice)
      .innerJoin(organization, eq(organization.id, invoice.orgId))
      .where(eq(invoice.id, data.id))
    if (!found) {
      throw notFound()
    }
    const isTeam = actor !== null && actor.orgId === found.invoice.orgId
    const lines = await db
      .select()
      .from(invoiceLine)
      .where(eq(invoiceLine.invoiceId, data.id))
      .orderBy(asc(invoiceLine.position))
    return {
      ...found.invoice,
      lines,
      organization: found.organization,
      daysLate: Math.max(0, -daysUntil(found.invoice.dueOn)),
      /** Whether they're in its organization, rather than someone with a link to it. */
      isTeam,
      /** Who its approval can ask, for the people who can see that. */
      approvers: isTeam ? await findApprovers(found.invoice.orgId) : nobody
    }
  })

/** What moving an invoice from one status to another means, for its timeline. */
function eventTypeOf(from: InvoiceStatus, to: InvoiceStatus) {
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
 * Moves an invoice to another status for someone in its organization, adds it to the invoice's timeline, and tells the
 * organization's webhooks. A draft only leaves drafts once it's approved. Paying records today's date, and anything else
 * clears it.
 */
export const setInvoiceStatus = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string(), status: z.enum(invoiceStatuses) }))
  .handler(async ({ data }) => {
    const actor = await identity.getActor(getRequest())
    if (!actor) {
      throw new Error("Sign in to change invoices.")
    }
    // A link lets people see an invoice and maybe comment on it, never change it.
    if (!(await isInOrganization({ actor, subjectId: data.id }))) {
      throw notFound()
    }
    const [current] = await db.select().from(invoice).where(eq(invoice.id, data.id))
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
    const eventType = eventTypeOf(current.status, data.status)
    const changed = toEventInvoice({ ...current, status: data.status, paidOn })
    // All of it or nothing, and the timeline goes first, while the status it depends on is still there.
    const isUpdated = await app.emit(
      appEventOf[eventType],
      { invoice: changed },
      {
        batch: [
          db.insert(invoiceEvent).select(
            db
              .select({
                id: sql<string>`${crypto.randomUUID()}`.as("id"),
                invoiceId: invoice.id,
                type: sql<InvoiceEventType>`${eventType}`.as("type"),
                userId: sql<string>`${actor.userId}`.as("user_id"),
                createdAt: sql<Date>`${now.getTime()}`.as("created_at")
              })
              .from(invoice)
              .where(unchanged)
          ),
          db.update(invoice).set({ status: data.status, paidOn }).where(unchanged)
        ],
        actor,
        waitUntil: keepWorking
      }
    )
    if (!isUpdated) {
      throw new Error("Someone else just changed this invoice. Reload the page and try again.")
    }
  })
