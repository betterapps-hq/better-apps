import type { WorkflowsEventData } from "@better-apps/approval-workflows"
import { domainModel, type DomainRow, type DomainsEventData } from "@better-apps/domains"
import type { EventHandlers } from "better-apps"
import { publishDemoRecords } from "./features"

/**
 * Posts why someone asked for changes to an invoice, or rejected it, as a comment for the team. It reacts to the
 * answer's own event, so the answer always counts, and a comment that fails is tried again.
 */
const approvalReasons = {
  "response.recorded": async ({ data, createdAt }) => {
    // It posts through the app, which these handlers are part of.
    const { postReason } = await import("./approval-reason.server")
    await postReason(data, createdAt)
  }
} satisfies EventHandlers<WorkflowsEventData>

/**
 * Plays the customer in the demo: a custom domain's records go into the local DNS as soon as it's added, so its next
 * check proves the organization owns it, and the one after finds it ready.
 */
const demoCustomer = {
  "domain.added": async ({ data: { domain } }, { db }) => {
    const row = await db.findOne<DomainRow>({ model: domainModel, where: [{ field: "id", value: domain.id }] })
    publishDemoRecords(row?.records ?? [])
  }
} satisfies EventHandlers<DomainsEventData>

/** What the app does when something happens in its features. */
export const on = { workflows: approvalReasons, domains: demoCustomer }
