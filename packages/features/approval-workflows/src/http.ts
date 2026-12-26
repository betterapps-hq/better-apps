// The addresses of workflows' calls. The server and the browser share this list, so nothing from the server is in it.
import type { FeatureHttp } from "better-apps"

/** Who a page showed someone they'd respond as, which can hold an address, so it travels in a header. */
const author = { name: "shown-author", kind: "json" } as const

/** Where each call is, such as `PUT /steps/:stepId/responses/me`. An app passes it to its client. */
export const workflowsHttp = {
  list: {
    method: "GET",
    path: "/runs",
    query: { latest: "boolean", open: "boolean", blocked: "boolean", limit: "number" }
  },
  listCheckRuns: { method: "GET", path: "/checks/:check/runs", query: { limit: "number" } },
  start: { method: "POST", path: "/runs", created: "/runs/:run.id" },
  startMany: { method: "POST", path: "/run-batches" },
  get: { method: "GET", path: "/runs/:runId" },
  getLatest: { method: "GET", path: "/subjects/:subjectType/:subjectId/flows/:flow/runs/latest" },
  status: { method: "GET", path: "/subjects/:subjectType/:subjectId/flows/:flow/status" },
  statusMany: { method: "POST", path: "/status-queries" },
  preview: { method: "POST", path: "/previews" },
  history: { method: "GET", path: "/runs/:runId/history", query: { limit: "number" } },
  renew: { method: "POST", path: "/runs/:runId/renewals", created: "/runs/:run.id" },
  cancel: { method: "PUT", path: "/runs/:runId/cancellation" },
  extend: { method: "PATCH", path: "/runs/:runId" },
  respond: { method: "PUT", path: "/steps/:stepId/responses/me", headers: { author } },
  retract: { method: "DELETE", path: "/steps/:stepId/responses/me", headers: { author } },
  approveMany: { method: "POST", path: "/approval-batches", headers: { author } },
  reassign: { method: "POST", path: "/steps/:stepId/reassignments" },
  override: { method: "POST", path: "/steps/:stepId/overrides" },
  remind: { method: "POST", path: "/steps/:stepId/reminders" },
  inbox: { method: "GET", path: "/inbox", query: { limit: "number" } },
  inboxCount: { method: "GET", path: "/inbox-count" },
  organizationHistory: { method: "GET", path: "/history", query: { limit: "number" } },
  listFlows: { method: "GET", path: "/flows" },
  createFlow: { method: "POST", path: "/flows", created: "/flows/:flow.key" },
  getFlow: { method: "GET", path: "/flows/:flow" },
  updateFlow: { method: "PATCH", path: "/flows/:flow" },
  removeFlow: { method: "DELETE", path: "/flows/:flow", query: { ifVersion: "number" } }
} as const satisfies FeatureHttp
