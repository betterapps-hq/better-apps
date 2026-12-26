// What the browser's store holds: every read under its input, and what a write changes about each.
import type { Serialized } from "better-apps/client"
import type { HistoryEntry } from "./history.js"
import { sortedJson } from "./json.js"
import type { OneOfMany } from "./oneOfMany.js"
import type { FlowRef, PreviewInput, RecordInput, RunInput } from "./options.js"
import type { OrganizationEntry, OrganizationHistoryInput } from "./organizationHistory.js"
import type { OrganizationFlow, OrganizationFlowSummary } from "./orgFlows.js"
import type { FlowPreview } from "./preview.js"
import type { ListCheckRunsInput, ListInput, RunStatus, StatusInput } from "./readRuns.js"
import type { RunAndViewer, RunResponse, RunStep, WorkflowRun } from "./viewRuns.js"

/** The part of a longer list that's loaded. */
export type Loaded<Item> = {
  items: Item[]
  /** The cursor for the next page, or `null` when it's all here. */
  cursor: string | null
}

type LatestInput = RecordInput & { flow: string }

/** What each read takes, and what the store holds of its answer. */
export type Reads = {
  get: { input: RunInput; data: RunAndViewer }
  getLatest: { input: LatestInput; data: RunAndViewer<WorkflowRun | null> }
  list: { input: Omit<ListInput, "cursor" | "limit" | "orgId">; data: Loaded<RunAndViewer> }
  listCheckRuns: { input: Pick<ListCheckRunsInput, "check">; data: Loaded<RunAndViewer> }
  inbox: { input: undefined; data: Loaded<RunAndViewer> }
  inboxCount: { input: undefined; data: number }
  history: { input: RunInput; data: Loaded<HistoryEntry> }
  /** `null` for a record the caller can't see. */
  status: { input: StatusInput; data: RunStatus | null }
  preview: { input: PreviewInput; data: FlowPreview }
  listFlows: { input: undefined; data: OrganizationFlowSummary[] }
  getFlow: { input: Pick<FlowRef, "flow">; data: OrganizationFlow }
  organizationHistory: { input: Pick<OrganizationHistoryInput, "from" | "to">; data: Loaded<OrganizationEntry> }
}

export type ReadName = keyof Reads

/** The reads that come a page at a time. */
export type PagedName = "list" | "listCheckRuns" | "inbox" | "history" | "organizationHistory"

/** A read by name, with its input. */
export type ReadRef<Name extends ReadName = ReadName> = {
  [Each in Name]: { name: Each; input: Reads[Each]["input"] }
}[Name]

/** Keys a read in the store. The same input always has the same key. */
export function readKey<Name extends ReadName>(name: Name, input: Reads[Name]["input"]): string {
  return sortedJson({ name, input })
}

/** The read a key stands for. */
export function refOf(key: string): ReadRef {
  return JSON.parse(key) as ReadRef
}

const toDate = (value: string | null) => (value === null ? null : new Date(value))

function reviveResponse(response: Serialized<RunResponse>): RunResponse {
  return { ...response, createdAt: new Date(response.createdAt) }
}

function reviveStep(step: Serialized<RunStep>): RunStep {
  return {
    ...step,
    openedAt: new Date(step.openedAt),
    endedAt: toDate(step.endedAt),
    dueAt: toDate(step.dueAt),
    responses: step.responses.map(reviveResponse)
  }
}

function reviveRun(run: Serialized<WorkflowRun>): WorkflowRun {
  return {
    ...run,
    step: run.step && reviveStep(run.step),
    steps: run.steps.map(reviveStep),
    startedAt: new Date(run.startedAt),
    decidedAt: toDate(run.decidedAt),
    validUntil: toDate(run.validUntil)
  }
}

function reviveViewer(viewer: Serialized<RunAndViewer["viewer"]>): RunAndViewer["viewer"] {
  return { ...viewer, response: viewer.response && reviveResponse(viewer.response) }
}

/** A run that came as JSON, with its dates as `Date`s again. */
export function reviveView({ run, viewer }: Serialized<RunAndViewer>): RunAndViewer {
  return { run: reviveRun(run), viewer: reviveViewer(viewer) }
}

function reviveViews({ items, cursor }: Serialized<Loaded<RunAndViewer>>): Loaded<RunAndViewer> {
  return { items: items.map(reviveView), cursor }
}

/** One call of many that came as JSON. */
export function reviveResult(result: Serialized<OneOfMany<RunAndViewer>>): OneOfMany<RunAndViewer> {
  return result.ok ? { ok: true, ...reviveView(result) } : result
}

function reviveEntry(entry: Serialized<HistoryEntry>): HistoryEntry {
  return {
    ...entry,
    response: entry.response && reviveResponse(entry.response),
    createdAt: new Date(entry.createdAt)
  }
}

/** An organization's flow that came as JSON, which has nothing in it that JSON can't carry. */
export function reviveFlow(flow: Serialized<OrganizationFlow>): OrganizationFlow {
  return flow as OrganizationFlow
}

/** Turns what came as JSON back into what the store holds. */
export const revive: { [Name in ReadName]: (data: Serialized<Reads[Name]["data"]>) => Reads[Name]["data"] } = {
  get: reviveView,
  getLatest: ({ run, viewer }) => ({ run: run && reviveRun(run), viewer: reviveViewer(viewer) }),
  list: reviveViews,
  listCheckRuns: reviveViews,
  inbox: reviveViews,
  inboxCount: (count) => count,
  history: ({ items, cursor }) => ({ items: items.map(reviveEntry), cursor }),
  status: (status) => status,
  preview: ({ steps, state }) => ({ steps: steps.map((step) => ({ ...step, dueAt: toDate(step.dueAt) })), state }),
  listFlows: (flows) => flows,
  getFlow: reviveFlow,
  organizationHistory: ({ items, cursor }) => ({
    items: items.map((entry) => ({ ...reviveEntry(entry), run: entry.run })),
    cursor
  })
}

type Subject = Pick<RecordInput, "subjectType" | "subjectId">

const isSameRecord = (a: Subject, b: Subject) => a.subjectType === b.subjectType && a.subjectId === b.subjectId

/** Whether a run is one that a record and flow's own read is about. */
function isRunOf(run: WorkflowRun, target: RecordInput & { flow: string }): boolean {
  return isSameRecord(run, target) && (run.spot ?? undefined) === target.spot && run.flow === target.flow
}

/** The runs in what a read holds, when it's a list of them. */
export function runsIn({ name }: ReadRef, data: unknown): readonly RunAndViewer[] {
  return name === "list" || name === "listCheckRuns" || name === "inbox" ? (data as Loaded<RunAndViewer>).items : []
}

/** What a list says of the run that a read of its own is about, or `undefined` for a read of anything else. */
export function findRun(ref: ReadRef, list: ReadRef, runs: readonly RunAndViewer[]): RunAndViewer | undefined {
  if (ref.name === "get") {
    return runs.find(({ run }) => run.id === ref.input.runId)
  }
  if (ref.name !== "getLatest") {
    return undefined
  }
  // An open run is always its record's latest.
  const hasLatest = list.name === "list" && list.input.latest === true
  return runs.find(({ run }) => isRunOf(run, ref.input) && (hasLatest || run.state === "running"))
}

/** Whether what a read of one run holds says the same as a list does. */
export function isSameView(held: unknown, { run, viewer }: RunAndViewer): boolean {
  const own = held as Reads["getLatest"]["data"] | null | undefined
  return JSON.stringify([own?.run, own?.viewer]) === JSON.stringify([run, viewer])
}

/** What a write did to a read: its new data, or whether it may be out of date now. `null` when it's as it was. */
export type Effect<Name extends ReadName> = { data: Reads[Name]["data"] | null; stale: boolean } | null

function effectOnLatest(
  { input, data }: { input: LatestInput; data: Reads["getLatest"]["data"] | null },
  view: RunAndViewer
) {
  const { run } = view
  if (!isRunOf(run, input)) {
    return null
  }
  const shown = data?.run
  // An open run is always the latest, even when another started at the same moment.
  if (run.state === "running" || shown?.id === run.id) {
    return { data: view, stale: false }
  }
  // A write can be about an older run than the latest, such as extending an approval while a new run is open.
  if (data === null) {
    return { data: view, stale: true }
  }
  return !shown || shown.startedAt < run.startedAt ? { data: view, stale: false } : { data, stale: true }
}

function effectOnItems(data: Loaded<RunAndViewer> | null, view: RunAndViewer) {
  return {
    data: data && { ...data, items: data.items.map((item) => (item.run.id === view.run.id ? view : item)) },
    stale: true
  }
}

/** Works out what a write that returned `view` did to a read. A write's answer is all a `get` would return. */
export const effectOf: {
  [Name in ReadName]: (
    read: { input: Reads[Name]["input"]; data: Reads[Name]["data"] | null },
    view: RunAndViewer
  ) => Effect<Name>
} = {
  get: ({ input }, view) => (input.runId === view.run.id ? { data: view, stale: false } : null),
  getLatest: effectOnLatest,
  list: ({ input: { subjectType, subjectId }, data }, view) =>
    subjectType === undefined || subjectId === undefined || isSameRecord(view.run, { subjectType, subjectId })
      ? effectOnItems(data, view)
      : null,
  listCheckRuns: ({ data }, view) => effectOnItems(data, view),
  inbox: ({ data }, view) => effectOnItems(data, view),
  inboxCount: ({ data }) => ({ data, stale: true }),
  history: ({ input, data }, { run }) => (input.runId === run.id ? { data, stale: true } : null),
  status: ({ input, data }, { run }) => (isRunOf(run, input) ? { data, stale: true } : null),
  preview: () => null,
  listFlows: () => null,
  getFlow: () => null,
  organizationHistory: ({ data }) => ({ data, stale: true })
}
