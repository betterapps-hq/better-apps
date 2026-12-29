import type { SubjectRef, Where } from "better-apps"
import { identifyCaller, shownAuthorOf } from "./caller.js"
import { rulesFor, type Config } from "./config.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { canUseFlows, requirePossible } from "./findFlow.js"
import { limits } from "./limits.js"
import { findIn, findRun, isDecided, type Context } from "./loadRun.js"
import type { PageInput, RecordInput, RunInput } from "./options.js"
import { canManage, canSeeData, canStart, refuseOrgId, requireViewer, unseen, versionNow } from "./rules.js"
import { assignmentModel, runModel, type AssignmentRow, type RunRow, type RunState } from "./schema.js"
import { findLatest, runKey } from "./startRun.js"
import { notFound } from "./updateRun.js"
import {
  isVisible,
  seeRuns,
  stateNow,
  viewRuns,
  viewSeenRuns,
  type RunAndViewer,
  type RunViewer,
  type WorkflowRun
} from "./viewRuns.js"

/** The viewer of a record with no run they can see. */
async function viewerWithoutRun(
  config: Config,
  context: Context,
  { spot = "", flow, ...ref }: RecordInput & { flow: string },
  orgId: string,
  hasOpenRun: boolean
): Promise<RunViewer> {
  const caller = await identifyCaller(context, ref)
  const { subjectType, subjectId } = ref
  const [isStartable] = await canUseFlows(config, context, [{ orgId, subjectType, flow }])
  return {
    author: await shownAuthorOf(caller, ref),
    canStart:
      isStartable === true && !hasOpenRun && (await canStart(config, context, { subjectType, subjectId, spot, flow })),
    canRespond: false,
    canManage: context.trusted || (await canManage(config, context.actor, orgId)),
    response: null
  }
}

async function orgOf({ subjects, actor }: Context, { subjectType, subjectId }: SubjectRef): Promise<string> {
  return (await subjects.getOrgId({ subjectType, subjectId }, actor)) ?? ""
}

export async function get(config: Config, context: Context, { runId }: RunInput): Promise<RunAndViewer> {
  const run = (await findRun(context.db, runId)) ?? unseen(context)
  const [view] = await viewRuns(config, context, [run])
  return isVisible(view) ? view : unseen(context)
}

/** The newest run of a flow on a record, or what the caller could do without one. */
export async function getLatest(
  config: Config,
  context: Context,
  input: RecordInput & { flow: string }
): Promise<RunAndViewer<WorkflowRun | null>> {
  rulesFor(config, input.subjectType)
  const orgId = await orgOf(context, input)
  const run = await findLatest(context, await runKey(orgId, { ...input, spot: input.spot ?? "" }))
  const [view] = run ? await viewRuns(config, context, [run]) : []
  if (isVisible(view)) {
    return view
  }
  await requireViewer(context, { subjectType: input.subjectType, subjectId: input.subjectId })
  if (!run) {
    requirePossible(config, input)
  }
  return { run: null, viewer: await viewerWithoutRun(config, context, input, orgId, run?.state === "running") }
}

/** Whose runs an admin's list is about, for server code. */
type RunsOrg = {
  /** The organization whose runs to list, for server code. Every organization's, without one. */
  orgId?: string | null | undefined
}

/** The input of `list`: a record, or none for admins and server code. */
export type ListInput<SubjectType extends string = string, FlowKey extends string = string> = PageInput &
  RunsOrg & {
    /** The kind of record, together with `subjectId`. An admin can leave both out for the organization's runs. */
    subjectType?: SubjectType | undefined
    /** The record's id. */
    subjectId?: string | undefined
    /** Only runs for this part of a record, such as `frame:hero`. */
    spot?: string | undefined
    /** Only this flow's runs, by its key. */
    flow?: FlowKey | undefined
    /** Only the newest run for each spot and flow. */
    latest?: boolean | undefined
    /** Only runs that are open, or that aren't. */
    open?: boolean | undefined
    /** Only runs that need an admin, or that don't. */
    blocked?: boolean | undefined
  }

/** The input of `listCheckRuns`. */
export type ListCheckRunsInput<Check extends string = string> = PageInput &
  RunsOrg & {
    /** The check, as the app names it. */
    check: Check
  }

export type RunPage = {
  /**
   * In the order the call says. A page leaves out runs the caller can't see, so it can be short or empty while there's
   * still a `cursor`.
   */
  runs: RunAndViewer[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** Which organization's runs a list without a record is about, or `undefined` for every one. */
async function orgToList(config: Config, context: Context, given: RunsOrg["orgId"]): Promise<string | undefined> {
  const { actor, trusted } = context
  if (trusted) {
    return given === undefined ? undefined : (given ?? "")
  }
  if (!actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to see these.")
  }
  refuseOrgId(context, given)
  const orgId = actor.orgId ?? ""
  if (!(await canManage(config, actor, orgId))) {
    throw new WorkflowsError("FORBIDDEN", "Only an admin can list the runs of every record.")
  }
  return orgId
}

function filtersOf({ spot, flow, latest, open, blocked }: ListInput): Where[] {
  return [
    ...(spot === undefined ? [] : [{ field: "spot", value: spot }]),
    ...(flow === undefined ? [] : [{ field: "flow", value: flow }]),
    ...(latest ? [{ field: "latestKey", operator: "ne" as const, value: null }] : []),
    ...(open === undefined
      ? []
      : [{ field: "state", operator: open ? ("eq" as const) : ("ne" as const), value: "running" }]),
    ...(blocked === undefined ? [] : [{ field: "blocked", value: blocked }])
  ]
}

/** The open runs waiting on a check, soonest deadline first, for an organization's admins and server code. */
export async function listCheckRuns(
  config: Config,
  context: Context,
  { check, cursor, limit = limits.page, orgId: given }: ListCheckRunsInput
): Promise<RunPage> {
  const after = cursor === undefined ? undefined : decodeCursor(cursor)
  const orgId = await orgToList(config, context, given)
  const rows = await context.db.findMany<AssignmentRow>({
    model: assignmentModel,
    where: [
      { field: "check", value: check },
      { field: "open", value: true },
      ...(orgId === undefined ? [] : [{ field: "orgId", value: orgId }])
    ],
    sortBy: [
      { field: "dueBy", direction: "asc" },
      { field: "id", direction: "asc" }
    ],
    after: after && { dueBy: after.time, id: after.id },
    limit: limit + 1
  })
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  const found = await findIn<RunRow>(
    context.db,
    runModel,
    "id",
    page.map(({ runId }) => runId)
  )
  const byId = new Map(found.map((run) => [run.id, run]))
  const runs = page.flatMap(({ runId }) => byId.get(runId) ?? [])
  return {
    runs: (await viewRuns(config, context, runs)).filter(isVisible),
    cursor: rows.length > limit && last ? encodeCursor(last.dueBy, last.id) : null
  }
}

export async function list(config: Config, context: Context, input: ListInput): Promise<RunPage> {
  const { subjectType, subjectId, limit = limits.page } = input
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
  const where: Where[] = []
  let orgId: string | undefined
  if (subjectType !== undefined && subjectId !== undefined) {
    rulesFor(config, subjectType)
    await requireViewer(context, { subjectType, subjectId })
    refuseOrgId(context, input.orgId)
    orgId = await orgOf(context, { subjectType, subjectId })
    where.push({ field: "subjectType", value: subjectType }, { field: "subjectId", value: subjectId })
  } else if (subjectType === undefined && subjectId === undefined) {
    orgId = await orgToList(config, context, input.orgId)
  } else {
    refuseInput("Name both the `subjectType` and the `subjectId`, or neither.")
  }
  if (orgId !== undefined) {
    where.push({ field: "orgId", value: orgId })
  }
  const rows = await context.db.findMany<RunRow>({
    model: runModel,
    where: [...where, ...filtersOf(input)],
    sortBy: [
      { field: "startedAt", direction: "desc" },
      { field: "id", direction: "desc" }
    ],
    after: after && { startedAt: after.time, id: after.id },
    limit: limit + 1
  })
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  const views = await viewSeenRuns(config, context, await seeRuns(config, context, page))
  return {
    runs: views.filter(isVisible),
    cursor: rows.length > limit && last ? encodeCursor(last.startedAt, last.id) : null
  }
}

/** A record, flow and version whose approval to look up. */
export type StatusInput = RecordInput & {
  /** The flow's key. */
  flow: string
  /** What must be approved. What `getVersion` says, by default. Without either, only a run that has none counts. */
  version?: string | undefined
}

/** Whether a record is approved, and how its newest run stands. */
export type RunStatus = {
  /** Whether an approval of the record, for this version, still stands. */
  approved: boolean
  /** The newest run, or `null` when there's none the caller may know of. */
  latest: { id: string; state: RunState; version: string | null } | null
}

/** Who owns each record, in the same order. */
async function orgsOf({ subjects, actor }: Context, refs: readonly SubjectRef[]): Promise<string[]> {
  const orgIds = await subjects.getOrgIds(
    refs.map(({ subjectType, subjectId }) => ({ subjectType, subjectId })),
    actor
  )
  return orgIds.map((orgId) => orgId ?? "")
}

/** A record and the version to look up: `null` for a record that has none, and `undefined` when nobody has said. */
type Target = Omit<StatusInput, "version"> & { version: string | null | undefined }

/** The records with the version each is about: the one that was named, or else the one the app says there is now. */
async function targetsOf(config: Config, records: readonly StatusInput[]): Promise<Target[]> {
  return Promise.all(
    records.map(async (record) => ({ ...record, version: record.version ?? (await versionNow(config, record)) }))
  )
}

type Decided = { run: RunRow | null; needsVersion: boolean }

/**
 * The last run of each flow to be decided for its version, which is the one that counts, in the same order. A run without
 * a version says nothing about any version, since nobody was shown which one they were approving.
 */
async function findDecided({ db }: Context, records: readonly Target[], orgIds: readonly string[]): Promise<Decided[]> {
  const types = [...new Set(records.map(({ subjectType }) => subjectType))]
  const found = await Promise.all(
    types.map(async (subjectType) =>
      findIn<RunRow>(
        db,
        runModel,
        "subjectId",
        records.filter((record) => record.subjectType === subjectType).map(({ subjectId }) => subjectId),
        [{ field: "subjectType", value: subjectType }, isDecided]
      )
    )
  )
  const runs = found.flat().sort((a, b) => b.number - a.number)
  return records.map(({ subjectType, subjectId, spot = "", flow, version }, index) => {
    const run = runs.find(
      (one) =>
        one.subjectType === subjectType &&
        one.subjectId === subjectId &&
        one.spot === spot &&
        one.flow === flow &&
        one.orgId === orgIds[index] &&
        (version === undefined || one.version === version)
    )
    return { run: run ?? null, needsVersion: version === undefined && (run?.version ?? null) !== null }
  })
}

function isApproved({ run, needsVersion }: Decided, now: Date): boolean {
  return run !== null && !needsVersion && stateNow(run, now) === "approved"
}

/**
 * The ids of the runs whose outcome the caller may know. Reading a record because it's public, or through its link, isn't
 * enough, unless the run is one they started or that asks them.
 */
async function knownRuns(config: Config, context: Context, runs: readonly RunRow[]): Promise<ReadonlySet<string>> {
  const { actor, subjects, trusted } = context
  const shown = trusted
    ? runs.map(() => true)
    : await canSeeData(
        subjects,
        runs.map((run) => ({ actor, run }))
      )
  const others = await seeRuns(
    config,
    context,
    runs.filter((_, index) => !shown[index])
  )
  return new Set([
    ...runs.filter((_, index) => shown[index]).map(({ id }) => id),
    ...others.filter(({ level }) => level !== "none").map(({ run }) => run.id)
  ])
}

async function statusesOf(config: Config, context: Context, records: readonly StatusInput[]): Promise<RunStatus[]> {
  const [orgIds, targets] = await Promise.all([orgsOf(context, records), targetsOf(config, records)])
  const keys = await Promise.all(
    records.map(async (record, index) => runKey(orgIds[index] ?? "", { ...record, spot: record.spot ?? "" }))
  )
  const [decided, newest] = await Promise.all([
    findDecided(context, targets, orgIds),
    findIn<RunRow>(context.db, runModel, "latestKey", keys)
  ])
  const byKey = new Map(newest.map((run) => [run.latestKey, run]))
  const byId = new Map([...decided.flatMap(({ run }) => run ?? []), ...newest].map((run) => [run.id, run]))
  const known = await knownRuns(config, context, [...byId.values()])
  return decided.map((one, index) => {
    const latest = byKey.get(keys[index] ?? "")
    return {
      approved: one.run !== null && known.has(one.run.id) && isApproved(one, context.now),
      latest:
        latest && known.has(latest.id)
          ? { id: latest.id, state: stateNow(latest, context.now), version: latest.version }
          : null
    }
  })
}

export async function status(config: Config, context: Context, input: StatusInput): Promise<RunStatus> {
  rulesFor(config, input.subjectType)
  await requireViewer(context, { subjectType: input.subjectType, subjectId: input.subjectId })
  const [found = { approved: false, latest: null }] = await statusesOf(config, context, [input])
  if (!found.latest) {
    requirePossible(config, input)
  }
  return found
}

/** `status` for a list, in order. A record the caller can't see is `null`. */
export async function statusMany(
  config: Config,
  context: Context,
  { records }: { records: readonly StatusInput[] }
): Promise<{ statuses: (RunStatus | null)[] }> {
  const { actor, request, subjects, trusted } = context
  for (const { subjectType } of records) {
    rulesFor(config, subjectType)
  }
  const visible = trusted
    ? records.map(() => true)
    : await subjects.canViewMany(
        records.map(({ subjectType, subjectId }) => ({ subjectType, subjectId, actor, request }))
      )
  const seen = records.filter((_, index) => visible[index])
  const found = new Map(
    (await statusesOf(config, context, seen)).map((one, index): [StatusInput | undefined, RunStatus] => [
      seen[index],
      one
    ])
  )
  return { statuses: records.map((record) => found.get(record) ?? null) }
}

export async function requireApproval(config: Config, context: Context, input: StatusInput) {
  rulesFor(config, input.subjectType)
  const [orgIds, targets] = await Promise.all([orgsOf(context, [input]), targetsOf(config, [input])])
  const [decided] = await findDecided(context, targets, orgIds)
  if (decided?.needsVersion) {
    refuseInput("Say which `version` must be approved, since this record's runs have one.")
  }
  if (!decided?.run || !isApproved(decided, context.now)) {
    throw new WorkflowsError("NOT_APPROVED", "This isn't approved.")
  }
  // The app is the one asking, whoever it's handling a request for, so it sees the whole run.
  const app = { ...context, actor: null, request: null, trusted: true }
  const [view] = await viewRuns(config, app, [decided.run])
  return view?.run ?? notFound("run")
}
