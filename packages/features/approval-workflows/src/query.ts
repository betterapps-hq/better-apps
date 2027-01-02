import { createRepository, dispatch } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createWorkflowsClient, type WriteName, type Writes, type WriteInput } from "./client"
import type { WorkflowsFeature } from "./feature"
import { workflowReads } from "./workflowReads"

export type WorkflowWrites<App> = { [K in WriteName]: { input: WriteInput<App, K>; output: Writes[K] } }

export function createWorkflowsRepository<App = BetterApp>() {
  const direct = createRepository<WorkflowsFeature, App>({ feature: "workflows" }).endpoints((build) => ({
    runStatuses: build.query("statusMany"),
    previewRun: build.command("preview")
  }))
  return createRepository({
    reads: workflowReads<App>(),
    workflow: dispatch<WorkflowWrites<App>>(createWorkflowsClient<App>)
  }).endpoints((build) => ({
    ...direct.endpoints,
    startRun: build.mutation("start"),
    startManyRuns: build.mutation("startMany"),
    renewRun: build.mutation("renew"),
    cancelRun: build.mutation("cancel"),
    extendRun: build.mutation("extend"),
    respond: build.mutation("respond"),
    retract: build.mutation("retract"),
    approveMany: build.mutation("approveMany"),
    reassign: build.mutation("reassign"),
    override: build.mutation("override"),
    remind: build.mutation("remind"),
    createFlow: build.mutation("createFlow"),
    updateFlow: build.mutation("updateFlow"),
    removeFlow: build.mutation("removeFlow")
  }))
}
