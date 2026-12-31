import type { SubjectArgs } from "better-apps"
import { eq } from "drizzle-orm"
import { db } from "./db/database.server"
import { invoice } from "./db/schema"

/** The organization an invoice belongs to, or `null` when there's no such invoice. */
export async function orgOfInvoice(id: string): Promise<string | null> {
  const [found] = await db.select({ orgId: invoice.orgId }).from(invoice).where(eq(invoice.id, id)).limit(1)
  return found?.orgId ?? null
}

/** Whether someone is acting in the organization an invoice belongs to, which lets them see it and work on it. */
export async function isInOrganization({
  actor,
  subjectId
}: Pick<SubjectArgs, "actor" | "subjectId">): Promise<boolean> {
  return actor.orgId !== null && (await orgOfInvoice(subjectId)) === actor.orgId
}
