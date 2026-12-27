import { count } from "drizzle-orm"
import { approvalOf } from "../approval"
import type { app as App } from "../better-apps.server"
import { isDraft } from "../invoice-approval.server"
import { workflowRun } from "./better-apps-schema"
import { db } from "./database.server"
import { findDemoPeople, type Person } from "./demo-people.server"

interface SeedApproval {
  invoiceId: string
  /** What Grace says once Alan has asked. */
  decision: "approve" | "changes"
  /** Why, which becomes a comment for the team. */
  note?: string
}

const approvals: SeedApproval[] = [
  // Over the owner's limit, so it now waits on Ada.
  { invoiceId: "inv-1014", decision: "approve" },
  // Back with Alan.
  {
    invoiceId: "inv-1005",
    decision: "changes",
    note: "The quote has 10 product photos, and this bills 12. Which is right?"
  }
]

/** What the first start still does once the server is up. */
export const afterStart: Promise<unknown>[] = []

/**
 * Has Alan ask for approval of two of the sample drafts, and Grace answer, when nobody has asked for any yet. So
 * there's an approval waiting on Ada and one back with Alan. The third draft is left for whoever tries the app.
 */
export async function seedApprovals(app: typeof App) {
  const [existing] = await db.select({ runs: count() }).from(workflowRun)
  const people = await findDemoPeople()
  if (existing?.runs || !people) {
    return
  }
  const as = (person: Person) => ({ actor: { userId: people[person], orgId: null, roles: [] } })
  for (const { invoiceId, decision, note } of approvals) {
    // Someone may have sent it already.
    if (!(await isDraft(invoiceId))) {
      continue
    }
    const { run } = await app.api.workflows.start(approvalOf(invoiceId), as("alan"))
    if (run?.step) {
      await app.api.workflows.respond(
        { stepId: run.step.id, decision, note },
        // Her reason is posted by code that waits for the app to start, so starting can't wait for it.
        { ...as("grace"), waitUntil: (work) => void afterStart.push(work) }
      )
    }
  }
}
