import { closeStep } from "./advanceRun.js"
import { identifyCaller } from "./caller.js"
import type { Config } from "./config.js"
import { WorkflowsError } from "./errors.js"
import { inputs } from "./inputs.js"
import { engineOf, findRun, loadAround, type Context } from "./loadRun.js"
import type { CancelInput } from "./options.js"
import { isSamePerson, starterOf } from "./people.js"
import { canManage, runHook } from "./rules.js"
import type { RunRow } from "./schema.js"
import { updateRun, eventStep, note, notFound, tell, type Draft } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

/** Ends a run with nothing decided. An approval the record already has still stands. */
export function cancelDraft(draft: Draft, why: string | null = null): void {
  const { run, step } = draft
  if (step?.state === "open") {
    closeStep(draft, step, { state: "cancelled", to: null })
  }
  run.state = "cancelled"
  run.stepId = null
  run.activeKey = null
  run.blocked = false
  run.blockedBy = null
  note(draft, "run.cancelled", { step, details: why ? { note: why } : {} })
  tell(draft, "run.cancelled", { step: step && eventStep(draft, step), response: null, votes: [], note: why || null })
}

/** Refuses anyone but the signed-in person who started a run, its admins and the app's server. */
async function requireCanceller(config: Config, context: Context, run: RunRow): Promise<void> {
  const { actor, trusted, subjects, request } = context
  if (trusted || (await canManage(config, actor, run.orgId))) {
    return
  }
  if (!actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to cancel this.")
  }
  const { party } = await identifyCaller(context, run)
  if (isSamePerson(starterOf(run), party, new Map())) {
    return
  }
  const { subjectType, subjectId } = run
  throw (await subjects.canView(actor, { subjectType, subjectId }, { request }))
    ? new WorkflowsError("FORBIDDEN", "Only whoever started this can cancel it.")
    : notFound("run")
}

/** Ends a run before it's decided. The first cancellation counts, so another one changes nothing. */
export async function cancel(config: Config, context: Context, input: CancelInput): Promise<RunAndViewer> {
  const run = (await findRun(context.db, input.runId)) ?? notFound("run")
  await requireCanceller(config, context, run)
  if (run.state === "cancelled") {
    return viewRun(config, context, run.id)
  }
  const loaded = await loadAround(context.db, run)
  const changed = await runHook(
    config.options.hooks?.before?.cancel,
    { input, author: context.author, context, loaded },
    inputs.cancel
  )
  await updateRun(engineOf(config, context), run.id, async (draft) => {
    if (draft.run.state === "cancelled") {
      return
    }
    if (draft.run.state !== "running") {
      throw new WorkflowsError("CLOSED", "This has already been decided.")
    }
    cancelDraft(draft, changed.note)
  })
  return viewRun(config, context, run.id)
}
