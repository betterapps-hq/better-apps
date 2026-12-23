import { newAssignment, settle } from "./advanceRun.js"
import type { Config } from "./config.js"
import { isLeftOut } from "./countStep.js"
import { isPastDue } from "./deadlines.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import type { AssignmentEventData } from "./events.js"
import { keyOf, type Requirement } from "./flow.js"
import { inputs } from "./inputs.js"
import { askedAt, engineOf, type Context } from "./loadRun.js"
import type { ReassignInput } from "./options.js"
import {
  addressesAmong,
  isSamePerson,
  isSomeone,
  partyOf,
  starterOf,
  toEventPerson,
  toParty,
  type Addresses,
  type Party
} from "./people.js"
import { loadStep, requireOpen } from "./respond.js"
import { requireManager, runHook } from "./rules.js"
import { assignmentModel, type AssignmentRow, type StepRow } from "./schema.js"
import { eventStep, note, tell, updateRun, type Draft } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

/** Takes people off an open step, and says so. The step isn't counted again yet. */
export function dropAssignments(
  draft: Draft,
  step: StepRow,
  rows: readonly AssignmentRow[],
  reason: AssignmentEventData["reason"]
): void {
  const ids = rows.map(({ id }) => id)
  draft.assignments = draft.assignments.filter(({ id }) => !ids.includes(id))
  draft.writes.push({
    type: "deleteMany",
    model: assignmentModel,
    where: [{ field: "id", operator: "in", value: ids }]
  })
  for (const row of rows) {
    const person = toEventPerson(partyOf(row))
    tell(draft, "assignment.removed", { step: eventStep(draft, step), requirement: row.requirement, person, reason })
  }
}

/** The requirement to change, which a step with only one needn't name. */
function findRequirement(draft: Draft, step: StepRow, key: string | undefined): Requirement {
  const asked = askedAt(draft.plan, step)
  if (key === undefined && asked.length > 1) {
    const keys = asked.map((one) => `"${keyOf(one)}"`).join(", ")
    return refuseInput(`This step asks for more than one thing. Name the \`requirement\`: ${keys}.`)
  }
  const found = asked.find((one) => key === undefined || keyOf(one) === key)
  if (!found) {
    return refuseInput(`This step isn't asking for "${key}".`)
  }
  return "check" in found ? refuseInput(`"${keyOf(found)}" is a check, which a person can't answer.`) : found
}

/** The row to take away, or `null` when they've already been replaced. */
function findRow(
  rows: readonly AssignmentRow[],
  from: Party,
  addresses: Addresses,
  isReplaced: boolean
): AssignmentRow | null {
  const row = rows.find((one) => isSamePerson(partyOf(one), from, addresses))
  if (row && !row.open) {
    throw new WorkflowsError("CONFLICT", "They've already responded, so nobody can take their place.")
  }
  return row ?? (isReplaced ? null : refuseInput("This step isn't waiting on them by name."))
}

async function replace(draft: Draft, step: StepRow, { requirement: key, from, to }: ReassignInput): Promise<void> {
  const requirement = findRequirement(draft, step, key)
  const asked = keyOf(requirement)
  const added = toParty(to)
  const rows = draft.assignments.filter((row) => row.requirement === asked)
  const addresses = await addressesAmong(
    draft.engine.identity,
    [
      added,
      ...(from ? [toParty(from)] : []),
      starterOf(draft.run),
      ...rows.map(partyOf),
      ...draft.responses.map(partyOf),
      ...draft.spoken.map(({ party }) => party)
    ].filter(isSomeone)
  )
  const isThem = (row: Parameters<typeof partyOf>[0]) => isSamePerson(partyOf(row), added, addresses)
  const isAsked = rows.some(isThem)
  const old = from ? findRow(rows, toParty(from), addresses, isAsked) : null
  if (isAsked && (!old || isThem(old))) {
    return
  }
  if (isLeftOut(draft, step.key, requirement, added, addresses)) {
    refuseInput("They can't respond here, since they started this or responded at an earlier step.")
  }
  if (old) {
    note(draft, "assignment.removed", { step, about: partyOf(old), details: { requirement: asked } })
    dropAssignments(draft, step, [old], "reassigned")
  }
  if (!isAsked) {
    // Someone who has responded for another requirement has said all they need to.
    const row = { ...newAssignment(draft, step, asked, { party: added }), open: !draft.responses.some(isThem) }
    draft.assignments.push(row)
    draft.newAssignments.push(row)
    note(draft, "assignment.added", { step, about: added, details: { requirement: asked } })
    tell(draft, "assignment.added", {
      step: eventStep(draft, step),
      requirement: asked,
      person: toEventPerson(added),
      reason: "reassigned"
    })
  }
  await settle(draft, step, { isDue: isPastDue(step, draft.engine.now), response: null })
}

/** Adds someone at an open step, in someone else's place when there's a `from`. */
export async function reassign(config: Config, context: Context, input: ReassignInput): Promise<RunAndViewer> {
  const loaded = await loadStep(context, input.stepId)
  const { run, step } = loaded
  await requireManager(config, context, run, "step")
  const changed = await runHook(
    config.options.hooks?.before?.reassign,
    { input, author: context.author, context, loaded, step },
    inputs.reassign
  )
  await updateRun(engineOf(config, context), run.id, async (draft) =>
    replace(draft, await requireOpen(draft, step.id), changed)
  )
  return viewRun(config, context, run.id)
}
