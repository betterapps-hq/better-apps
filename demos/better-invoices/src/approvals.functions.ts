import { createWorkflowsClient } from "@better-apps/approval-workflows/client"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import type { App } from "./app-types"
import { approvalOf } from "./approval"
import { app, client } from "./better-apps.server"
import { identity } from "./identity.server"
import { orgOfInvoice } from "./invoices.server"

/** A step of a request, with who it asks: people by name, and everyone with a role. */
interface PlannedStep {
  key: string
  name: string
  people: { userId: string | null; name: string | null }[]
  roles: string[]
}

/** The steps an open request goes through, and who each one asks. */
export interface ApprovalPlan {
  runId: string
  steps: PlannedStep[]
}

/**
 * Every step a request goes through, planned as whoever made it, whoever's reading, since who asked decides who else
 * approves it.
 */
async function planOf(invoiceId: string, runId: string, starterId: string): Promise<ApprovalPlan | null> {
  const [actor] = await identity.getActorsFor([starterId], await orgOfInvoice(invoiceId))
  if (!actor) {
    // They've left the organization since.
    return null
  }
  const { steps } = await app.api.workflows.preview(approvalOf(invoiceId), { actor })
  return {
    runId,
    steps: steps
      .filter((step) => !step.passedOver)
      .map(({ key, name, people, roles }) => ({
        key,
        name,
        roles,
        people: people.map((person) => ({ userId: person.userId, name: person.name }))
      }))
  }
}

/**
 * Loads an invoice's approval as the request's user, with every step of an open request, or who would be asked when
 * they can ask for it.
 */
export const loadInvoiceApproval = createServerFn({ method: "GET" })
  .validator(z.object({ invoiceId: z.string() }))
  .handler(async ({ data }) => {
    const workflows = createWorkflowsClient<App>(client())
    const approval = approvalOf(data.invoiceId)
    await workflows.load("getLatest", approval)
    // Nothing for someone who can't see the approval, such as a visitor with a link.
    const found = workflows.find("getLatest", approval)?.data
    if (found?.viewer.canStart) {
      await workflows.load("preview", approval)
    }
    const run = found?.run
    const starterId = run?.state === "running" ? run.starter?.userId : null
    // Without a plan, the page only shows the steps it knows.
    const plan = run && starterId ? await planOf(data.invoiceId, run.id, starterId).catch(() => null) : null
    return { store: workflows.dehydrate(), plan }
  })

/** Loads what's waiting on the request's user, and how the approval of each draft in a list stands. */
export const loadApprovals = createServerFn({ method: "GET" })
  .validator(z.object({ draftIds: z.array(z.string()).max(200) }))
  .handler(async ({ data }) => {
    const workflows = createWorkflowsClient<App>(client())
    await Promise.all([
      workflows.load("inbox", undefined),
      workflows.load("inboxCount", undefined),
      ...data.draftIds.map(async (id) => workflows.load("getLatest", approvalOf(id)))
    ])
    return workflows.dehydrate()
  })
