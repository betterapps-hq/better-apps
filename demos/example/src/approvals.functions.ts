import { createWorkflowsClient } from "@better-apps/approval-workflows/client"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import type { App } from "./app-types"
import { approvalOf } from "./approval"
import { client } from "./better-apps.server"

/** Loads an invoice's approval as the request's user, with who would be asked when they can ask for it. */
export const loadInvoiceApproval = createServerFn({ method: "GET" })
  .validator(z.object({ invoiceId: z.string() }))
  .handler(async ({ data }) => {
    const workflows = createWorkflowsClient<App>(client())
    const approval = approvalOf(data.invoiceId)
    await workflows.load("get", approval)
    if (workflows.find("get", approval)?.data?.viewer.canStart) {
      await workflows.load("preview", approval)
    }
    return workflows.dehydrate()
  })

/** Loads what's waiting on the request's user, and how the approval of each draft in a list stands. */
export const loadApprovals = createServerFn({ method: "GET" })
  .validator(z.object({ draftIds: z.array(z.string()).max(200) }))
  .handler(async ({ data }) => {
    const workflows = createWorkflowsClient<App>(client())
    await Promise.all([
      workflows.load("inbox", undefined),
      workflows.load("inboxCount", undefined),
      ...data.draftIds.map(async (id) => workflows.load("status", approvalOf(id)))
    ])
    return workflows.dehydrate()
  })
