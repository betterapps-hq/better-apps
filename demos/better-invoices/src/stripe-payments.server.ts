import type { ReceivedEventWithPayload } from "@better-apps/webhooks"
import { NonRetryableError } from "@better-apps/webhooks/sources"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import { db } from "./db/database.server"
import { invoice } from "./db/schema"
import { formatMoney } from "./format"
import { changeStatus } from "./invoice-status.server"

/** What a payment says that matters here. Stripe sends much more. */
const paymentSchema = z.object({
  data: z.object({
    object: z.object({
      /** In the currency's minor unit, as invoices have it too. */
      amount_received: z.number(),
      currency: z.string().length(3).toUpperCase(),
      metadata: z.object({ invoice: z.string() })
    })
  })
})

/**
 * Marks an invoice as paid when its payment comes in at the organization's own Stripe account. The organization reads
 * why one didn't count, so each reason is written for them.
 */
export async function recordPayment({ orgId, payload }: ReceivedEventWithPayload): Promise<void> {
  const { data: payment } = paymentSchema.safeParse(payload)
  if (!payment || orgId === null) {
    throw new NonRetryableError("This payment doesn’t say which invoice it’s for.")
  }
  const { amount_received: amount, currency, metadata } = payment.data.object
  // Only among the organization's own invoices, whatever the payment says.
  const [paid] = await db
    .select()
    .from(invoice)
    .where(and(eq(invoice.orgId, orgId), eq(invoice.number, metadata.invoice)))
  if (!paid) {
    throw new NonRetryableError(`You have no invoice ${metadata.invoice}.`)
  }
  if (paid.status === "paid") {
    return
  }
  if (paid.status === "draft") {
    throw new NonRetryableError(`${paid.number} is still a draft.`)
  }
  if (amount !== paid.amount || currency !== paid.currency) {
    const [due, received] = [formatMoney(paid.amount, paid.currency), formatMoney(amount, currency)]
    throw new NonRetryableError(`${paid.number} is for ${due}, and this payment is ${received}.`)
  }
  if (!(await changeStatus({ invoice: paid, status: "paid", actor: null }))) {
    // Someone changed it at the same moment, so the next try sees how it is now.
    throw new Error(`${paid.number} changed while its payment came in.`)
  }
}
