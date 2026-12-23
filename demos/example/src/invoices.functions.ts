import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { and, asc, desc, eq } from "drizzle-orm"
import { z } from "zod"
import { approvalOf } from "./approval"
import { app, identity } from "./better-apps.server"
import { db } from "./db/database.server"
import { invoice, invoiceLine, invoiceStatuses } from "./db/schema"

/** Every invoice, for someone signed in, or `null` for a signed-out visitor. */
export const listInvoices = createServerFn({ method: "GET" }).handler(async () => {
  if (!(await identity.getActor(getRequest()))) {
    return null
  }
  return db.select().from(invoice).orderBy(desc(invoice.issuedOn), desc(invoice.number))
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
    return { ...found, lines }
  })

/**
 * Moves an invoice to another status for a signed-in person. A draft only leaves drafts once it's approved. Paying
 * records today's date, and anything else clears it. A real app would check who may change the invoice and keep a
 * history.
 */
export const setInvoiceStatus = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string(), status: z.enum(invoiceStatuses) }))
  .handler(async ({ data }) => {
    if (!(await identity.getActor(getRequest()))) {
      throw new Error("Sign in to change invoices.")
    }
    const [current] = await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, data.id))
    if (!current) {
      throw notFound()
    }
    if (current.status === "draft" && data.status !== "draft") {
      await app.api.workflows.requireApproval(approvalOf(data.id))
    }
    const paidOn = data.status === "paid" ? new Date().toISOString().slice(0, 10) : null
    const [updated] = await db
      .update(invoice)
      .set({ status: data.status, paidOn })
      // Only from the status just checked, so one that went back to drafts meanwhile still needs its approval.
      .where(and(eq(invoice.id, data.id), eq(invoice.status, current.status)))
      .returning({ id: invoice.id })
    if (!updated) {
      throw new Error("Someone else just changed this invoice. Reload the page and try again.")
    }
  })
