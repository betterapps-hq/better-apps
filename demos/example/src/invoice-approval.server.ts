import type { RunInfo } from "@better-apps/approval-workflows"
import { eq, inArray } from "drizzle-orm"
import { user } from "./db/auth-schema"
import { db } from "./db/database.server"
import { invoice } from "./db/schema"
import { demoUsers } from "./demo-users"

/** The owner approves an invoice for this much or more too: 1,000.00, in cents. */
const ownerLimit = 100_000

type Role = (typeof demoUsers)[number]["role"]

/** The people with a role in the workspace. */
async function peopleWith(role: Role) {
  const emails = demoUsers.filter((person) => person.role === role).map((person) => person.email)
  return db.select({ userId: user.id }).from(user).where(inArray(user.email, emails))
}

/** The role of whoever asked for an approval. */
async function roleOfStarter({ starter }: RunInfo): Promise<Role | null> {
  if (!starter || !("userId" in starter)) {
    return null
  }
  const [found] = await db.select({ email: user.email }).from(user).where(eq(user.id, starter.userId)).limit(1)
  return demoUsers.find((person) => person.email === found?.email)?.role ?? null
}

/** Who checks an invoice: the accountant, or the owner when the accountant asked. */
export async function findCheckers(run: RunInfo) {
  return peopleWith((await roleOfStarter(run)) === "Accountant" ? "Owner" : "Accountant")
}

export const findOwners = async () => peopleWith("Owner")

/** Whether the owner approves an invoice after its check. They don't when they checked it, or asked for it themselves. */
export async function needsOwner(run: RunInfo): Promise<boolean> {
  const [found] = await db.select({ amount: invoice.amount }).from(invoice).where(eq(invoice.id, run.subjectId))
  if (!found) {
    throw new Error(`There's no invoice ${run.subjectId}.`)
  }
  const role = await roleOfStarter(run)
  return found.amount >= ownerLimit && role !== "Owner" && role !== "Accountant"
}

/** Whether an invoice is still a draft, which is when it can be put up for approval. */
export async function isDraft(id: string): Promise<boolean> {
  const [found] = await db.select({ status: invoice.status }).from(invoice).where(eq(invoice.id, id)).limit(1)
  return found?.status === "draft"
}
