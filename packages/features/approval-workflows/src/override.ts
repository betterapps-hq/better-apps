import {
  closeStep,
  decide,
  endedStates,
  findNextPlace,
  firstPlaceOf,
  goToPlace,
  outcomeOf,
  preparePlace,
  type NextPlace
} from "./advanceRun.js"
import type { Config } from "./config.js"
import { countStep } from "./countStep.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { isEnd, type Outcome } from "./flow.js"
import { inputs } from "./inputs.js"
import { askedAt, engineOf, type Context } from "./loadRun.js"
import { maxStepsPerRun, sendRun } from "./moveRun.js"
import type { OverrideInput } from "./options.js"
import { loadStep, stepEnded } from "./respond.js"
import { requireManager, runHook } from "./rules.js"
import type { StepRow, StepState, VoteTotals } from "./schema.js"
import { eventStep, note, tell, updateRun, type Draft } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

/** Keeps what an admin decided in the run's history, and tells it. `step` is as their decision leaves it. */
function noteOverride(
  draft: Draft,
  step: StepRow,
  {
    state = step.state,
    decision,
    to,
    note: why
  }: Pick<OverrideInput, "decision" | "to" | "note"> & { state?: StepState }
): void {
  note(draft, "step.overridden", {
    step,
    details: {
      ...(decision === undefined ? {} : { decision }),
      ...(to === undefined ? {} : { to }),
      ...(why ? { note: why } : {})
    }
  })
  tell(draft, "step.overridden", {
    step: { ...eventStep(draft, step), state },
    decision: decision ?? null,
    to: to ?? null,
    note: why || null
  })
}

/** Where an admin sends a run, with the step's people worked out. */
async function placeFor(draft: Draft, to: string): Promise<NextPlace> {
  if (!isEnd(to) && !draft.plan.steps.has(to)) {
    return refuseInput(`This flow has no step called "${to}".`)
  }
  const move = sendRun(draft.plan, to, draft.run.progress)
  if (move.at === "limit") {
    throw new WorkflowsError(
      "LIMIT_EXCEEDED",
      `This has been through ${maxStepsPerRun} steps, so it can only be ended.`
    )
  }
  return preparePlace(draft, move)
}

/** The totals of a step's votes. A step without one isn't counted, so an admin can move it whatever has failed. */
async function votesAt(draft: Draft, step: StepRow): Promise<VoteTotals[]> {
  const hasVote = askedAt(draft.plan, step).some((requirement) => "vote" in requirement && requirement.vote)
  return hasVote ? (await countStep(draft.engine.identity, { ...draft, step })).votes : []
}

async function overrideOpen(draft: Draft, step: StepRow, { decision, to, note: why }: OverrideInput): Promise<void> {
  if (decision === undefined) {
    return refuseInput("Say what the step is decided as: `approve`, `reject` or `changes`.")
  }
  const votes = await votesAt(draft, step)
  const next = to === undefined ? null : await placeFor(draft, to)
  noteOverride(draft, step, { state: endedStates[decision], decision, to, note: why })
  if (!next) {
    return decide(draft, step, { outcome: decision, response: null, votes })
  }
  closeStep(draft, step, { state: endedStates[decision], to: firstPlaceOf(next), votes })
  return goToPlace(draft, next)
}

/** Moves a run on from a step that's decided. What was decided there stays. */
async function overrideStuck(
  draft: Draft,
  { step, outcome }: { step: StepRow; outcome: Outcome },
  { decision, to, note: why }: OverrideInput
): Promise<void> {
  if (decision !== undefined && decision !== outcome) {
    throw new WorkflowsError("CONFLICT", "That step is already decided. Say only where to send the run, with `to`.")
  }
  const next = await (to === undefined ? findNextPlace(draft, step, outcome, null) : placeFor(draft, to))
  noteOverride(draft, step, { to, note: why })
  goToPlace(draft, next)
}

/** Decides an open step, whatever its count, or moves a run that's stuck after one. */
export async function override(config: Config, context: Context, input: OverrideInput): Promise<RunAndViewer> {
  const loaded = await loadStep(context, input.stepId)
  const { run, step } = loaded
  await requireManager(config, context, run, "step")
  const changed = await runHook(
    config.options.hooks?.before?.override,
    { input, author: context.author, context, loaded, step },
    inputs.override
  )
  await updateRun(engineOf(config, context), run.id, async (draft) => {
    const at = draft.step
    if (draft.run.state !== "running" || at?.id !== step.id) {
      throw stepEnded()
    }
    if (at.state === "open") {
      return overrideOpen(draft, at, changed)
    }
    const outcome = outcomeOf(at.state)
    if (!outcome) {
      throw stepEnded()
    }
    return overrideStuck(draft, { step: at, outcome }, changed)
  })
  return viewRun(config, context, run.id)
}
