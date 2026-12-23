import type { Actor } from "better-apps"
import { rulesFor, type Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { inputs } from "./inputs.js"
import { sortedJson } from "./json.js"
import { engineOf, findRun, findStep, loadAround, notRetracted, type Context, type Engine } from "./loadRun.js"
import type { CheckAnswer, RespondInput } from "./options.js"
import { nobody } from "./people.js"
import { addResponse, findOpen, requireOpen, requireSmall, stepEnded, takeBack, withdraw } from "./respond.js"
import { runHook } from "./rules.js"
import {
  assignmentModel,
  logModel,
  responseModel,
  stepModel,
  type AssignmentRow,
  type LogRow,
  type ResponseRow,
  type RunRow,
  type StepRow
} from "./schema.js"
import { findLatest, runKey } from "./startRun.js"
import { notFound, updateRun } from "./updateRun.js"
import { viewForServer, viewRun, type RunAndViewer, type WorkflowRun } from "./viewRuns.js"

/** What responding for a check needs, from the app's server or a program outside it. */
export type CheckCaller = { engine: Engine; actor: Actor | null; request: Request | null }

/** A step that asks a check, with the row that does, or a refusal. */
async function requireCheck({ db }: Pick<Engine, "db">, stepId: string, check: string) {
  const step = (await findStep(db, stepId)) ?? notFound("step")
  const row = await db.findOne<AssignmentRow>({
    model: assignmentModel,
    where: [
      { field: "stepId", value: stepId },
      { field: "check", value: check }
    ]
  })
  return { step, row: row ?? refuseInput(`That step doesn't wait on the "${check}" check.`) }
}

/** What a check says at a step, without what was taken back. */
async function findAnswer({ db }: Pick<Engine, "db">, stepId: string, check: string): Promise<ResponseRow | null> {
  return db.findOne<ResponseRow>({
    model: responseModel,
    where: [{ field: "stepId", value: stepId }, { field: "check", value: check }, notRetracted]
  })
}

/**
 * Responds for a check at an open step, in place of what it said before. Returns `false`, and changes nothing, when the
 * step has ended, as it does when the record changes.
 */
async function answerAt(
  config: Config,
  { engine, actor, request }: CheckCaller,
  { run, step }: { run: RunRow; step: StepRow },
  answer: CheckAnswer
): Promise<boolean> {
  const { check } = answer
  const loaded = await loadAround(engine.db, run)
  const said = await runHook(
    config.options.hooks?.before?.respond,
    {
      input: { stepId: step.id, ...answer },
      author: engine.author,
      context: { actor, request },
      loaded,
      step
    },
    inputs.checkResponse
  )
  requireSmall(said.data)
  return updateRun(engine, run.id, async (draft) => {
    const open = await findOpen(draft, step.id)
    if (!open) {
      return false
    }
    const given = draft.responses.find((response) => response.check === check)
    if (
      given?.decision === said.decision &&
      given.note === (said.note || null) &&
      sortedJson(given.data) === sortedJson(said.data ?? null)
    ) {
      return true
    }
    if (given) {
      withdraw(draft, given)
    }
    const rows = draft.assignments.filter((row) => row.check === check)
    await addResponse(draft, open, { check }, said, rows)
    return true
  })
}

/** Responds at one step. After it ends, only the same decision again is fine, and changes nothing. */
export async function answerStep(
  config: Config,
  caller: CheckCaller,
  stepId: string,
  answer: CheckAnswer
): Promise<string> {
  const { db } = caller.engine
  const { step } = await requireCheck({ db }, stepId, answer.check)
  const run = (await findRun(db, step.runId)) ?? notFound("step")
  if (step.state === "open" && (await answerAt(config, caller, { run, step }, answer))) {
    return run.id
  }
  const given = await findAnswer({ db }, stepId, answer.check)
  if (given?.decision !== answer.decision) {
    throw stepEnded()
  }
  return run.id
}

/**
 * Whether a check has said this already and won't be asked again, so a program that never heard back can repeat itself.
 * Once the record has changed or the run has gone back, the same words are about something new, and came too early.
 */
async function isRepeat({ db }: Engine, run: RunRow, { check, decision }: CheckAnswer): Promise<boolean> {
  const where = [{ field: "runId", value: run.id }]
  const [answers, rows, steps] = await Promise.all([
    db.findMany<ResponseRow>({
      model: responseModel,
      where: [...where, { field: "check", value: check }, notRetracted]
    }),
    db.findMany<LogRow>({
      model: logModel,
      where: [...where, { field: "type", operator: "in", value: ["response.recorded", "run.updated", "step.opened"] }],
      sortBy: { field: "number", direction: "desc" }
    }),
    db.findMany<StepRow>({ model: stepModel, where })
  ])
  const byId = new Map(answers.map((answer) => [answer.id, answer]))
  const index = rows.findIndex(({ responseId }) => responseId !== null && byId.has(responseId))
  const last = byId.get(rows[index]?.responseId ?? "")
  if (last?.decision !== decision) {
    return false
  }
  const order = run.definition.steps.map(({ key }) => key)
  const placeOf = (stepId: string | null) => order.indexOf(steps.find(({ id }) => id === stepId)?.key ?? "")
  const since = rows.slice(0, index)
  const isChanged = since.some(
    ({ type, details }) => type === "run.updated" && details.changed?.some((part) => part !== "title")
  )
  // The first step to open since is the one the answer led to, even when that was back.
  const others = since.filter(({ type }) => type === "step.opened").slice(0, -1)
  return !isChanged && !others.some(({ stepId }) => placeOf(stepId) <= placeOf(last.stepId))
}

type NamedRecord = { subjectType: string; subjectId: string; spot?: string | undefined; flow: string }

/** Responds for a record's open run, wherever that is. Returns `null` when no step of it is waiting on the check. */
export async function answerRecord(
  config: Config,
  caller: CheckCaller,
  { version, ...record }: NamedRecord & { version?: string | undefined },
  answer: CheckAnswer
): Promise<string | null> {
  const { engine, actor } = caller
  const { subjectType, subjectId, spot = "", flow } = record
  rulesFor(config, subjectType)
  const orgId = (await engine.subjects.getOrgId({ subjectType, subjectId }, actor)) ?? ""
  const run = await findLatest(engine, await runKey(orgId, { subjectType, subjectId, spot, flow }))
  if (!run) {
    return null
  }
  if (version === undefined && run.version !== null) {
    return refuseInput("Say which `version` this is about, since the run has one.")
  }
  if (run.version !== null && run.version !== version) {
    return null
  }
  const { step, assignments } = await loadAround(engine.db, run)
  const isWaiting = step?.state === "open" && assignments.some((row) => row.check === answer.check)
  if (isWaiting && (await answerAt(config, caller, { run, step }, answer))) {
    return run.id
  }
  return (await isRepeat(engine, run, answer)) ? run.id : null
}

/** Responds for a check, for the app's own server. */
export async function respond(config: Config, context: Context, input: RespondInput): Promise<WorkflowRun | null> {
  const { actor, request } = context
  const caller = { engine: engineOf(config, context), actor, request }
  const { check, decision, note, data } = input
  const answer = { check, decision, note, data }
  const runId =
    "stepId" in input
      ? await answerStep(config, caller, input.stepId, answer)
      : await answerRecord(config, caller, input, answer)
  return runId === null ? null : viewForServer(config, context, runId)
}

/** Takes back what a check said, so its step waits on it again. */
export async function retractCheck(
  config: Config,
  context: Context,
  { stepId, check }: { stepId: string; check: string }
): Promise<RunAndViewer> {
  if (!context.trusted) {
    throw new WorkflowsError("FORBIDDEN", "Only the app's server can take back what a check said.")
  }
  const { step } = await requireCheck(context, stepId, check)
  if (await findAnswer(context, stepId, check)) {
    if (step.state !== "open") {
      throw stepEnded()
    }
    const run = (await findRun(context.db, step.runId)) ?? notFound("step")
    await runHook(
      config.options.hooks?.before?.retract,
      {
        input: { stepId, check },
        author: context.author,
        context,
        loaded: await loadAround(context.db, run),
        step
      },
      inputs.retract
    )
    await updateRun(engineOf(config, context), run.id, async (draft) => {
      const open = await requireOpen(draft, stepId)
      const given = draft.responses.find((response) => response.check === check)
      if (given) {
        await takeBack(draft, open, given, nobody)
      }
    })
  }
  return viewRun(config, context, step.runId)
}

/** The address a program outside the app sends its answer to, for one check at one step. */
export async function respondUrl(
  config: Config,
  context: Context,
  { stepId, check }: { stepId: string; check: string }
): Promise<string> {
  if (config.baseUrl === null) {
    throw new Error("Set the workflows' `baseUrl` to the app's own address, so programs outside it can respond.")
  }
  const { row } = await requireCheck(context, stepId, check)
  if (row.code === null) {
    throw new Error("A check's row always has a code.")
  }
  return `${config.baseUrl}${config.path}/respond/${row.code}`
}
