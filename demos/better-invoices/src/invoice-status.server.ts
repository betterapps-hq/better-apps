import type { Actor } from "better-apps"
import { and, eq, sql } from "drizzle-orm"
import { CompiledQuery } from "kysely"
import { appEventOf, toEventInvoice } from "./app-events"
import { hosted } from "./app-url"
import { app } from "./better-apps.server"
import { db } from "./db/database.server"
import { invoice, invoiceEvent, type Invoice, type InvoiceEventType, type InvoiceStatus } from "./db/schema"
import { keepWorking } from "./event-delivery.server"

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

interface StatusChange {
  /** The invoice as it was just read. */
  invoice: Invoice
  status: InvoiceStatus
  /** Who changes it, or `null` when that's a system, such as the one that takes the payments. */
  actor: Actor | null
}

/**
 * Moves an invoice to another status, adds it to the invoice's timeline, and tells the organization's webhooks. Paying
 * records today's date, and anything else clears it. Returns `false` when someone else changed the status first.
 */
export async function changeStatus({ invoice: current, status, actor }: StatusChange): Promise<boolean> {
  const now = new Date()
  const paidOn = status === "paid" ? now.toISOString().slice(0, 10) : null
  // Only from the status it had, so one that went back to drafts meanwhile still needs its approval.
  const unchanged = and(eq(invoice.id, current.id), eq(invoice.status, current.status))
  const eventType = eventTypeOf(current.status, status)
  // All of it or nothing, and the timeline goes first, while the status it depends on is still there.
  const writes = [
    db.insert(invoiceEvent).select(
      db
        .select({
          id: sql<string>`${crypto.randomUUID()}`.as("id"),
          invoiceId: invoice.id,
          type: sql<InvoiceEventType>`${eventType}`.as("type"),
          userId: sql<string | null>`${actor?.userId ?? null}`.as("user_id"),
          createdAt: sql<Date>`${hosted ? now.toISOString() : now.getTime()}`.as("created_at")
        })
        .from(invoice)
        .where(unchanged)
    ),
    db.update(invoice).set({ status, paidOn }).where(unchanged)
  ] as const
  const payload = { invoice: toEventInvoice({ ...current, status, paidOn }) }
  if (hosted) {
    // Lock the invoice before copying its current status into the timeline. A competing change must recheck the status.
    const { transactions } = await import("./db/postgres.server")
    return transactions.transaction().execute(async (tx) => {
      const [timeline, update] = writes
      const lock = await tx.executeQuery(
        CompiledQuery.raw("SELECT id FROM invoice WHERE id = $1 AND status = $2 FOR UPDATE", [
          current.id,
          current.status
        ])
      )
      if (!lock.rows.length) {
        return false
      }
      for (const write of [timeline, update]) {
        const { sql: query, params } = write.toSQL()
        await tx.executeQuery(CompiledQuery.raw(query, params))
      }
      return app.emit(appEventOf[eventType], payload, { actor, tx })
    })
  }
  return app.emit(appEventOf[eventType], payload, {
    batch: writes,
    actor,
    waitUntil: keepWorking
  })
}
