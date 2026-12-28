import type { Author, WriteOperation } from "better-apps"
import { stepInfo, withAppErrors } from "./appCode.js"
import { WorkflowsError } from "./errors.js"
import type { EventResponse, EventRun, EventStep, WorkflowsEventData, WorkflowsEventType } from "./events.js"
import { definitionAt, findRun, loadAround, type Engine, type LoadedRun } from "./loadRun.js"
import { isSomeone, nobody, partyOf, toEventPerson, type Party } from "./people.js"
import {
  assignmentModel,
  logModel,
  responseModel,
  runModel,
  stepModel,
  type AssignmentRow,
  type HistoryType,
  type LogDetails,
  type LogRow,
  type ResponseRow,
  type RunRow,
  type StepRow
} from "./schema.js"

/** How often a change is worked out again after another one got there first. */
export const maxAttempts = 10

type NewEntry = Pick<LogRow, "type" | "stepId" | "responseId" | "private"> & {
  about: Party
  details: LogDetails
}

/**
 * An event of a change. One about the run gets the run as the change leaves it, when it's sent, unless it has a `run` of
 * its own.
 */
type NewEvent<Type extends WorkflowsEventType = WorkflowsEventType> =
  | {
      type: Type
      data: Omit<WorkflowsEventData[Type], "run">
      run?: EventRun | undefined
      availableAt?: undefined
      isInternal: false
    }
  | { type: Type; data: WorkflowsEventData[Type]; availableAt?: Date | undefined; isInternal: true }

/**
 * A change to a run, put together in memory and saved in one batch: its rows, its history and its events. The rows are
 * copies, so they can be changed as the change is worked out.
 */
export type Draft = LoadedRun & {
  engine: Engine
  isNew: boolean
  /** Whether it's someone's part in a closed vote. Then its events and history name nobody. */
  isPrivate: boolean
  /** Who's making the change, for its history. */
  by: Party
  changedSteps: Set<StepRow>
  newSteps: StepRow[]
  newAssignments: AssignmentRow[]
  newResponses: ResponseRow[]
  /** Writes that must come before the run's own. */
  before: WriteOperation[]
  writes: WriteOperation[]
  entries: NewEntry[]
  events: NewEvent[]
}

export function newDraft(engine: Engine, loaded: LoadedRun, { isNew = false, by = nobody } = {}): Draft {
  return {
    ...loaded,
    run: { ...loaded.run },
    step: loaded.step && { ...loaded.step },
    assignments: [...loaded.assignments],
    responses: [...loaded.responses],
    engine,
    isNew,
    isPrivate: false,
    by,
    changedSteps: new Set(),
    newSteps: [],
    newAssignments: [],
    newResponses: [],
    before: [],
    writes: [],
    entries: [],
    events: []
  }
}

/** Who an author is, as a run keeps them. Nobody, for the app itself. */
export function partyOfAuthor(author: Author | null): Party {
  if (author?.type === "user") {
    return { ...nobody, userId: author.userId }
  }
  if (!author) {
    return nobody
  }
  const id = author.id ?? null
  // An address counts whatever its case, as it does everywhere else.
  return { userId: null, personId: id, name: author.name, email: id?.includes("@") ? id.toLowerCase() : null }
}

export function eventRun(run: RunRow): EventRun {
  const { id, subjectType, subjectId, flow, state, version, batch } = run
  return { id, orgId: run.orgId || null, subjectType, subjectId, spot: run.spot || null, flow, state, version, batch }
}

export function eventStep({ plan }: Pick<LoadedRun, "plan">, step: StepRow): EventStep {
  return {
    ...stepInfo(step, definitionAt(plan, step)),
    state: step.state,
    dueAt: step.dueAt?.toISOString() ?? null
  }
}

/** Who and what some of a step's rows wait on, without what a check needs to respond. */
export function eventWaiting(rows: readonly AssignmentRow[]) {
  return {
    people: rows.map(partyOf).filter(isSomeone).map(toEventPerson),
    roles: rows.flatMap(({ role }) => role ?? []),
    checks: rows.flatMap(({ check }) => check ?? [])
  }
}

export function eventResponse(response: ResponseRow): EventResponse {
  const { id, check, decision, note, data } = response
  const party = partyOf(response)
  return { id, person: isSomeone(party) ? toEventPerson(party) : null, check, decision, note, data }
}

/** Adds an event about the run, which is described as the change leaves it. */
export function tell<Type extends WorkflowsEventType>(
  draft: Draft,
  type: Type,
  data: Omit<WorkflowsEventData[Type], "run">
): void {
  draft.events.push({ type, data, isInternal: false })
}

/** Keeps the run as it is now in the events added so far, such as before it goes to another organization. */
export function keepRunInEvents(draft: Draft): void {
  const run = eventRun(draft.run)
  draft.events = draft.events.map((event) => (event.isInternal ? event : { ...event, run: event.run ?? run }))
}

/** Adds an event for workflows themselves, now or for a later time. */
export function plan<Type extends WorkflowsEventType>(
  draft: Draft,
  type: Type,
  data: WorkflowsEventData[Type],
  availableAt?: Date
): void {
  draft.events.push({ type, data, availableAt, isInternal: true })
}

/** Adds a history row. */
export function note(
  draft: Draft,
  type: HistoryType,
  {
    step = null,
    response = null,
    about = nobody,
    details = {}
  }: { step?: StepRow | null; response?: ResponseRow | null; about?: Party; details?: LogDetails } = {}
): void {
  draft.entries.push({
    type,
    stepId: step?.id ?? null,
    responseId: response?.id ?? null,
    private: draft.isPrivate && response !== null,
    about,
    details
  })
}

function logRows(draft: Draft): LogRow[] {
  const { run, by, engine } = draft
  return draft.entries.map((entry, index) => {
    // In a closed vote, only the row about the vote itself says who it was, and it's kept from everyone else.
    const who = draft.isPrivate && !entry.private ? nobody : by
    return {
      id: crypto.randomUUID(),
      runId: run.id,
      orgId: run.orgId,
      number: run.lastNumber + 1 + index,
      type: entry.type,
      stepId: entry.stepId,
      responseId: entry.responseId,
      userId: who.userId,
      personId: who.personId,
      personName: who.name,
      aboutUserId: entry.about.userId,
      aboutPersonId: entry.about.personId,
      aboutName: entry.about.name,
      details: entry.details,
      private: entry.private,
      eventId: engine.eventId,
      createdAt: engine.now
    }
  })
}

function createRows(model: string, data: readonly Record<string, unknown>[]): WriteOperation[] {
  return data.length > 0 ? [{ type: "createMany", model, data }] : []
}

function emitAll(draft: Draft, events: readonly NewEvent[]): void {
  const now = eventRun(draft.run)
  const { author, emit } = draft.engine
  for (const event of events) {
    const { type, data, availableAt, isInternal } = event
    // Workflows' own events are nobody's, or core would credit what they do to whoever scheduled them.
    const from = isInternal || draft.isPrivate ? null : author
    emit(type, isInternal ? data : { run: event.run ?? now, ...data }, { author: from, availableAt })
  }
}

/**
 * Saves a change in one batch. Each history row takes the run's next number, which is unique, so a change worked out from
 * a state that has moved on fails and writes nothing.
 */
export async function save(draft: Draft): Promise<void> {
  const { engine, run } = draft
  if (draft.entries.length === 0) {
    throw new Error("A change to a run must be in its history.")
  }
  const history = logRows(draft)
  run.lastNumber += history.length
  const {
    id,
    // What a run keeps from when it started, and what's changed on its own, so that a slower change can't undo it.
    definition: _definition,
    approvers: _approvers,
    starterUserId: _starterUserId,
    starterPersonId: _starterPersonId,
    starterName: _starterName,
    starterEmail: _starterEmail,
    starterLeft: _starterLeft,
    removals: _removals,
    latestKey: _latestKey,
    anchorKind: _anchorKind,
    anchor: _anchor,
    anchorVersion: _anchorVersion,
    ...changes
  } = run
  const isLater = ({ availableAt }: NewEvent) => availableAt !== undefined
  emitAll(
    draft,
    draft.events.filter((event) => engine.eventId === null || !isLater(event))
  )
  await engine.db.batch([
    ...draft.before,
    draft.isNew
      ? { type: "create", model: runModel, data: run }
      : { type: "updateMany", model: runModel, where: [{ field: "id", value: id }], update: changes },
    ...createRows(stepModel, draft.newSteps),
    ...[...draft.changedSteps]
      .filter((step) => !draft.newSteps.includes(step))
      .map(({ id: stepId, ...update }): WriteOperation => ({
        type: "updateMany",
        model: stepModel,
        where: [{ field: "id", value: stepId }],
        update
      })),
    ...createRows(assignmentModel, draft.newAssignments),
    ...createRows(responseModel, draft.newResponses),
    ...draft.writes,
    ...createRows(logModel, history)
  ])
  // Core holds a subscriber's later events until its own event is removed, so one from a batch that failed would stay.
  if (engine.eventId !== null) {
    emitAll(draft, draft.events.filter(isLater))
  }
}

/** Refuses a run or step the caller can't see, or that doesn't exist. */
export function notFound(what: "run" | "step"): never {
  throw new WorkflowsError("NOT_FOUND", `That ${what} doesn't exist, or you can't see it.`)
}

/**
 * Changes a run in one batch. When another change got there first, it's worked out again from the new state. `work` leaves
 * the draft as it was when there's nothing to change.
 */
export async function updateRun<Result>(
  engine: Engine,
  runId: string,
  work: (draft: Draft) => Promise<Result>
): Promise<Result> {
  for (let attempt = 1; ; attempt += 1) {
    const run = (await findRun(engine.db, runId)) ?? notFound("run")
    const draft = newDraft(engine, await loadAround(engine.db, run), { by: partyOfAuthor(engine.author) })
    const result = await withAppErrors(async () => work(draft))
    if (draft.entries.length === 0) {
      return result
    }
    try {
      await save(draft)
      return result
    } catch (error) {
      const now = await findRun(engine.db, runId)
      if (now && now.lastNumber === run.lastNumber) {
        throw error
      }
      if (attempt >= maxAttempts) {
        throw new WorkflowsError("CONFLICT", "Too many people changed this at once. Try again.", { cause: error })
      }
    }
  }
}
