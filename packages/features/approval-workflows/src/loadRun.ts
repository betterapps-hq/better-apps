import type {
  ActionContext,
  Author,
  BetterAppsEvent,
  DatabaseAdapter,
  EventContext,
  Identity,
  Subjects,
  Where
} from "better-apps"
import type { Config } from "./config.js"
import type { workflowsEvents } from "./events.js"
import { getStep, keyOf, planFlow, type Plan, type Requirement, type Step } from "./flow.js"
import { chunks, isSomeone, partyOf, type Party } from "./people.js"
import {
  assignmentModel,
  responseModel,
  runModel,
  stepModel,
  type AssignmentRow,
  type ResponseRow,
  type RunRow,
  type StepRow
} from "./schema.js"

/** What changing a run needs, from an action, a route or an event. */
export type Engine = {
  config: Config
  db: DatabaseAdapter
  identity: Identity
  subjects: Subjects
  emit: ActionContext<unknown, typeof workflowsEvents>["emit"]
  now: Date
  /** Who the change's events and history are from. `null` names nobody. */
  author: Author | null
  /** The event being handled, so the history can say which one made a change. */
  eventId: string | null
}

export type Context = ActionContext<unknown, typeof workflowsEvents>

export function engineOf(config: Config, context: Context): Engine {
  const { db, identity, subjects, emit, now, author } = context
  return { config, db, identity, subjects, emit, now, author, eventId: null }
}

/** The engine for an event workflows sent themselves, whose changes are nobody's. */
export function engineFor(
  config: Config,
  event: BetterAppsEvent,
  context: EventContext<typeof workflowsEvents>
): Engine {
  const { db, identity, subjects, emit } = context
  return { config, db, identity, subjects, emit, now: new Date(), author: null, eventId: event.id }
}

/** A run with the step it's at, and what's been said there. */
export type LoadedRun = {
  run: RunRow
  plan: Plan
  /** The step it's at, or the last one it was at while nobody can say where that leads. `null` once it has ended. */
  step: StepRow | null
  assignments: AssignmentRow[]
  /** What people and checks have said at that step, without what they took back. */
  responses: ResponseRow[]
  /** Who responded at the run's other steps, for a flow that keeps them `separate`. Empty for others. */
  spoken: readonly { party: Party; step: string }[]
}

export async function findIn<Row extends Record<string, unknown>>(
  db: DatabaseAdapter,
  model: string,
  field: string,
  values: readonly string[],
  where: readonly Where[] = []
): Promise<Row[]> {
  const pages = await Promise.all(
    chunks([...new Set(values)]).map(async (value) =>
      db.findMany<Row>({ model, where: [{ field, operator: "in", value }, ...where] })
    )
  )
  return pages.flat()
}

export async function findRun(db: DatabaseAdapter, id: string): Promise<RunRow | null> {
  return db.findOne<RunRow>({ model: runModel, where: [{ field: "id", value: id }] })
}

export async function findStep(db: DatabaseAdapter, id: string): Promise<StepRow | null> {
  return db.findOne<StepRow>({ model: stepModel, where: [{ field: "id", value: id }] })
}

export const notRetracted: Where = { field: "retractedAt", value: null }

/** Runs that were decided, the last of which says whether their record is approved. */
export const isDecided: Where = { field: "state", operator: "in", value: ["approved", "rejected", "lapsed"] }

/** Whether a run covers a version of its record. One without a version covers the record however it changes. */
export function isAbout(run: Pick<RunRow, "version">, version: string | null): boolean {
  return run.version === null || run.version === version
}

/** Who has responded at a run's steps besides `stepId`, with each step's key. */
async function findSpoken(db: DatabaseAdapter, run: RunRow, stepId: string | null) {
  if (!run.definition.separate) {
    return []
  }
  const where: Where[] = [{ field: "runId", value: run.id }]
  const [steps, responses] = await Promise.all([
    db.findMany<StepRow>({ model: stepModel, where }),
    db.findMany<ResponseRow>({ model: responseModel, where: [...where, notRetracted] })
  ])
  const keys = new Map(steps.map(({ id, key }) => [id, key]))
  return responses.flatMap((response) => {
    const party = partyOf(response)
    const step = keys.get(response.stepId)
    return response.stepId !== stepId && step !== undefined && isSomeone(party) ? [{ party, step }] : []
  })
}

export async function loadAround(db: DatabaseAdapter, run: RunRow): Promise<LoadedRun> {
  const plan = planFlow(run.definition)
  const { stepId } = run
  if (stepId === null) {
    return { run, plan, step: null, assignments: [], responses: [], spoken: [] }
  }
  const where: Where[] = [{ field: "stepId", value: stepId }]
  const [step, assignments, responses, spoken] = await Promise.all([
    findStep(db, stepId),
    db.findMany<AssignmentRow>({ model: assignmentModel, where }),
    db.findMany<ResponseRow>({ model: responseModel, where: [...where, notRetracted] }),
    findSpoken(db, run, stepId)
  ])
  return { run, plan, step, assignments, responses, spoken }
}

/** The requirements that applied when a step opened. */
export function askedAt(plan: Plan, step: StepRow): readonly Requirement[] {
  return getStep(plan, step.key).requires.filter((requirement) => step.asked.includes(keyOf(requirement)))
}

/** Whether a requirement keeps who voted which way private. */
export function isClosedVote(requirement: Requirement): boolean {
  return !("check" in requirement) && typeof requirement.vote === "object" && requirement.vote.closed === true
}

/** Whether a step has a closed vote, so what's known about it while it's open could say how the vote is going. */
export function hasClosedVote(plan: Plan, step: StepRow): boolean {
  return askedAt(plan, step).some(isClosedVote)
}

export function definitionAt(plan: Plan, step: StepRow): Step {
  return getStep(plan, step.key)
}
