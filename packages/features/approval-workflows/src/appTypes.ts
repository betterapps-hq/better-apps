import type { BetterApp, InferSchemaOutput, StandardSchemaV1 } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { Flow } from "./flow.js"
import type { FlowKeyOf, StepKeyOf, SubjectTypeOf, WorkflowsOptions } from "./options.js"
import type { RunAndViewer, RunStep, WorkflowRun } from "./viewRuns.js"

type WorkflowsOf<App> = App extends BetterApp<infer Features> ? Extract<Features[number], { id: "workflows" }> : never

/** The options an app gave `workflows`, from `typeof app`. */
export type AppWorkflowsOptions<App> =
  WorkflowsOf<App> extends { options: infer Options extends WorkflowsOptions } ? Options : WorkflowsOptions

// A flow typed only as `Flow` could have a schema or not.
type DataOf<F extends Flow> = F extends { data: infer Schema extends StandardSchemaV1 }
  ? Serialized<InferSchemaOutput<Schema>> | null
  : "data" extends keyof F
    ? WorkflowRun["data"]
    : null

/** A step of an app's own flow. */
export type FlowStep<F extends Flow> = Omit<RunStep, "key"> & { key: StepKeyOf<F> }

/** A run of an app's own flows, with its record, `data` and steps typed from them. */
export type FlowRun<Options extends WorkflowsOptions, Key extends FlowKeyOf<Options> = FlowKeyOf<Options>> = {
  [Each in Key]: Omit<WorkflowRun, "subjectType" | "flow" | "data" | "step" | "steps"> & {
    subjectType: SubjectTypeOf<Options>
    flow: Each
    data: DataOf<Options["flows"][Each]>
    step: FlowStep<Options["flows"][Each]> | null
    steps: FlowStep<Options["flows"][Each]>[]
  }
}[Key]

/** A run of an app's own flows, with what the caller can do. */
export type FlowRunAndViewer<Options extends WorkflowsOptions> = Omit<RunAndViewer, "run"> & { run: FlowRun<Options> }
