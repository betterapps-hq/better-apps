// React hooks over the workflows store, with no UI: apps bring their own buttons, badges and lists.
import { useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { BetterAppsClientError } from "better-apps/client"
import { useCallback, useEffect, useMemo, useState } from "react"
import type { AnyRun, AppWorkflowsOptions, FlowRun, FlowRunAndViewer, OrganizationFlowRun } from "./appTypes.js"
import {
  createWorkflowsClient,
  type Loaded,
  type PagedName,
  type Read,
  type ReadName,
  type Reads,
  type WorkflowsClient,
  type WriteName,
  type Writes
} from "./client.js"
import type { HistoryEntry } from "./history.js"
import { flowOfHook, type HookNameOf, type sharedHooks } from "./hookNames.js"
import type { OneOfMany } from "./oneOfMany.js"
import type {
  CancelInput,
  CheckKeyOf,
  CreateFlowInput,
  CreateFlowInputOf,
  ExtendInput,
  FlowKeyOf,
  OrgSubjectTypeOf,
  OverrideInput,
  OverrideInputOf,
  OwnStartInputOf,
  PreviewInputOf,
  ReassignInput,
  RemoveFlowInput,
  RunFlowKeyOf,
  StartInput,
  StartInputOf,
  SubjectTypeOf,
  UpdateFlowInput,
  UpdateFlowInputOf,
  WorkflowsOptions
} from "./options.js"
import type { OrganizationEntry, OrganizationHistoryInput } from "./organizationHistory.js"
import type { OrganizationFlow, OrganizationFlowSummary } from "./orgFlows.js"
import type { FlowPreview } from "./preview.js"
import type { RunStatus } from "./readRuns.js"
import { readKey } from "./reads.js"
import type { RunAndViewer, RunViewer } from "./viewRuns.js"

export type {
  AnyRun,
  AppWorkflowsOptions,
  FlowRun,
  FlowRunAndViewer,
  FlowStep,
  OrganizationFlowRun
} from "./appTypes.js"
export * from "./client.js"

/** Where a read stands. */
export type ReadResult = {
  /** `ready` once there's something to show, including while it's read again. `idle` when there's nothing to read. */
  state: "idle" | "loading" | "ready" | "error"
  /** Why the latest read failed. What was read before it stays, unless the server refused to show it. */
  error: Error | null
  /** Reads it again, such as when a live update says something changed. A failure is in `error`. */
  refresh(): Promise<void>
}

/** Where a hook's own writes stand. */
export type WriteResult = {
  /** Why this hook's latest write was refused, until its next one. */
  writeError: Error | null
}

/** A list that loads a page at a time. */
export type PagedResult = ReadResult & {
  hasMore: boolean
  /** Loads the next page. A failure is in `error`. */
  loadMore(): Promise<void>
}

/** A record, or one part of it. A run has these too, so it can be passed as it is. */
export type RecordTarget<SubjectType extends string = string> = {
  subjectType: SubjectType
  subjectId: string
  spot?: string | null | undefined
}

/** What someone says with a response. */
export type Said = { note?: string | undefined; data?: Record<string, unknown> | undefined }

// Only server code can say who a run is for, or when its approval ends.
type ServerOnly = "starter" | "validUntil"

/** What starting one flow takes, besides its record. */
export type FlowStartInput<Options extends WorkflowsOptions, Key extends FlowKeyOf<Options>> =
  OwnStartInputOf<Options, Key> extends infer Start
    ? Start extends unknown
      ? Omit<Start, "subjectType" | "subjectId" | "spot" | "flow" | ServerOnly>
      : never
    : never

/** One of the runs `startMany` starts on a record. */
export type SpotStartInput<Options extends WorkflowsOptions> =
  StartInputOf<Options> extends infer Start
    ? Start extends unknown
      ? Omit<Start, "subjectType" | "subjectId" | ServerOnly>
      : never
    : never

type StartArgs<Input> = Record<never, never> extends Input ? [input?: Input] : [input: Input]

/** A flow's latest run on a record. Each write returns the run, or `null` when it was refused. */
type LatestRunResult<Run, StartInputs extends unknown[]> = ReadResult &
  WriteResult & {
    /** The latest run, or `null` when there's none the viewer can see. */
    run: Run | null
    /** What they can do. Nothing, until it has loaded. */
    viewer: RunViewer
    start(...input: StartInputs): Promise<Run | null>
    approve(said?: Said): Promise<Run | null>
    reject(said?: Said): Promise<Run | null>
    requestChanges(said?: Said): Promise<Run | null>
    abstain(said?: Said): Promise<Run | null>
    /** Takes back what they said at the open step. */
    retract(): Promise<Run | null>
    /** Starts a run like an approved one, before its approval runs out or after. */
    renew(): Promise<Run | null>
    cancel(input?: { note?: string | undefined }): Promise<Run | null>
  }

/** One of the app's own flows on a record. */
export type WorkflowResult<Options extends WorkflowsOptions, Key extends FlowKeyOf<Options>> = LatestRunResult<
  FlowRun<Options, Key>,
  StartArgs<FlowStartInput<Options, Key>>
>

/** An organization's flow on a record. Which `approvers` it needs is only known when it starts. */
export type OrganizationWorkflowResult<Options extends WorkflowsOptions> = LatestRunResult<
  OrganizationFlowRun<Options>,
  [input?: Pick<StartInput, "anchor" | "version" | "title" | "data" | "approvers">]
>

export type RunsResult<Options extends WorkflowsOptions> = ReadResult &
  WriteResult & {
    /** The latest run for each spot and flow, the newest first. */
    runs: readonly FlowRunAndViewer<Options>[]
    /** Starts up to 50 runs on the record, and returns how each went in the same order. `null` when the call was refused. */
    startMany(
      starts: readonly SpotStartInput<Options>[]
    ): Promise<{ batch: string; results: OneOfMany<FlowRunAndViewer<Options>>[] } | null>
  }

export type InboxResult<Options extends WorkflowsOptions> = PagedResult &
  WriteResult & {
    /** What's waiting on the viewer, the soonest deadline first. */
    items: readonly FlowRunAndViewer<Options>[]
    /** How much is waiting, up to 100. */
    count: number
    /** Approves up to 50 steps, and returns how each went. `null` when the call was refused. */
    approveMany(input: {
      stepIds: readonly string[]
      note?: string | undefined
    }): Promise<{ results: ({ stepId: string } & OneOfMany<FlowRunAndViewer<Options>>)[] } | null>
  }

export type ManagedRunsResult<Options extends WorkflowsOptions> = PagedResult &
  WriteResult & {
    runs: readonly FlowRunAndViewer<Options>[]
    /** Asks someone else at an open step, in place of `from` when it's there. */
    reassign(input: ReassignInput): Promise<AnyRun<Options> | null>
    /** Decides an open step whatever its count, or sends on a run that's stuck. */
    override(input: OverrideInputOf<Options>): Promise<AnyRun<Options> | null>
    /** Reminds whoever an open step is waiting on, at most once an hour. */
    remind(input: { stepId: string }): Promise<AnyRun<Options> | null>
    /** Moves the end of an approval that hasn't run out. */
    extend(input: ExtendInput): Promise<AnyRun<Options> | null>
    cancel(input: CancelInput): Promise<AnyRun<Options> | null>
  }

/** The flows of the organization the viewer is acting in. `get`, `create` and `update` return the flow, or `null` when they were refused. */
export type OrganizationFlowsResult<Options extends WorkflowsOptions> = ReadResult & {
  flows: readonly OrganizationFlowSummary[]
  /** Reads a flow with its steps, to edit it. */
  get(flow: string): Promise<OrganizationFlow | null>
  create(input: Omit<CreateFlowInputOf<Options>, "orgId">): Promise<OrganizationFlow | null>
  update(input: Omit<UpdateFlowInputOf<Options>, "orgId">): Promise<OrganizationFlow | null>
  /** Returns whether it's gone, which it also is when someone else has removed it. */
  remove(input: Omit<RemoveFlowInput, "orgId">): Promise<boolean>
  /** Why this hook's latest `get` or write was refused, until its next one. Its `issues` say what's wrong with a flow. */
  writeError: Error | null
}

/** Which of an organization's runs to list. `check` can't be narrowed any further. */
export type ManagedRunsFilter<Options extends WorkflowsOptions> =
  | {
      open?: boolean | undefined
      blocked?: boolean | undefined
      flow?: RunFlowKeyOf<Options> | undefined
      check?: undefined
    }
  | { check: CheckKeyOf<Options>; open?: undefined; blocked?: undefined; flow?: undefined }

/** A record, flow and version whose approval to look up. */
export type StatusTarget<Options extends WorkflowsOptions> = RecordTarget<SubjectTypeOf<Options>> & {
  flow: RunFlowKeyOf<Options>
  /** What must be approved. Needed when the record's runs have one. */
  version?: string | null | undefined
}

/** Takes any of the app's own flows, and an organization's for the records that can have one. */
type UseWorkflow<Options extends WorkflowsOptions> = (<Key extends FlowKeyOf<Options>>(
  target: RecordTarget<SubjectTypeOf<Options>> & { flow: Key }
) => WorkflowResult<Options, Key>) &
  ([OrgSubjectTypeOf<Options>] extends [never]
    ? unknown
    : (target: RecordTarget<OrgSubjectTypeOf<Options>> & { flow: string }) => OrganizationWorkflowResult<Options>)

type SharedHooks<Options extends WorkflowsOptions> = {
  /** Any flow's latest run on a record, with what the viewer can do about it. */
  useWorkflow: UseWorkflow<Options>
  /** A record's latest run for each spot and flow. */
  useRuns(record: RecordTarget<SubjectTypeOf<Options>>): RunsResult<Options>
  /** What's waiting on the signed-in person. */
  useWorkflowInbox(): InboxResult<Options>
  /** How much is waiting on the signed-in person, up to 100, for a badge. */
  useWorkflowInboxCount(): ReadResult & { count: number }
  /** Everything that happened to a run, the latest first. `null` for none yet. */
  useRunHistory(run: { id: string } | null): PagedResult & { entries: readonly HistoryEntry[] }
  /** Whether a record is approved. One the viewer can't see isn't, and has no `latest`. */
  useRunStatus(target: StatusTarget<Options>): ReadResult & RunStatus
  /** The same for a list, in order. `null` for a record the viewer can't see, or that hasn't loaded. */
  useRunStatuses(targets: readonly StatusTarget<Options>[]): ReadResult & { statuses: readonly (RunStatus | null)[] }
  /** The steps a run would go through if it started now. `null` for nothing to preview yet. */
  useFlowPreview(input: PreviewInputOf<Options> | null): ReadResult & { preview: FlowPreview | null }
  /** The runs of the organization the viewer is acting in, for those who can manage them. */
  useManagedRuns(filter?: ManagedRunsFilter<Options>): ManagedRunsResult<Options>
  /** The flows that organization made, for those who can manage it. */
  useOrganizationFlows(): OrganizationFlowsResult<Options>
  /**
   * Everything that has happened to that organization's runs, the latest first. A new time each render would keep it
   * loading, so pass one that stays the same, such as the start of a day.
   */
  useOrganizationHistory(
    between?: Pick<OrganizationHistoryInput, "from" | "to">
  ): PagedResult & { entries: readonly OrganizationEntry[] }
}

type FlowHooks<Options extends WorkflowsOptions> = {
  [Key in FlowKeyOf<Options> as HookNameOf<Key>]: (
    record: RecordTarget<SubjectTypeOf<Options>>
  ) => WorkflowResult<Options, Key>
}

/** The hooks for an app's workflows, with one for each flow, such as `useDesignApproval` for `design-approval`. */
export type WorkflowHooks<App = BetterApp> = SharedHooks<AppWorkflowsOptions<App>> & FlowHooks<AppWorkflowsOptions<App>>

function useWorkflowsClient(): WorkflowsClient {
  return createWorkflowsClient(useBetterApps())
}

const isSameList = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((item, index) => Object.is(item, b[index]))

// Keys are JSON, which has no line breaks of its own.
const splitKeys = (joined: string) => (joined === "" ? [] : joined.split("\n"))

/** Keeps some reads current while they're on screen, and returns what the store holds of each. */
function useReads<Name extends ReadName>(name: Name, inputs: readonly Reads[Name]["input"][]) {
  const workflows = useWorkflowsClient()
  const joined = inputs.map((input) => readKey(name, input)).join("\n")
  const reads = useStore(
    workflows.store,
    (state) => splitKeys(joined).map((key) => state.reads[key] as Read<Reads[Name]["data"]> | undefined),
    isSameList
  )
  useEffect(() => workflows.show(splitKeys(joined)), [workflows, joined])
  // Runs on every change to them, since an effect above this one can outdate a read that this has just begun.
  useEffect(() => {
    if (reads.some((read) => !read || read.stale)) {
      workflows.ensure(splitKeys(joined))
    }
  }, [workflows, joined, reads])
  const refresh = useCallback(async () => workflows.reload(splitKeys(joined)), [workflows, joined])
  return { workflows, key: joined, reads, result: { ...describe(reads), refresh } }
}

/** Where some reads stand together. */
function describe(reads: readonly (Read | undefined)[]): Pick<ReadResult, "state" | "error"> {
  const error = reads.find((read) => read?.error)?.error ?? null
  if (reads.length === 0) {
    return { state: "idle", error }
  }
  if (reads.some((read) => read === undefined || read.state === "loading")) {
    return { state: "loading", error }
  }
  return { state: reads.some((read) => read?.state === "error") ? "error" : "ready", error }
}

function useRead<Name extends ReadName>(name: Name, input: Reads[Name]["input"] | null) {
  const { reads, ...rest } = useReads(name, input === null ? [] : [input])
  return { ...rest, data: reads[0]?.data ?? null }
}

const noItems: never[] = []

function usePages<Name extends PagedName>(name: Name, input: Reads[Name]["input"] | null) {
  const { workflows, key, data, result } = useRead(name, input)
  const loadMore = useCallback(async () => {
    if (key !== "") {
      const ref = JSON.parse(key) as { input: never }
      await workflows.loadMore(name, ref.input).catch(() => undefined)
    }
  }, [workflows, name, key])
  const { items, cursor } = (data ?? { items: noItems, cursor: null }) as Loaded<Reads[Name]["data"]["items"][number]>
  return { key, items, result: { ...result, hasMore: cursor !== null, loadMore } }
}

/** Makes calls, and remembers why the latest was refused for as long as the hook is about the same thing. */
function useWrites(about: string) {
  const workflows = useWorkflowsClient()
  const [refused, setRefused] = useState<{ about: string; error: Error } | null>(null)
  const clear = useCallback(() => setRefused(null), [])
  useEffect(() => workflows.onReset(clear), [workflows, clear])
  const refuse = useCallback(
    (caught: unknown) => {
      // A call that a reset() cancelled was the previous person's, so it isn't reported.
      if (!(caught instanceof BetterAppsClientError && caught.code === "ABORTED")) {
        setRefused({ about, error: caught instanceof Error ? caught : new Error(String(caught)) })
      }
    },
    [about]
  )
  const write = useCallback(
    async <Name extends WriteName>(name: Name, input: unknown): Promise<Writes[Name] | null> => {
      clear()
      try {
        return await workflows.write(name, input as never)
      } catch (caught) {
        refuse(caught)
        return null
      }
    },
    [workflows, refuse, clear]
  )
  return { write, refuse, clear, writeError: refused?.about === about ? refused.error : null }
}

function recordOf({ subjectType, subjectId, spot }: RecordTarget) {
  return { subjectType, subjectId, ...(spot ? { spot } : {}) }
}

/** Who a page showed the viewer they'd respond as. The server refuses the write when that's no longer who they are. */
const authorOf = ({ author }: RunViewer) => (author ? { author } : {})

/** The writes that return one run. */
type RunWriteName = { [Name in WriteName]: Writes[Name] extends RunAndViewer ? Name : never }[WriteName]

const nothing: RunAndViewer<null> = {
  run: null,
  viewer: { author: null, canStart: false, canRespond: false, canManage: false, response: null }
}

type StartFields = Said & { anchor?: unknown; version?: unknown; title?: unknown; approvers?: unknown }

function useWorkflow({ flow, ...record }: RecordTarget & { flow: string }) {
  const { subjectType, subjectId, spot } = recordOf(record)
  const { key, data, result } = useRead("getLatest", { ...recordOf(record), flow })
  const { write, refuse, writeError } = useWrites(key)
  const view = data ?? nothing
  const writes = useMemo(() => {
    const { run, viewer } = view
    const send = async (name: RunWriteName, input: unknown) => (await write(name, input))?.run ?? null
    // Each names what the page showed, so nobody responds to a step that opened after they last looked.
    const atStep = async (name: "approve" | "reject" | "requestChanges" | "abstain" | "retract", said: Said = {}) => {
      if (!run?.step) {
        const code = run && run.state !== "running" ? "CLOSED" : "CONFLICT"
        refuse(new BetterAppsClientError(code, "There's no open step to respond to.", { status: 0 }))
        return null
      }
      return send(name, { stepId: run.step.id, ...authorOf(viewer), ...said })
    }
    const respond = (name: "approve" | "reject" | "requestChanges" | "abstain") => async (said?: Said) =>
      atStep(name, { note: said?.note, data: said?.data })
    const change = async (name: "renew" | "cancel", input: { note?: string | undefined } = {}) => {
      if (!run) {
        refuse(new BetterAppsClientError("NOT_FOUND", "There's no run here yet.", { status: 0 }))
        return null
      }
      return send(name, name === "cancel" ? { runId: run.id, note: input.note } : { runId: run.id })
    }
    return {
      start: async ({ anchor, version, title, data: facts, approvers }: StartFields = {}) =>
        send("start", { subjectType, subjectId, spot, flow, anchor, version, title, data: facts, approvers }),
      approve: respond("approve"),
      reject: respond("reject"),
      requestChanges: respond("requestChanges"),
      abstain: respond("abstain"),
      retract: async () => atStep("retract"),
      renew: async () => change("renew"),
      cancel: async (input?: { note?: string | undefined }) => change("cancel", input)
    }
  }, [write, refuse, view, subjectType, subjectId, spot, flow])
  return { ...view, ...result, ...writes, writeError }
}

function useRuns(record: RecordTarget) {
  const { subjectType, subjectId, spot } = recordOf(record)
  const { key, items, result } = usePages("list", { ...recordOf(record), latest: true })
  const { write, writeError } = useWrites(key)
  const startMany = useCallback(
    async (starts: readonly object[]) =>
      write("startMany", { runs: starts.map((start) => ({ spot, ...start, subjectType, subjectId })) }),
    [write, subjectType, subjectId, spot]
  )
  const { state, error, refresh } = result
  return { runs: items, state, error, refresh, startMany, writeError }
}

function useWorkflowInboxCount() {
  const { data, result } = useRead("inboxCount", undefined)
  return { count: data ?? 0, ...result }
}

function useWorkflowInbox() {
  const { key, items, result } = usePages("inbox", undefined)
  const counted = useWorkflowInboxCount()
  const { write, writeError } = useWrites(key)
  const approveMany = useCallback(
    async ({ stepIds, note }: { stepIds: readonly string[]; note?: string | undefined }) => {
      const shown = items.find(({ run }) => run.step && stepIds.includes(run.step.id))
      return write("approveMany", { stepIds, note, ...(shown ? authorOf(shown.viewer) : {}) })
    },
    [write, items]
  )
  const { refresh: refreshItems } = result
  const { refresh: refreshCount } = counted
  const refresh = useCallback(async () => {
    await Promise.all([refreshItems(), refreshCount()])
  }, [refreshItems, refreshCount])
  return {
    items,
    count: counted.count,
    ...result,
    error: result.error ?? counted.error,
    refresh,
    approveMany,
    writeError
  }
}

function useRunHistory(run: { id: string } | null) {
  const { items, result } = usePages("history", run && { runId: run.id })
  return { entries: items, ...result }
}

const versioned = ({
  flow,
  version,
  ...record
}: RecordTarget & { flow: string; version?: string | null | undefined }) => ({
  ...recordOf(record),
  flow,
  ...(version ? { version } : {})
})

function useRunStatus(target: RecordTarget & { flow: string; version?: string | null | undefined }) {
  const { data, result } = useRead("status", versioned(target))
  return { approved: data?.approved ?? false, latest: data?.latest ?? null, ...result }
}

function useRunStatuses(targets: readonly (RecordTarget & { flow: string; version?: string | null | undefined })[]) {
  const { reads, result } = useReads("status", targets.map(versioned))
  return { statuses: reads.map((read) => read?.data ?? null), ...result }
}

function useFlowPreview(input: Reads["preview"]["input"] | null) {
  const { data, result } = useRead("preview", input)
  return { preview: data, ...result }
}

type ManagedFilter = Pick<Reads["list"]["input"], "open" | "blocked" | "flow"> & { check?: string | undefined }

function useManagedRuns({ open, blocked, flow, check }: ManagedFilter = {}) {
  const { key, items, result } = usePages<"list" | "listCheckRuns">(
    check === undefined ? "list" : "listCheckRuns",
    check === undefined ? { open, blocked, flow } : { check }
  )
  const { write, writeError } = useWrites(key)
  const writes = useMemo(() => {
    const send = async (name: RunWriteName, input: unknown) => (await write(name, input))?.run ?? null
    return {
      reassign: async ({ stepId, requirement, from, to }: ReassignInput) =>
        send("reassign", { stepId, requirement, from, to }),
      override: async ({ stepId, decision, to, note }: OverrideInput) =>
        send("override", { stepId, decision, to, note }),
      remind: async ({ stepId }: { stepId: string }) => send("remind", { stepId }),
      extend: async ({ runId, validUntil }: ExtendInput) => send("extend", { runId, validUntil }),
      cancel: async ({ runId, note }: CancelInput) => send("cancel", { runId, note })
    }
  }, [write])
  return { runs: items, ...result, ...writes, writeError }
}

const noFlows: readonly OrganizationFlowSummary[] = []

function useOrganizationFlows() {
  const { workflows, key: about, data, result } = useRead("listFlows", undefined)
  const { write, refuse, clear, writeError } = useWrites(about)
  const calls = useMemo(
    () => ({
      get: async (flow: string) => {
        clear()
        try {
          const input = { flow } as never
          await workflows.load("getFlow", input)
          return workflows.find("getFlow", input)?.data ?? null
        } catch (caught) {
          refuse(caught)
          return null
        }
      },
      create: async ({ key, subjectTypes, definition, enabled }: CreateFlowInput) =>
        write("createFlow", { key, subjectTypes, definition, enabled }),
      update: async ({ flow, ifVersion, subjectTypes, definition, enabled }: UpdateFlowInput) =>
        write("updateFlow", { flow, ifVersion, subjectTypes, definition, enabled }),
      remove: async ({ flow, ifVersion }: RemoveFlowInput) => (await write("removeFlow", { flow, ifVersion })) !== null
    }),
    [workflows, write, refuse, clear]
  )
  return { flows: data ?? noFlows, ...result, ...calls, writeError }
}

function useOrganizationHistory({ from, to }: Pick<OrganizationHistoryInput, "from" | "to"> = {}) {
  const { items, result } = usePages("organizationHistory", { from, to })
  return { entries: items, ...result }
}

const shared = {
  useWorkflow,
  useRuns,
  useWorkflowInbox,
  useWorkflowInboxCount,
  useRunHistory,
  useRunStatus,
  useRunStatuses,
  useFlowPreview,
  useManagedRuns,
  useOrganizationFlows,
  useOrganizationHistory
} satisfies Record<(typeof sharedHooks)[number], unknown>

function flowHook(flow: string) {
  return function useFlow(record: RecordTarget) {
    return useWorkflow({ ...recordOf(record), flow })
  }
}

/**
 * Makes the hooks for an app's workflows. Call it once, outside any component, with `typeof app` for the app's own
 * flows, and export what it returns:
 *
 * `export const { useDesignApproval, useWorkflowInbox } = createWorkflowHooks<typeof app>()`
 *
 * Only the type comes from the app, so nothing from its configuration reaches the page.
 */
export function createWorkflowHooks<App = BetterApp>(): WorkflowHooks<App> {
  const hooks = new Map<string, unknown>(Object.entries(shared))
  // A flow's hook is made from its name when it's first asked for, since the page doesn't know which flows there are.
  return new Proxy(
    {},
    {
      get: (_target, name) => {
        if (typeof name !== "string" || !/^use[A-Z]/.test(name)) {
          return undefined
        }
        const hook = hooks.get(name) ?? flowHook(flowOfHook(name))
        hooks.set(name, hook)
        return hook
      }
    }
  ) as WorkflowHooks<App>
}
