import { createRepository, actions } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { WorkflowsFeature } from "./feature"
import { workflowReads } from "./workflowReads"

/** Shared by headless callers and the React repository. */
export function createWorkflowsRepository<App = BetterApp>() {
  const { read, list } = workflowReads<App>()
  const { read: raw, write, remove, preview } = actions<WorkflowsFeature, App>("workflows")
  const changed = () => [["workflows"]]
  return createRepository({
    feature: "workflows",
    endpoints: {
      listRuns: list("list"),
      listCheckRuns: list("listCheckRuns"),
      run: read("get"),
      latestRun: read("getLatest"),
      runStatus: read("status"),
      runStatuses: raw("statusMany"),
      previewRun: preview("preview"),
      runHistory: list("history"),
      startRun: write("start", changed),
      startManyRuns: write("startMany", changed),
      renewRun: write("renew", changed),
      cancelRun: write("cancel", changed),
      extendRun: write("extend", changed),
      inbox: list("inbox"),
      inboxCount: read("inboxCount"),
      organizationHistory: list("organizationHistory"),
      respond: write("respond", changed),
      retract: write("retract", changed),
      approveMany: write("approveMany", changed),
      reassign: write("reassign", changed),
      override: write("override", changed),
      remind: write("remind", changed),
      listFlows: read("listFlows"),
      flow: read("getFlow"),
      createFlow: write("createFlow", changed),
      updateFlow: write("updateFlow", changed),
      removeFlow: remove("removeFlow", changed)
    }
  })
}
