import { defineEvent, type SubjectRef } from "better-apps"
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

/** An open step, with the people, roles and checks it's waiting on. */
export type WaitingEventData = {
  run: EventRun
  step: EventStep & { people: EventPerson[]; roles: string[]; checks: string[] }
}

/** When an approval ends, as an ISO string. */
export type ValidityEventData = { run: EventRun; validUntil: string }

/** Someone who was added to an open step, or taken off it, and why: an admin's `reassign`, or because they left. */
export type AssignmentEventData = {
  run: EventRun
  step: EventStep
  /** The key of the requirement that asks them. */
  requirement: string
  person: EventPerson
  reason: "reassigned" | "left"
}

/** An organization's flow, without its steps. */
export type EventFlow = {
  orgId: string | null
  key: string
  name: string
  subjectTypes: string[]
  enabled: boolean
  version: number
}

/** Comments' records that workflows still have to follow, for workflows themselves, and what happened to them. */
export type FollowData = {
  records: SubjectRef[]
  /** Whether they moved to another organization. They were deleted otherwise. */
  moved: boolean
}

/** Who workflows are forgetting, for workflows themselves, and how far they've got. */
export type ForgetData = {
  who: { userId: string } | { personId: string }
  /** The one organization they've left, or `null` for all of them. `""` is an app without any. */
  orgId: string | null
  /** The id that stands for them from now on, to erase them, or `null` to keep their name. */
  erasedId: string | null
  name: string | null
  from: { table: "flow" | "run"; after: string | null }
}

/** What each event carries, by type. */
export type WorkflowsEventData = {
  /** A run that started, and the id of the one it renews, when it does. */
  "run.started": { run: EventRun; starter: EventPerson | null; renews: string | null }
  /**
   * A run whose record changed, and what's new about it. `wentBack` is whether everyone is asked again, from its first
   * step or from the one it was at.
   */
  "run.updated": {
    run: EventRun
    changed: ("version" | "title" | "data")[]
    title: string | null
    data: Record<string, unknown> | null
    wentBack: boolean
  }
  /** `validUntil` is when the approval ends, as an ISO string, or `null` when it lasts. */
  "run.approved": RunEndedData & { validUntil: string | null }
  "run.rejected": RunEndedData
  /** `note` is why, in the words of whoever cancelled it. */
  "run.cancelled": RunEndedData & { note: string | null }
  /** An approval that's running out, has run out or lasts until another date. */
  "run.lapsing": ValidityEventData
  "run.lapsed": ValidityEventData
  "run.extended": ValidityEventData
  /** A run that needs an admin, and why. */
  "run.blocked": { run: EventRun; step: EventStep | null; blockedBy: BlockedBy }
  /** A blocked run whose step can be answered again, such as after an admin asked somebody else. */
  "run.unblocked": { run: EventRun; step: EventStep }
  /**
   * A run that's in another organization now, with its record. One that was open was cancelled first, which the
   * organization it came from hears.
   */
  "run.moved": { run: EventRun; fromOrgId: string | null }
  /** A step that opened, with the people, roles and checks it's waiting on. */
  "step.opened": WaitingEventData
  /** A step whose deadline is near, or has passed while it stays open, with who it's still waiting on. */
  "step.dueSoon": WaitingEventData
  "step.overdue": WaitingEventData
  /**
   * An admin decided a step in place of the people who were asked, or sent a run on from one that was stuck. It has what
   * they said: `decision` is `null` for a step that was decided already, and `to` is `null` unless they chose where the
   * run goes.
   */
  "step.overridden": {
    run: EventRun
    step: EventStep
    decision: Exclude<Decision, "abstain"> | null
    to: string | null
    note: string | null
  }
  /** How a step ended, where that led once it's known, and the totals of its votes. */
  "step.ended": { run: EventRun; step: EventStep; to: string | null; votes: VoteTotals[] }
  "response.recorded": ResponseEventData
  "response.retracted": ResponseEventData
  "assignment.added": AssignmentEventData
  "assignment.removed": AssignmentEventData
  /** An admin's reminder, with who the step is still waiting on. */
  "assignment.reminded": WaitingEventData
  /** A run that was removed with its record or organization, so what's attached to it can be too. */
  "run.removed": { run: EventRun }
  "flow.created": { flow: EventFlow }
  "flow.updated": { flow: EventFlow }
  "flow.removed": { flow: EventFlow }
  /** What was removed, once nothing is left to do. `orgId` is there when they only left one organization. */
  "subject.removed": { subjectType: string; subjectId: string }
  "user.removed": { userId: string; orgId?: string | null }
  "person.removed": { id: string; orgId?: string | null }
  "organization.removed": { orgId: string }
  /** For workflows themselves: works out where a decided step leads, after the app's code failed. */
  "run.check": { runId: string; stepId: string; isLast: boolean }
  /** For workflows themselves: a deadline, or a reminder of one. Reminder 0 comes before it, and 1 is the deadline. */
  "step.due": { runId: string; stepId: string; dueAt: string; reminder: number }
  /** For workflows themselves: the end of an approval, or a reminder of it. */
  "run.lapse": { runId: string; validUntil: string; isReminder: boolean }
  /** For workflows themselves: the runs and flows that still name someone who was removed. */
  "person.forget": ForgetData
  /** For workflows themselves: comments' records whose runs still have to go or move with them. */
  "comments.follow": FollowData
}

export type WorkflowsEventType = keyof WorkflowsEventData

/** The events workflows emit. */
export const workflowsEvents = {
  "run.started": defineEvent<WorkflowsEventData["run.started"]>(),
  "run.updated": defineEvent<WorkflowsEventData["run.updated"]>(),
  "run.approved": defineEvent<WorkflowsEventData["run.approved"]>(),
  "run.rejected": defineEvent<WorkflowsEventData["run.rejected"]>(),
  "run.cancelled": defineEvent<WorkflowsEventData["run.cancelled"]>(),
  "run.lapsing": defineEvent<WorkflowsEventData["run.lapsing"]>(),
  "run.lapsed": defineEvent<WorkflowsEventData["run.lapsed"]>(),
  "run.extended": defineEvent<WorkflowsEventData["run.extended"]>(),
  "run.blocked": defineEvent<WorkflowsEventData["run.blocked"]>(),
  "run.unblocked": defineEvent<WorkflowsEventData["run.unblocked"]>(),
  "run.moved": defineEvent<WorkflowsEventData["run.moved"]>(),
  "step.opened": defineEvent<WorkflowsEventData["step.opened"]>(),
  "step.dueSoon": defineEvent<WorkflowsEventData["step.dueSoon"]>(),
  "step.overdue": defineEvent<WorkflowsEventData["step.overdue"]>(),
  "step.overridden": defineEvent<WorkflowsEventData["step.overridden"]>(),
  "step.ended": defineEvent<WorkflowsEventData["step.ended"]>(),
  "response.recorded": defineEvent<WorkflowsEventData["response.recorded"]>(),
  "response.retracted": defineEvent<WorkflowsEventData["response.retracted"]>(),
  "assignment.added": defineEvent<WorkflowsEventData["assignment.added"]>(),
  "assignment.removed": defineEvent<WorkflowsEventData["assignment.removed"]>(),
  "assignment.reminded": defineEvent<WorkflowsEventData["assignment.reminded"]>(),
  "run.removed": defineEvent<WorkflowsEventData["run.removed"]>(),
  "flow.created": defineEvent<WorkflowsEventData["flow.created"]>(),
  "flow.updated": defineEvent<WorkflowsEventData["flow.updated"]>(),
  "flow.removed": defineEvent<WorkflowsEventData["flow.removed"]>(),
  "subject.removed": defineEvent<WorkflowsEventData["subject.removed"]>(),
  "user.removed": defineEvent<WorkflowsEventData["user.removed"]>(),
  "person.removed": defineEvent<WorkflowsEventData["person.removed"]>(),
  "organization.removed": defineEvent<WorkflowsEventData["organization.removed"]>(),
  "run.check": defineEvent<WorkflowsEventData["run.check"]>(),
  "step.due": defineEvent<WorkflowsEventData["step.due"]>(),
  "run.lapse": defineEvent<WorkflowsEventData["run.lapse"]>(),
  "person.forget": defineEvent<WorkflowsEventData["person.forget"]>(),
  "comments.follow": defineEvent<WorkflowsEventData["comments.follow"]>()
}
