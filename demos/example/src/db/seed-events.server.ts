import { count } from "drizzle-orm"
import { db } from "./database.server"
import { findDemoPeople } from "./demo-people.server"
import { invoice, invoiceEvent } from "./schema"
import { sampleOrgIds } from "./seed-organizations"

const hour = 60 * 60 * 1000

/**
 * Gives the invoices a history on the first start: whoever makes an organization's invoices made each one and sent it on
 * the day it was issued, and Grace recorded the payments.
 */
export async function seedEvents() {
  const [existing] = await db.select({ events: count() }).from(invoiceEvent)
  const people = await findDemoPeople()
  if (existing?.events || !people) {
    return
  }
  const at = (day: string, hours: number) =>
    // Nothing happened later than now, on an invoice that's from today.
    new Date(Math.min(Date.parse(`${day}T00:00:00Z`) + hours * hour, Date.now() - hour))
  const invoices = await db.select().from(invoice)
  await db.insert(invoiceEvent).values(
    invoices.flatMap(({ id, orgId, status, issuedOn, paidOn }) => {
      const maker = orgId === sampleOrgIds.studio ? people.alan : people.grace
      return [
        {
          id: `${id}-created`,
          invoiceId: id,
          type: "created" as const,
          userId: maker,
          createdAt: at(issuedOn, 9)
        },
        ...(status === "draft"
          ? []
          : [
              {
                id: `${id}-sent`,
                invoiceId: id,
                type: "sent" as const,
                userId: maker,
                createdAt: at(issuedOn, 10)
              }
            ]),
        ...(paidOn
          ? [
              {
                id: `${id}-paid`,
                invoiceId: id,
                type: "paid" as const,
                userId: people.grace,
                createdAt: at(paidOn, 14)
              }
            ]
          : [])
      ]
    })
  )
}
