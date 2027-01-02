import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { asc, desc, eq } from "drizzle-orm"
import { z } from "zod"
import { hosted } from "./app-url"
import { approvalOf, type Approvers } from "./approval"
import { app } from "./better-apps.server"
import { organization } from "./db/auth-schema"
import { db } from "./db/database.server"
import { invoice, invoiceLine, invoiceStatuses, type Invoice } from "./db/schema"
import { identity } from "./identity.server"
import { changeStatus } from "./invoice-status.server"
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

/** What each invoice of the organization that someone's in is called, by its id. */
export const listInvoiceNumbers = createServerFn({ method: "GET" }).handler(
  async (): Promise<Record<string, string>> => {
    const actor = await identity.getActor(getRequest())
    if (!actor?.orgId) {
      return {}
    }
    const invoices = await db
      .select({ id: invoice.id, number: invoice.number })
      .from(invoice)
      .where(eq(invoice.orgId, actor.orgId))
    return Object.fromEntries(invoices.map(({ id, number }) => [id, number]))
  }
)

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
      showViewers: isTeam && (hosted || !!process.env.COLLAB_SECRET),
      /** Who its approval can ask, for the people who can see that. */
      approvers: isTeam ? await findApprovers(found.invoice.orgId) : nobody
    }
  })

/**
 * Moves an invoice to another status for someone in its organization. A draft only leaves drafts once it's approved.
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
    if (!(await changeStatus({ invoice: current, status: data.status, actor }))) {
      throw new Error("Someone else just changed this invoice. Reload the page and try again.")
    }
  })
