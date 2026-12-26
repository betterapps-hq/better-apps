import type { FeatureSchema } from "better-apps"
import type { Flow, Person } from "./flow.js"
import type { Progress } from "./moveRun.js"

export const flowModel = "workflow"
export const runModel = "workflowRun"
export const stepModel = "workflowStep"
export const assignmentModel = "workflowAssignment"
export const responseModel = "workflowResponse"
export const logModel = "workflowLog"

export const runStates = ["running", "approved", "rejected", "cancelled", "lapsed"] as const
/** Where a run is: waiting at a step, or how it ended. */
export type RunState = (typeof runStates)[number]

export const stepStates = [
  "open",
  "approved",
  "rejected",
  "changesRequested",
  "overdue",
  "passedOver",
  "cancelled"
] as const
/** Whether a step is open, was passed over, or how it ended. */
export type StepState = (typeof stepStates)[number]

export const decisions = ["approve", "reject", "changes", "abstain"] as const
/** What someone said about a step. */
export type Decision = (typeof decisions)[number]

/** Why a run needs an admin: nobody to ask, code of the app's that failed, or too many steps. */
export type BlockedBy =
  | {
      /** The keys of the step's requirements that nobody can meet. */
      requirements: string[]
    }
  | {
      /** The condition that failed. */
      condition: string
    }
  | {
      /** The group that couldn't be looked up. */
      group: string
    }
  | {
      /** The app's own deadline failed. */
      dueAt: true
    }
  | {
      /** The identity provider failed. */
      identity: true
    }
  | {
      /** The run has gone through more steps than a run can. */
      limit: true
    }

/** How a vote went. */
export type VoteTotals = {
  /** The key of the requirement that asked for the vote. */
  requirement: string
  /** How many approved. */
  approved: number
  /** How many rejected. */
  rejected: number
  /** How many counted neither for nor against. */
  abstained: number
}

/** A flow as a run keeps it, without its `data` schema. */
export type Definition = Omit<Flow, "data">

/** A flow an organization made. */
export type FlowRow = {
  id: string
  /** The organization it belongs to, or `""` when the app has none. */
  orgId: string
  key: string
  name: string
  subjectTypes: string[]
  /** Everything else about the flow. */
  definition: Omit<Definition, "name">
  enabled: boolean
  version: number
}

export type RunRow = {
  id: string
  /** The organization that owns the record, or `""` when the app has none. */
  orgId: string
  subjectType: string
  subjectId: string
  /** The part of the record it's for, or `""` for the whole record. */
  spot: string
  anchorKind: string | null
  anchor: unknown
  anchorVersion: string | null
  flow: string
  /** The version of an organization's flow it started with, or `null` for a flow in code. */
  flowVersion: number | null
  definition: Definition
  state: RunState
  stepId: string | null
  blocked: boolean
  blockedBy: BlockedBy | null
  version: string | null
  title: string | null
  data: Record<string, unknown> | null
  /** The `data` as it was given, before the flow's schema had it, for a renewal to start from. */
  givenData: Record<string, unknown> | null
  approvers: Record<string, Person[]>
  batch: string | null
  starterUserId: string | null
  starterPersonId: string | null
  starterName: string | null
  starterEmail: string | null
  /** Whether they've been removed since, so no step asks them again. */
  starterLeft: boolean
  /** How often someone was taken out of it after it ended, so two people who leave at once don't undo each other. */
  removals: number
  /** A hash of the organization, record, spot and flow while the run is open. Unique, so there's only one. */
  activeKey: string | null
  /** The same hash while it's the newest run. Unique, so runs are numbered one after another. */
  latestKey: string | null
  /** Its place among the runs for that record, spot and flow. */
  number: number
  /** The number of its last history row. */
  lastNumber: number
  progress: Progress
  startedAt: Date
  decidedAt: Date | null
  validUntil: Date | null
}

export type StepRow = {
  id: string
  runId: string
  key: string
  /** Its place in the run, counting the steps passed over. */
  number: number
  state: StepState
  /** The keys of the requirements that applied when it opened. */
  asked: string[]
  /** The step or end it led to, once the run has moved. */
  ledTo: string | null
  /** The response that ended it, when one did. */
  responseId: string | null
  votes: VoteTotals[] | null
  /** `null` without a deadline, and while there's nobody to ask. */
  dueAt: Date | null
  openedAt: Date
  endedAt: Date | null
}

export type AssignmentRow = {
  id: string
  runId: string
  stepId: string
  orgId: string
  /** The key of the requirement that asks. */
  requirement: string
  userId: string | null
  role: string | null
  personId: string | null
  personName: string | null
  personEmail: string | null
  check: string | null
  /** All it takes to respond for a check, so it's never in an event or a read. */
  code: string | null
  /** Whether it's still waiting. A role's stays open until its step ends. */
  open: boolean
  /** The step's deadline, or a date far ahead without one, so an inbox can be sorted by it. */
  dueBy: Date
}

export type ResponseRow = {
  id: string
  runId: string
  stepId: string
  orgId: string
  userId: string | null
  personId: string | null
  personName: string | null
  personEmail: string | null
  check: string | null
  decision: Decision
  note: string | null
  data: Record<string, unknown> | null
  /** Whether it's a vote in a closed vote, so nothing may say whose it is. */
  private: boolean
  /**
   * A hash of what was sent, before any hook changed it, so the same response again is known. It's never in an event or
   * a read, since a short note could be guessed from it.
   */
  sentHash: string | null
  createdAt: Date
  retractedAt: Date | null
}

/** What can happen to a run, as its history says it. */
export type HistoryType =
  | "run.started"
  | "run.updated"
  | "run.moved"
  | "run.blocked"
  | "run.unblocked"
  | "run.approved"
  | "run.rejected"
  | "run.cancelled"
  | "run.lapsing"
  | "run.lapsed"
  | "run.extended"
  | "step.opened"
  | "step.passedOver"
  | "step.ended"
  | "step.overridden"
  | "step.dueSoon"
  | "step.overdue"
  | "response.recorded"
  | "response.retracted"
  | "assignment.added"
  | "assignment.removed"
  | "assignment.reminded"
  | "person.removed"

/** What a history row says besides who and when. */
export type LogDetails = {
  /** How a run started: the run it renews, when it does. */
  renews?: string
  /** How a step ended. */
  state?: StepState
  /** The step a run went to, or `approved` or `rejected` when it ended there. */
  to?: string
  /** The totals of a step's votes. */
  votes?: VoteTotals[]
  /** The key of the requirement someone was added to or removed from. */
  requirement?: string
  /** What an admin decided a step was. */
  decision?: Decision
  /** The version the record has now. */
  version?: string | null
  /** What was new about the record: its version, title or data. */
  changed?: ("version" | "title" | "data")[]
  /** Whether everyone is asked again. */
  wentBack?: boolean
  /** The deadline a reminder was about. */
  dueAt?: string
  /** Which reminder it was: 0 comes before the deadline, and later ones once it has passed. */
  reminder?: number
  /** When an approval ends. */
  validUntil?: string
  /** Why an admin did it, in their own words. */
  note?: string | null
  /** Why it needs an admin, for admins. */
  blockedBy?: BlockedBy
}

export type LogRow = {
  id: string
  runId: string
  orgId: string
  number: number
  type: HistoryType
  stepId: string | null
  responseId: string | null
  /** Who did it. All empty for the app itself, and in a closed vote. */
  userId: string | null
  personId: string | null
  personName: string | null
  /** Who it's about, such as someone an admin added. */
  aboutUserId: string | null
  aboutPersonId: string | null
  aboutName: string | null
  details: LogDetails
  /** Whether it says what someone did in a closed vote. */
  private: boolean
  /** The event that made the change, so a second delivery can tell. */
  eventId: string | null
  createdAt: Date
}

const optionalString = { type: "string", required: false } as const
const optionalDate = { type: "date", required: false } as const
const optionalJson = { type: "json", required: false } as const
const ofRun = { type: "string", references: { model: runModel, field: "id", onDelete: "cascade" } } as const
const ofStep = { type: "string", references: { model: stepModel, field: "id", onDelete: "cascade" } } as const

/** The tables workflows store. Removing a run removes everything under it. */
export const workflowsSchema: FeatureSchema = {
  [flowModel]: {
    fields: {
      orgId: { type: "string", defaultValue: "" },
      key: { type: "string" },
      name: { type: "string" },
      subjectTypes: { type: "string[]" },
      definition: { type: "json" },
      enabled: { type: "boolean", defaultValue: true },
      version: { type: "number" }
    },
    indexes: [{ fields: ["orgId", "key"], name: "workflow_by_key", unique: true }]
  },
  [runModel]: {
    fields: {
      orgId: { type: "string", defaultValue: "" },
      subjectType: { type: "string" },
      subjectId: { type: "string" },
      spot: { type: "string", defaultValue: "" },
      anchorKind: optionalString,
      anchor: optionalJson,
      anchorVersion: optionalString,
      flow: { type: "string" },
      flowVersion: { type: "number", required: false },
      definition: { type: "json" },
      state: { type: runStates, defaultValue: "running" },
      stepId: optionalString,
      blocked: { type: "boolean", defaultValue: false },
      blockedBy: optionalJson,
      version: optionalString,
      title: optionalString,
      data: optionalJson,
      givenData: optionalJson,
      approvers: { type: "json" },
      batch: optionalString,
      starterUserId: optionalString,
      starterPersonId: optionalString,
      starterName: optionalString,
      starterEmail: optionalString,
      starterLeft: { type: "boolean", defaultValue: false },
      removals: { type: "number", defaultValue: 0 },
      activeKey: { type: "string", required: false, unique: true },
      latestKey: { type: "string", required: false, unique: true },
      number: { type: "number" },
      lastNumber: { type: "number" },
      progress: { type: "json" },
      startedAt: { type: "date" },
      decidedAt: optionalDate,
      validUntil: optionalDate
    },
    indexes: [
      { fields: ["subjectType", "subjectId", "flow", "number"], name: "workflow_run_by_record" },
      { fields: ["orgId", "state", "blocked", "startedAt"], name: "workflow_run_by_org" }
    ]
  },
  [stepModel]: {
    fields: {
      runId: ofRun,
      key: { type: "string" },
      number: { type: "number" },
      state: { type: stepStates },
      asked: { type: "string[]" },
      ledTo: optionalString,
      responseId: optionalString,
      votes: optionalJson,
      dueAt: optionalDate,
      openedAt: { type: "date" },
      endedAt: optionalDate
    },
    indexes: [{ fields: ["runId", "number"], name: "workflow_step_by_number", unique: true }]
  },
  [assignmentModel]: {
    fields: {
      runId: ofRun,
      stepId: ofStep,
      orgId: { type: "string", defaultValue: "" },
      requirement: { type: "string" },
      userId: optionalString,
      role: optionalString,
      personId: optionalString,
      personName: optionalString,
      personEmail: optionalString,
      check: optionalString,
      code: { type: "string", required: false, unique: true },
      open: { type: "boolean", defaultValue: true },
      dueBy: { type: "date" }
    },
    indexes: [
      { fields: ["stepId"], name: "workflow_assignment_by_step" },
      { fields: ["runId"], name: "workflow_assignment_by_run" },
      { fields: ["userId", "open", "dueBy"], name: "workflow_assignment_by_user" },
      { fields: ["personId", "open", "dueBy"], name: "workflow_assignment_by_person" },
      { fields: ["orgId", "role", "open", "dueBy"], name: "workflow_assignment_by_role" },
      { fields: ["check", "open", "dueBy"], name: "workflow_assignment_by_check" }
    ]
  },
  [responseModel]: {
    fields: {
      runId: ofRun,
      stepId: ofStep,
      orgId: { type: "string", defaultValue: "" },
      userId: optionalString,
      personId: optionalString,
      personName: optionalString,
      personEmail: optionalString,
      check: optionalString,
      decision: { type: decisions },
      note: optionalString,
      data: optionalJson,
      private: { type: "boolean", defaultValue: false },
      sentHash: optionalString,
      createdAt: { type: "date" },
      retractedAt: optionalDate
    },
    indexes: [
      { fields: ["runId"], name: "workflow_response_by_run" },
      { fields: ["userId"], name: "workflow_response_by_user" },
      { fields: ["personId"], name: "workflow_response_by_person" }
    ]
  },
  [logModel]: {
    fields: {
      runId: ofRun,
      orgId: { type: "string", defaultValue: "" },
      number: { type: "number" },
      type: { type: "string" },
      stepId: optionalString,
      responseId: optionalString,
      userId: optionalString,
      personId: optionalString,
      personName: optionalString,
      aboutUserId: optionalString,
      aboutPersonId: optionalString,
      aboutName: optionalString,
      details: { type: "json" },
      private: { type: "boolean", defaultValue: false },
      eventId: optionalString,
      createdAt: { type: "date" }
    },
    indexes: [
      { fields: ["runId", "number"], name: "workflow_log_by_number", unique: true },
      { fields: ["orgId", "createdAt"], name: "workflow_log_by_org" }
    ]
  }
}
