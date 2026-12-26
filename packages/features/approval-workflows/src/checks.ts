import type { Actor } from "better-apps"
import { rulesFor, type Config } from "./config.js"
import { refuseInput } from "./errors.js"
import { requirePossible } from "./findFlow.js"
import { inputs } from "./inputs.js"
import { engineOf, findRun, findStep, loadAround, notRetracted, type Context, type Engine } from "./loadRun.js"
import type { CheckAnswer, RespondForCheckInput, StepCheckInput } from "./options.js"
import { nobody } from "./people.js"
import { isRepeat } from "./repeats.js"
import { addResponse, findOpen, hashSent, requireOpen, requireSmall, stepEnded, takeBack, withdraw } from "./respond.js"
import { runHook } from "./rules.js"
import {
  assignmentModel,
  responseModel,
  type AssignmentRow,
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
 * Responds for a check at an open step, in place of what it said before. The same again changes nothing. Returns
 * `false`, and changes nothing, when the step has ended, as it does when the record changes.
 */
async function answerAt(
  config: Config,
  { engine, actor, request }: CheckCaller,
  { run, step }: { run: RunRow; step: StepRow },
  answer: CheckAnswer
): Promise<boolean> {
  const { check } = answer
  const sentHash = await hashSent(answer)
  if ((await findAnswer(engine, step.id, check))?.sentHash === sentHash) {
    return true
  }
  const loaded = await loadAround(engine.db, run)
  const said = await runHook(
    config.options.hooks?.before?.respondForCheck,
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
    if (given?.sentHash === sentHash) {
      return true
    }
    if (given) {
      withdraw(draft, given)
    }
    const rows = draft.assignments.filter((row) => row.check === check)
    await addResponse(draft, open, { check }, { said, sentHash }, rows)
    return true
  })
}

/**
 * Responds at one step. After it ends, only the same answer again is fine, and changes nothing. For the app's own
 * server that's the same decision, since it gets the run back and can see what was kept.
 */
export async function answerStep(
  config: Config,
  caller: CheckCaller,
  stepId: string,
  answer: CheckAnswer,
  sameIs: "decision" | "everything"
): Promise<string> {
  const { db } = caller.engine
  const { step } = await requireCheck({ db }, stepId, answer.check)
  const run = (await findRun(db, step.runId)) ?? notFound("step")
  if (step.state === "open" && (await answerAt(config, caller, { run, step }, answer))) {
    return run.id
  }
  const given = await findAnswer({ db }, stepId, answer.check)
  const isSame =
    sameIs === "decision" ? given?.decision === answer.decision : given?.sentHash === (await hashSent(answer))
  if (!isSame) {
    throw stepEnded()
  }
  return run.id
}

type NamedRecord = { subjectType: string; subjectId: string; spot?: string | undefined; flow: string }

/** What an answer for a record did: the run it counts for, or why it counts for none. */
type RecordAnswer = { runId: string } | { runId: null; hasEnded: boolean }

/**
 * Responds for a record's open run, wherever that is. When no step of it is waiting on the check, `hasEnded` says that
 * none will, since the run is over. A run about another version says nothing about this one.
 */
export async function answerRecord(
  config: Config,
  caller: CheckCaller,
  { version, ...record }: NamedRecord & { version?: string | undefined },
  answer: CheckAnswer
): Promise<RecordAnswer> {
  const { engine, actor } = caller
  const { subjectType, subjectId, spot = "", flow } = record
  rulesFor(config, subjectType)
  const orgId = (await engine.subjects.getOrgId({ subjectType, subjectId }, actor)) ?? ""
  const run = await findLatest(engine, await runKey(orgId, { subjectType, subjectId, spot, flow }))
  if (!run) {
    requirePossible(config, { subjectType, flow })
    return { runId: null, hasEnded: false }
  }
  if (version === undefined && run.version !== null) {
    return refuseInput("Say which `version` this is about, since the run has one.")
  }
  if (run.version !== null && run.version !== version) {
    return { runId: null, hasEnded: false }
  }
  const loaded = await loadAround(engine.db, run)
  const { step, assignments } = loaded
  const isWaiting = step?.state === "open" && assignments.some((row) => row.check === answer.check)
  if (isWaiting && (await answerAt(config, caller, { run, step }, answer))) {
    return { runId: run.id }
  }
  if (await isRepeat(engine, loaded, answer)) {
    return { runId: run.id }
  }
  return { runId: null, hasEnded: run.state !== "running" }
}

/** Responds for a check, for the app's own server. */
export async function respondForCheck(
  config: Config,
  context: Context,
  input: RespondForCheckInput
): Promise<WorkflowRun | null> {
  const { actor, request } = context
  const caller = { engine: engineOf(config, context), actor, request }
  const { check, decision, note, data } = input
  const answer = { check, decision, note, data }
  const runId =
    "stepId" in input
      ? await answerStep(config, caller, input.stepId, answer, "decision")
      : (await answerRecord(config, caller, input, answer)).runId
  return runId === null ? null : viewForServer(config, context, runId)
}

/** Takes back what a check said, so its step waits on it again. */
export async function retractForCheck(
  config: Config,
  context: Context,
  { stepId, check }: StepCheckInput
): Promise<RunAndViewer> {
  const { step } = await requireCheck(context, stepId, check)
  if (await findAnswer(context, stepId, check)) {
    if (step.state !== "open") {
      throw stepEnded()
    }
    const run = (await findRun(context.db, step.runId)) ?? notFound("step")
    await runHook(
      config.options.hooks?.before?.retractForCheck,
      {
        input: { stepId, check },
        author: context.author,
        context,
        loaded: await loadAround(context.db, run),
        step
      },
      inputs.stepCheck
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
export async function respondUrl(config: Config, context: Context, { stepId, check }: StepCheckInput): Promise<string> {
  if (config.baseUrl === null) {
    throw new Error("Set the workflows' `baseUrl` to the app's own address, so programs outside it can respond.")
  }
  const { row } = await requireCheck(context, stepId, check)
  if (row.code === null) {
    throw new Error("A check's row always has a code.")
  }
  return `${config.baseUrl}${config.path}/responses/${row.code}`
}
