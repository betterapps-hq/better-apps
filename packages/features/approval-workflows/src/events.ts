import { defineEvent } from "better-apps"
import type { EventPerson } from "./people.js"
import type { BlockedBy, Decision, RunState, StepState, VoteTotals } from "./schema.js"

/** The run an event is about, as the change left it. */
export type EventRun = {
  id: string
  orgId: string | null
  subjectType: string
  subjectId: string
  /** The part of the record it's for, or `null` for the whole record. */
  spot: string | null
  flow: string
  state: RunState
  version: string | null
  batch: string | null
}

/** The step an event is about. Dates are ISO strings, as events are kept as JSON. */
export type EventStep = {
  id: string
  key: string
  name: string
  state: StepState
  dueAt: string | null
}

/** What someone, or a check, said about a step. */
export type EventResponse = {
  id: string
  /** `null` for a check. */
  person: EventPerson | null
  check: string | null
  decision: Decision
  note: string | null
  data: Record<string, unknown> | null
}

/**
 * How a run ended: the step it was at, the totals of that step's votes, and the response that led there, except in a
 * closed vote.
 */
export type RunEndedData = {
  run: EventRun
  step: EventStep | null
  response: EventResponse | null
  votes: VoteTotals[]
}

export type ResponseEventData = { run: EventRun; step: EventStep; response: EventResponse }

/** What each event carries, by type. */
export type WorkflowsEventData = {
  "run.started": { run: EventRun; starter: EventPerson | null }
  "run.approved": RunEndedData
  "run.rejected": RunEndedData
  "run.cancelled": RunEndedData
  /** A run that needs an admin, and why. */
  "run.blocked": { run: EventRun; step: EventStep | null; blockedBy: BlockedBy }
  /** A step that opened, with the people, roles and checks it's waiting on. */
  "step.opened": {
    run: EventRun
    step: EventStep & { people: EventPerson[]; roles: string[]; checks: string[] }
  }
  /** How a step ended, where that led once it's known, and the totals of its votes. */
  "step.ended": { run: EventRun; step: EventStep; to: string | null; votes: VoteTotals[] }
  "response.recorded": ResponseEventData
  "response.retracted": ResponseEventData
  /** For workflows themselves: works out where a decided step leads, after the app's code failed. */
  "run.check": { runId: string; stepId: string; isLast: boolean }
}

export type WorkflowsEventType = keyof WorkflowsEventData

/** The events workflows emit. */
export const workflowsEvents = {
  "run.started": defineEvent<WorkflowsEventData["run.started"]>(),
  "run.approved": defineEvent<WorkflowsEventData["run.approved"]>(),
  "run.rejected": defineEvent<WorkflowsEventData["run.rejected"]>(),
  "run.cancelled": defineEvent<WorkflowsEventData["run.cancelled"]>(),
  "run.blocked": defineEvent<WorkflowsEventData["run.blocked"]>(),
  "step.opened": defineEvent<WorkflowsEventData["step.opened"]>(),
  "step.ended": defineEvent<WorkflowsEventData["step.ended"]>(),
  "response.recorded": defineEvent<WorkflowsEventData["response.recorded"]>(),
  "response.retracted": defineEvent<WorkflowsEventData["response.retracted"]>(),
  "run.check": defineEvent<WorkflowsEventData["run.check"]>()
}
