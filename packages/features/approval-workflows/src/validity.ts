import type { Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import type { WorkflowsEventData } from "./events.js"
import { inputs } from "./inputs.js"
import { engineOf, findRun, isDecided, loadAround, type Context, type Engine } from "./loadRun.js"
import type { ExtendInput } from "./options.js"
import { requireManager, runHook } from "./rules.js"
import { changeOnce, lapseEvents, schedule } from "./schedule.js"
import { logModel, runModel, type LogRow, type RunRow } from "./schema.js"
import { note, notFound, tell, updateRun } from "./updateRun.js"
import { stateNow, viewRun, type RunAndViewer } from "./viewRuns.js"

/** Whether an approval says nothing about its record any more, since a newer run was decided for the same version. */
async function isReplaced({ db }: Engine, run: RunRow): Promise<boolean> {
  const { orgId, subjectType, subjectId, spot, flow, number, version } = run
  const newer = await db.findMany<RunRow>({
    select: ["id"],
    limit: 1,
    model: runModel,
    where: [
      { field: "subjectType", value: subjectType },
      { field: "subjectId", value: subjectId },
      { field: "flow", value: flow },
      { field: "number", operator: "gt", value: number },
      { field: "spot", value: spot },
      { field: "orgId", value: orgId },
      { field: "version", value: version },
      isDecided
    ]
  })
  return newer.length > 0
}

/**
 * Handles `run.lapse`: a reminder that an approval is running out, or its end. It does nothing once the end date has
 * changed, and tells nobody about an approval that a newer run has replaced.
 */
export async function lapse(
  engine: Engine,
  { runId, validUntil, isReminder }: WorkflowsEventData["run.lapse"]
): Promise<void> {
  await changeOnce(engine, runId, async (draft) => {
    const { run } = draft
    if (run.state !== "approved" || run.validUntil?.toISOString() !== validUntil) {
      return
    }
    const isTold = !(await isReplaced(engine, run))
    if (!isReminder) {
      run.state = "lapsed"
      note(draft, "run.lapsed", { details: { validUntil } })
      if (isTold) {
        tell(draft, "run.lapsed", { validUntil })
      }
      return
    }
    const reminders = await engine.db.findMany<LogRow>({
      model: logModel,
      where: [
        { field: "runId", value: runId },
        { field: "type", value: "run.lapsing" }
      ]
    })
    const wasSent = reminders.some(({ details }) => details.validUntil === validUntil)
    if (isTold && !wasSent && stateNow(run, engine.now) === "approved") {
      note(draft, "run.lapsing", { details: { validUntil } })
      tell(draft, "run.lapsing", { validUntil })
    }
  })
}

/** Moves the end of an approval that hasn't run out, with nobody asked. */
export async function extend(config: Config, context: Context, input: ExtendInput<Date>): Promise<RunAndViewer> {
  const run = (await findRun(context.db, input.runId)) ?? notFound("run")
  await requireManager(config, context, run)
  const loaded = await loadAround(context.db, run)
  const { validUntil } = await runHook(
    config.options.hooks?.before?.extend,
    { input, author: context.author, context, loaded },
    inputs.extend
  )
  const { now } = context
  if (validUntil.getTime() <= now.getTime()) {
    refuseInput("The new end date must be in the future.")
  }
  await updateRun(engineOf(config, context), run.id, async (draft) => {
    const state = stateNow(draft.run, now)
    if (state === "running") {
      throw new WorkflowsError("CONFLICT", "This hasn't been approved yet.")
    }
    if (state !== "approved") {
      throw new WorkflowsError("CLOSED", "Only an approval that hasn't run out can be extended.")
    }
    if (draft.run.validUntil?.getTime() === validUntil.getTime()) {
      return
    }
    draft.run.validUntil = validUntil
    const until = { validUntil: validUntil.toISOString() }
    note(draft, "run.extended", { details: until })
    tell(draft, "run.extended", until)
    schedule(draft, lapseEvents(draft.run, now))
  })
  return viewRun(config, context, run.id)
}
