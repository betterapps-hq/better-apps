import { AppCodeError, appCodeFor, naming, routeResponse, runInfo } from "./appCode.js"
import { countStep, isLeftOut } from "./countStep.js"
import { decideStep } from "./decideStep.js"
import { getStep, keyOf, type Outcome, type Requirement } from "./flow.js"
import { randomCode } from "./ids.js"
import { definitionAt, type LoadedRun } from "./loadRun.js"
import { moveRun, type Move } from "./moveRun.js"
import {
  addressesAmong,
  isSomeone,
  nobody,
  partyColumns,
  partyOf,
  starterOf,
  toParty,
  uniqueParties,
  type Party
} from "./people.js"
import { deadlineEvents, lapseEvents, lastCheck, schedule } from "./schedule.js"
import {
  assignmentModel,
  type AssignmentRow,
  type BlockedBy,
  type ResponseRow,
  type StepRow,
  type StepState,
  type VoteTotals
} from "./schema.js"
import { eventResponse, eventStep, eventWaiting, note, plan as planEvent, tell, type Draft } from "./updateRun.js"

/** What an assignment without a deadline sorts by, so an inbox puts it last. MySQL's timestamps end in January 2038. */
export const noDeadline = new Date("2037-12-31T00:00:00.000Z")

/** The state a step ends in, by its outcome. */
export const endedStates: Record<Outcome, StepState> = {
  approve: "approved",
  reject: "rejected",
  changes: "changesRequested",
  overdue: "overdue"
}

/** The outcome a step ended with, or `null` when it's open, was cancelled or was passed over. */
export function outcomeOf(state: StepState): Outcome | null {
  const outcomes: readonly Outcome[] = ["approve", "reject", "changes", "overdue"]
  return outcomes.find((outcome) => endedStates[outcome] === state) ?? null
}

/** Where a run goes, with the rows for it, all worked out before anything is saved. */
export type NextPlace = {
  move: Move
  passedOver: readonly StepRow[]
  opened: { step: StepRow; assignments: AssignmentRow[]; short: readonly string[] } | null
}

function newStep(draft: Draft, key: string, number: number, asked: readonly string[]): StepRow {
  const { run, engine } = draft
  return {
    id: crypto.randomUUID(),
    runId: run.id,
    key,
    number,
    state: "open",
    asked: [...asked],
    ledTo: null,
    responseId: null,
    votes: null,
    dueAt: null,
    openedAt: engine.now,
    endedAt: null
  }
}

/** The name of the place a move ends at, or `null` when it's stuck. */
function placeOf(move: Move): string | null {
  switch (move.at) {
    case "step":
      return move.step
    case "end":
      return move.state
    case "limit":
      return null
  }
}

/** The first place a run goes from here, even when it passes over it. */
export function firstPlaceOf({ move, passedOver }: NextPlace): string | null {
  return passedOver[0]?.key ?? placeOf(move)
}

/** A new row for something a requirement asks. */
export function newAssignment(
  draft: Pick<Draft, "run">,
  step: StepRow,
  requirement: string,
  asks: { party: Party } | { role: string } | { check: string }
): AssignmentRow {
  return {
    id: crypto.randomUUID(),
    runId: draft.run.id,
    stepId: step.id,
    orgId: draft.run.orgId,
    requirement,
    ...partyColumns("party" in asks ? asks.party : nobody),
    role: "role" in asks ? asks.role : null,
    check: "check" in asks ? asks.check : null,
    code: "check" in asks ? randomCode() : null,
    open: true,
    dueBy: step.dueAt ?? noDeadline
  }
}

/** The people a requirement names, before anyone is left out. */
async function peopleFor(
  draft: Draft,
  requirement: Exclude<Requirement, { check: string } | { role: string }>,
  groupPeople: (group: string) => Promise<Party[]>
): Promise<readonly Party[]> {
  if ("group" in requirement) {
    return groupPeople(requirement.group)
  }
  if ("chosen" in requirement) {
    return (draft.run.approvers[requirement.chosen] ?? []).map(toParty)
  }
  if ("people" in requirement) {
    return requirement.people.map(toParty)
  }
  return draft.run.starterLeft ? [] : [starterOf(draft.run)].filter(isSomeone)
}

/** Who responded at a run's steps so far, with the one it's leaving. */
function everyoneWhoSpoke({ run, step, responses, spoken }: Draft): LoadedRun["spoken"] {
  if (!run.definition.separate || !step) {
    return spoken
  }
  const here = responses.map(partyOf).filter(isSomeone)
  return [...spoken, ...here.map((party) => ({ party, step: step.key }))]
}

/** Works out the rows for wherever a run is going. It asks the app's code, and changes nothing. */
export async function preparePlace(draft: Draft, move: Move): Promise<NextPlace> {
  const { config, identity, now } = draft.engine
  const appCode = appCodeFor(config, runInfo(draft.run))
  const { progress } = move
  const firstNumber = progress.opened - move.passedOver.length - (move.at === "step" ? 1 : 0) + 1
  const places = [...move.passedOver, placeOf(move)]
  const passedOver = move.passedOver.map((key, index) => ({
    ...newStep(draft, key, firstNumber + index, []),
    state: "passedOver" as const,
    ledTo: places[index + 1] ?? null,
    endedAt: now
  }))
  if (move.at !== "step") {
    return { move, passedOver, opened: null }
  }
  const asked = progress.asked[move.step] ?? []
  const step = newStep(draft, move.step, progress.opened, asked)
  const definition = getStep(draft.plan, move.step)
  const here = { run: draft.run, plan: draft.plan, spoken: everyoneWhoSpoke(draft) }
  const assignments: AssignmentRow[] = []
  for (const requirement of definition.requires.filter((one) => asked.includes(keyOf(one)))) {
    const key = keyOf(requirement)
    if ("check" in requirement) {
      assignments.push(newAssignment(draft, step, key, { check: requirement.check }))
    } else if ("role" in requirement) {
      assignments.push(newAssignment(draft, step, key, { role: requirement.role }))
    } else {
      const people = await peopleFor(draft, requirement, appCode.groupPeople)
      const addresses = await naming({ identity: true }, "The identity provider failed.", async () =>
        addressesAmong(identity, [
          ...people,
          ...[starterOf(draft.run)].filter(isSomeone),
          ...here.spoken.map(({ party }) => party)
        ])
      )
      assignments.push(
        ...uniqueParties(people, addresses)
          .filter((party) => !isLeftOut(here, step.key, requirement, party, addresses))
          .map((party) => newAssignment(draft, step, key, { party }))
      )
    }
  }
  const { short } = await naming({ identity: true }, "The identity provider failed.", async () =>
    countStep(identity, { ...here, step, assignments, responses: [] })
  )
  // A deadline starts once there's someone to ask.
  step.dueAt = short.length > 0 ? null : await appCode.dueAt(step, definition, now)
  for (const assignment of assignments) {
    assignment.dueBy = step.dueAt ?? noDeadline
  }
  return { move, passedOver, opened: { step, assignments, short } }
}

/** Marks a run as needing an admin. A blocked step's deadline waits. */
export function block(draft: Draft, blockedBy: BlockedBy): void {
  const { run, step } = draft
  if (run.blocked && JSON.stringify(run.blockedBy) === JSON.stringify(blockedBy)) {
    return
  }
  run.blocked = true
  run.blockedBy = blockedBy
  if (step?.state === "open") {
    setDueAt(draft, step, null)
  }
  note(draft, "run.blocked", { step, details: { blockedBy } })
  tell(draft, "run.blocked", { step: step && eventStep(draft, step), blockedBy })
}

/** Changes an open step's deadline, what its assignments sort by, and the events it's waiting for. */
export function setDueAt(draft: Draft, step: StepRow, dueAt: Date | null): void {
  if (step.dueAt?.getTime() === dueAt?.getTime()) {
    return
  }
  step.dueAt = dueAt
  draft.changedSteps.add(step)
  draft.writes.push({
    type: "updateMany",
    model: assignmentModel,
    where: [{ field: "stepId", value: step.id }],
    update: { dueBy: dueAt ?? noDeadline }
  })
  schedule(draft, deadlineEvents(draft.plan, step, draft.engine.now))
}

/** Carries on with a step that has someone to ask again, with its deadline from now. */
async function unblock(draft: Draft, step: StepRow): Promise<void> {
  const { run, engine } = draft
  const dueAt = await appCodeFor(engine.config, runInfo(run)).dueAt(step, definitionAt(draft.plan, step), engine.now)
  run.blocked = false
  run.blockedBy = null
  setDueAt(draft, step, dueAt)
  note(draft, "run.unblocked", { step })
  tell(draft, "run.unblocked", { step: eventStep(draft, step) })
}

function finishRun(draft: Draft, state: "approved" | "rejected", response: ResponseRow | null): void {
  const { run, step } = draft
  run.state = state
  run.stepId = null
  run.activeKey = null
  run.decidedAt = draft.engine.now
  const { valid } = run.definition
  if (state === "approved" && valid) {
    run.validUntil ??= new Date(run.decidedAt.getTime() + valid.for * 1000)
  }
  schedule(draft, lapseEvents(run, run.decidedAt))
  note(draft, `run.${state}`, { step })
  const ended = {
    step: step && eventStep(draft, step),
    response: response && !draft.isPrivate ? eventResponse(response) : null,
    votes: step?.votes ?? []
  }
  if (state === "approved") {
    tell(draft, "run.approved", { ...ended, validUntil: run.validUntil?.toISOString() ?? null })
  } else {
    tell(draft, "run.rejected", ended)
  }
}

/** Puts a run where it's going. `response` is what led there, when one did. */
export function goToPlace(draft: Draft, next: NextPlace, response: ResponseRow | null = null): void {
  const { run } = draft
  const { move, passedOver, opened } = next
  run.progress = move.progress
  run.blocked = false
  run.blockedBy = null
  if (draft.step) {
    draft.step.ledTo = firstPlaceOf(next)
    draft.changedSteps.add(draft.step)
  }
  draft.newSteps.push(...passedOver)
  for (const step of passedOver) {
    note(draft, "step.passedOver", { step })
  }
  if (move.at === "end") {
    finishRun(draft, move.state, response)
    return
  }
  if (!opened) {
    block(draft, { limit: true })
    return
  }
  const { step, assignments, short } = opened
  draft.newSteps.push(step)
  draft.newAssignments.push(...assignments)
  draft.step = step
  draft.assignments = assignments
  draft.responses = []
  run.stepId = step.id
  note(draft, "step.opened", { step })
  tell(draft, "step.opened", {
    step: { ...eventStep(draft, step), ...eventWaiting(assignments) }
  })
  schedule(draft, deadlineEvents(draft.plan, step, draft.engine.now))
  if (short.length > 0) {
    block(draft, { requirements: [...short] })
  }
}

/** Ends a step, however that happened. Nobody can respond to it any more. */
export function closeStep(
  draft: Draft,
  step: StepRow,
  { state, to, votes = [] }: { state: StepState; to: string | null; votes?: VoteTotals[] }
): void {
  step.state = state
  step.endedAt = draft.engine.now
  step.votes = votes.length > 0 ? votes : null
  draft.changedSteps.add(step)
  draft.writes.push({
    type: "updateMany",
    model: assignmentModel,
    where: [
      { field: "stepId", value: step.id },
      { field: "open", value: true }
    ],
    update: { open: false }
  })
  note(draft, "step.ended", {
    step,
    details: { state, ...(to === null ? {} : { to }), ...(votes.length > 0 ? { votes } : {}) }
  })
  tell(draft, "step.ended", { step: eventStep(draft, step), to, votes })
}

/** Works out where a run goes from a step that's decided. */
export async function findNextPlace(
  draft: Draft,
  step: StepRow,
  outcome: Outcome,
  response: ResponseRow | null
): Promise<NextPlace> {
  const { ask, askRoute } = appCodeFor(draft.engine.config, runInfo(draft.run))
  const move = await moveRun(
    draft.plan,
    { step: step.key, outcome, progress: draft.run.progress },
    ask,
    askRoute(routeResponse(response))
  )
  if (!move) {
    throw new Error(`The "${step.key}" step is ${outcome}, and leads nowhere.`)
  }
  return preparePlace(draft, move)
}

/**
 * Ends a step with an outcome and moves the run on. When the app's code fails, the outcome is kept and the run stays
 * there: one event works out the next step, for as long as that takes, and another tells the admins if it takes long.
 */
export async function decide(
  draft: Draft,
  step: StepRow,
  { outcome, response, votes }: { outcome: Outcome; response: ResponseRow | null; votes: VoteTotals[] }
): Promise<void> {
  const next = await findNextPlace(draft, step, outcome, response).catch((error: unknown) => {
    if (error instanceof AppCodeError) {
      return null
    }
    throw error
  })
  step.responseId = response?.id ?? null
  closeStep(draft, step, {
    state: endedStates[outcome],
    to: next && firstPlaceOf(next),
    votes
  })
  if (next) {
    goToPlace(draft, next, response)
    return
  }
  draft.run.blocked = false
  draft.run.blockedBy = null
  planEvent(draft, "run.check", { runId: draft.run.id, stepId: step.id, isLast: false })
  schedule(draft, [lastCheck(step)])
}

/** Counts an open step again after something about it changed, does what that says, and returns it. */
export async function settle(
  draft: Draft,
  step: StepRow,
  { isDue, response }: { isDue: boolean; response: ResponseRow | null }
): Promise<ReturnType<typeof decideStep>> {
  const { asked, short, votes } = await countStep(draft.engine.identity, { ...draft, step })
  const outcome = decideStep(definitionAt(draft.plan, step), asked, isDue)
  switch (outcome) {
    case "open":
      if (draft.run.blocked) {
        await unblock(draft, step)
      }
      return outcome
    case "blocked":
      block(draft, { requirements: [...short] })
      return outcome
    case "approve":
    case "reject":
    case "overdue":
      await decide(draft, step, { outcome, response, votes })
      return outcome
  }
}
