import type { Config } from "./config.js"
import { findWaiting } from "./countStep.js"
import { WorkflowsError } from "./errors.js"
import { inputs } from "./inputs.js"
import { engineOf, type Context } from "./loadRun.js"
import { loadStep, requireOpen } from "./respond.js"
import { requireManager, runHook } from "./rules.js"
import { logModel } from "./schema.js"
import { eventStep, eventWaiting, note, tell, updateRun } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

const restMs = 60 * 60_000

/** Emits an event for whoever an open step is still waiting on, at most once an hour. */
export async function remind(config: Config, context: Context, input: { stepId: string }): Promise<RunAndViewer> {
  const loaded = await loadStep(context, input.stepId)
  const { run, step } = loaded
  await requireManager(config, context, run, "step")
  await runHook(
    config.options.hooks?.before?.remind,
    { input, author: context.author, context, loaded, step },
    inputs.remind
  )
  const { db, identity, now } = context
  await updateRun(engineOf(config, context), run.id, async (draft) => {
    const open = await requireOpen(draft, step.id)
    const recent = await db.count({
      model: logModel,
      where: [
        { field: "runId", value: run.id },
        { field: "stepId", value: open.id },
        { field: "type", value: "assignment.reminded" },
        { field: "createdAt", operator: "gt", value: new Date(now.getTime() - restMs) }
      ]
    })
    if (recent > 0) {
      throw new WorkflowsError("CONFLICT", "They were reminded less than an hour ago.")
    }
    const waiting = await findWaiting(identity, { ...draft, step: open })
    if (waiting.length === 0) {
      throw new WorkflowsError("CONFLICT", "This step has nobody to remind.")
    }
    note(draft, "assignment.reminded", { step: open })
    tell(draft, "assignment.reminded", { step: { ...eventStep(draft, open), ...eventWaiting(waiting) } })
  })
  return viewRun(config, context, run.id)
}
