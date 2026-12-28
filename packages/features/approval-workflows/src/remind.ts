import type { Config } from "./config.js"
import { findWaiting } from "./countStep.js"
import { WorkflowsError } from "./errors.js"
import { inputs } from "./inputs.js"
import { engineOf, hasClosedVote, type Context } from "./loadRun.js"
import { loadStep, requireOpen } from "./respond.js"
import { requireManager, runHook } from "./rules.js"
import { logModel, type LogRow } from "./schema.js"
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
    inputs.step
  )
  const { db, identity, now } = context
  await updateRun(engineOf(config, context), run.id, async (draft) => {
    const open = await requireOpen(draft, step.id)
    const [last] = await db.findMany<LogRow>({
      model: logModel,
      where: [
        { field: "runId", value: run.id },
        { field: "stepId", value: open.id },
        { field: "type", value: "assignment.reminded" },
        { field: "createdAt", operator: "gt", value: new Date(now.getTime() - restMs) }
      ],
      sortBy: { field: "createdAt", direction: "desc" },
      limit: 1
    })
    if (last) {
      const retryAfter = Math.ceil((last.createdAt.getTime() + restMs - now.getTime()) / 1000)
      throw new WorkflowsError("RATE_LIMITED", "They were reminded less than an hour ago.", { retryAfter })
    }
    const waiting = await findWaiting(identity, { ...draft, step: open })
    if (waiting.length === 0) {
      throw new WorkflowsError("CONFLICT", "This step has nobody to remind.")
    }
    note(draft, "assignment.reminded", { step: open })
    tell(draft, "assignment.reminded", {
      step: { ...eventStep(draft, open), ...eventWaiting(waiting) },
      closed: hasClosedVote(draft.plan, open)
    })
  })
  return viewRun(config, context, run.id)
}
