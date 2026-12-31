import type { RunInfo } from "@better-apps/approval-workflows"
import { eq } from "drizzle-orm"
import { ownerLimit } from "./approval"
import { db } from "./db/database.server"
import { invoice } from "./db/schema"
import { membersWith } from "./organizations.server"
import { accountantRole, ownerRole } from "./roles"

/** Who approves a request. At least one of these always holds, so no request goes through without an answer. */
interface Approval {
  /** Whether an accountant checks it: anyone but whoever asked. */
  hasChecker: boolean
  /** Whether an owner approves it, after its check if it has one. */
  needsOwner: boolean
  /** Whether whoever asked approves it, since nobody else in the organization can. */
  approvesAlone: boolean
}

/**
 * Works out who approves a request from who's in the organization now, and from the invoice itself, so nothing a browser
 * sends can get it past them. Someone always does, whoever is or isn't there.
 */
export async function whoApproves({ orgId, subjectId, starter }: RunInfo): Promise<Approval> {
  const [found] = await db.select({ amount: invoice.amount }).from(invoice).where(eq(invoice.id, subjectId))
  if (!found || orgId === null) {
    throw new Error(`There's no invoice ${subjectId}.`)
  }
  const starterId = starter && "userId" in starter ? starter.userId : null
  const [accountants, owners] = await Promise.all([membersWith(orgId, accountantRole), membersWith(orgId, ownerRole)])
  const isOwners = starterId !== null && owners.includes(starterId)
  const hasChecker = accountants.some((userId) => userId !== starterId)
  if (hasChecker) {
    // An owner who asked for it has approved it already.
    return { hasChecker, needsOwner: found.amount >= ownerLimit && !isOwners, approvesAlone: false }
  }
  const approvesAlone = isOwners && owners.length === 1
  return { hasChecker, needsOwner: !approvesAlone, approvesAlone }
}

/** Whether an invoice is still a draft, which is when it can be put up for approval. */
export async function isDraft(id: string): Promise<boolean> {
  const [found] = await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, id)).limit(1)
  return found?.status === "draft"
}
