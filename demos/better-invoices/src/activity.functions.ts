import type { WorkflowRun } from "@better-apps/approval-workflows"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { asc, eq } from "drizzle-orm"
import { z } from "zod"
import { activityOfRun, type Activity } from "./activity"
import { approvalOf } from "./approval"
import { app } from "./better-apps.server"
import { db } from "./db/database.server"
import { invoice, invoiceEvent } from "./db/schema"
import { identity } from "./identity.server"
import { isInOrganization } from "./invoices.server"

/** Every request to approve an invoice, as whoever's asking sees it. */
async function findRuns(invoiceId: string, request: Request): Promise<WorkflowRun[]> {
  const found: WorkflowRun[] = []
  let cursor: string | null | undefined
  do {
    const page = await app.api.workflows.list(
      { ...approvalOf(invoiceId), limit: 50, cursor: cursor ?? undefined },
      { request }
    )
    found.push(...page.runs.map(({ run }) => run))
    cursor = page.cursor
  } while (cursor)
  return found
}

/** Who withdrew a request, which only its history says. */
async function withdrawalOf(run: WorkflowRun, request: Request): Promise<Activity[]> {
  if (run.state !== "cancelled") {
    return []
  }
  const { entries } = await app.api.workflows.history({ runId: run.id }, { request })
  return entries
    .filter(({ type }) => type === "run.cancelled")
    .map(({ id, person, createdAt }) => ({ id, type: "withdrawn", person, at: createdAt }))
}

/**
 * What has happened to an invoice, from first to last. Someone with a link who isn't in its organization only hears that it
 * was sent and paid, never who did what or how its approval went.
 */
export const loadInvoiceActivity = createServerFn({ method: "GET" })
  .validator(z.object({ invoiceId: z.string() }))
  .handler(async ({ data: { invoiceId } }): Promise<Activity[]> => {
    const request = getRequest()
    const subject = { subjectType: "invoice", subjectId: invoiceId } as const
    const actor = await identity.getActor(request)
    if (!(await app.subjects.canView(actor, subject, { request }))) {
      return []
    }
    const events = await db
      .select()
      .from(invoiceEvent)
      .where(eq(invoiceEvent.invoiceId, invoiceId))
      .orderBy(asc(invoiceEvent.createdAt))
    if (!actor || !(await isInOrganization({ actor, subjectId: invoiceId }))) {
      const [found] = await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, invoiceId))
      const sent = found?.status === "draft" ? undefined : events.findLast(({ type }) => type === "sent")
      const paid = found?.status === "paid" ? events.findLast(({ type }) => type === "paid") : undefined
      return [sent, paid].flatMap((event) =>
        event ? [{ id: event.id, type: event.type, person: null, at: event.createdAt }] : []
      )
    }
    const runs = await findRuns(invoiceId, request)
    const withdrawals = await Promise.all(runs.map(async (run) => withdrawalOf(run, request)))
    const userIds = [...new Set(events.flatMap(({ userId }) => userId ?? []))]
    const users = new Map((await identity.getUsers?.(userIds))?.map((user) => [user.id, user.name]))
    return [
      ...events.map(({ id, type, userId, createdAt }) => ({
        id,
        type,
        // Nobody did what a connected system says, such as a payment at Stripe.
        person: userId === null ? null : { userId, name: users.get(userId) ?? null },
        at: createdAt
      })),
      ...runs.flatMap(activityOfRun),
      ...withdrawals.flat()
    ].sort((a, b) => a.at.getTime() - b.at.getTime())
  })
