import type { SubjectRef, Where } from "better-apps"
import { identifyCaller, shownIdOf } from "./caller.js"
import { limits, rulesFor, type Config } from "./config.js"
import { decodeCursor, encodeCursor } from "./cursor.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { findIn, findRun, type Context } from "./loadRun.js"
import type { RecordInput } from "./options.js"
import { canManage, canStart, requireViewer } from "./rules.js"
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

/** The input of `get`: a run, or a record and the flow whose newest run to get. */
export type GetInput = { id: string } | (RecordInput & { flow: string })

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
  const { author, party } = caller
  const isStartable = rulesFor(config, subjectType).flows?.includes(flow) ?? false
  return {
    author:
      author?.type === "external" && party.personId !== null
        ? { type: "external", name: author.name, id: await shownIdOf(ref, party.personId) }
        : author,
    canStart: isStartable && !hasOpenRun && (await canStart(config, context, { subjectType, subjectId, spot, flow })),
    canRespond: false,
    canManage: context.trusted || (await canManage(config, context.actor, orgId)),
    response: null
  }
}

async function orgOf({ subjects, actor }: Context, { subjectType, subjectId }: SubjectRef): Promise<string> {
  return (await subjects.getOrgId({ subjectType, subjectId }, actor)) ?? ""
}

export async function get(
  config: Config,
  context: Context,
  input: GetInput
): Promise<RunAndViewer<WorkflowRun | null>> {
  if ("id" in input) {
    const run = (await findRun(context.db, input.id)) ?? notFound("run")
    const [view] = await viewRuns(config, context, [run])
    return isVisible(view) ? view : notFound("run")
  }
  rulesFor(config, input.subjectType)
  const orgId = await orgOf(context, input)
  const run = await findLatest(context, await runKey(orgId, { ...input, spot: input.spot ?? "" }))
  const [view] = run ? await viewRuns(config, context, [run]) : []
  if (isVisible(view)) {
    return view
  }
  await requireViewer(context, { subjectType: input.subjectType, subjectId: input.subjectId })
  return { run: null, viewer: await viewerWithoutRun(config, context, input, orgId, run?.state === "running") }
}

/** The input of `list`: a record, or none for admins and server code. */
export type ListInput<SubjectType extends string = string, FlowKey extends string = string> = {
  subjectType?: SubjectType | undefined
  subjectId?: string | undefined
  spot?: string | undefined
  flow?: FlowKey | undefined
  /** Only the newest run for each spot and flow. */
  latest?: boolean | undefined
  /** Only runs that are open, or that aren't. */
  open?: boolean | undefined
  /** Only runs that need an admin, or that don't. */
  blocked?: boolean | undefined
  /** Only open runs waiting on this check. */
  check?: string | undefined
  /** The organization whose runs to list, for server code. Every organization's, without one. */
  orgId?: string | null | undefined
  cursor?: string | undefined
  /** 20 by default, at most 50. */
  limit?: number | undefined
}

export type RunPage = {
  runs: RunAndViewer[]
  /** The cursor for the next page, or `null` on the last one. */
  cursor: string | null
}

/** Which organization's runs a list without a record is about, or `undefined` for every one. */
async function orgToList(config: Config, context: Context, input: ListInput): Promise<string | undefined> {
  const { actor, trusted } = context
  if (trusted) {
    return input.orgId === undefined ? undefined : (input.orgId ?? "")
  }
  if (!actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to see these.")
  }
  const orgId = actor.orgId ?? ""
  if (!(await canManage(config, actor, orgId))) {
    throw new WorkflowsError("FORBIDDEN", "Only an admin can list runs without naming a record.")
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

/** The open runs waiting on a check, soonest deadline first. */
async function listByCheck(
  context: Context,
  check: string,
  { orgId, after, limit }: { orgId: string | undefined; after: { time: Date; id: string } | undefined; limit: number }
): Promise<{ runs: RunRow[]; cursor: string | null }> {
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
  return {
    runs: page.flatMap(({ runId }) => byId.get(runId) ?? []),
    cursor: rows.length > limit && last ? encodeCursor(last.dueBy, last.id) : null
  }
}

export async function list(config: Config, context: Context, input: ListInput): Promise<RunPage> {
  const { subjectType, subjectId, check, limit = limits.page } = input
  const after = input.cursor === undefined ? undefined : decodeCursor(input.cursor)
  const where: Where[] = []
  let orgId: string | undefined
  if (subjectType !== undefined && subjectId !== undefined) {
    rulesFor(config, subjectType)
    await requireViewer(context, { subjectType, subjectId })
    orgId = await orgOf(context, { subjectType, subjectId })
    where.push({ field: "subjectType", value: subjectType }, { field: "subjectId", value: subjectId })
  } else if (subjectType === undefined && subjectId === undefined) {
    orgId = await orgToList(config, context, input)
  } else {
    refuseInput("Name both the `subjectType` and the `subjectId`, or neither.")
  }
  if (check !== undefined) {
    if (where.length > 0 || filtersOf(input).length > 0) {
      refuseInput("A list of what waits on a `check` can't be narrowed any further.")
    }
    const { runs, cursor } = await listByCheck(context, check, { orgId, after, limit })
    return { runs: (await viewRuns(config, context, runs)).filter(isVisible), cursor }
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
  flow: string
  /** What must be approved. Needed when the run has one. */
  version?: string | undefined
}

/** Whether a record is approved, and how its newest run stands. */
export type RunStatus = {
  approved: boolean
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

type Decided = { run: RunRow | null; needsVersion: boolean }

/** The last run of each flow to be decided for its version, which is the one that counts, in the same order. */
async function findDecided(
  { db }: Context,
  records: readonly StatusInput[],
  orgIds: readonly string[]
): Promise<Decided[]> {
  const types = [...new Set(records.map(({ subjectType }) => subjectType))]
  const found = await Promise.all(
    types.map(async (subjectType) =>
      findIn<RunRow>(
        db,
        runModel,
        "subjectId",
        records.filter((record) => record.subjectType === subjectType).map(({ subjectId }) => subjectId),
        [
          { field: "subjectType", value: subjectType },
          { field: "state", operator: "in", value: ["approved", "rejected", "lapsed"] }
        ]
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
        // A run without a version is about the record however it changes.
        (version === undefined || one.version === null || one.version === version)
    )
    return { run: run ?? null, needsVersion: version === undefined && (run?.version ?? null) !== null }
  })
}

function isApproved({ run, needsVersion }: Decided, now: Date): boolean {
  return run !== null && !needsVersion && stateNow(run, now) === "approved"
}

async function statusesOf(context: Context, records: readonly StatusInput[]): Promise<RunStatus[]> {
  const orgIds = await orgsOf(context, records)
  const keys = await Promise.all(
    records.map(async (record, index) => runKey(orgIds[index] ?? "", { ...record, spot: record.spot ?? "" }))
  )
  const [decided, newest] = await Promise.all([
    findDecided(context, records, orgIds),
    findIn<RunRow>(context.db, runModel, "latestKey", keys)
  ])
  const byKey = new Map(newest.map((run) => [run.latestKey, run]))
  return decided.map((one, index) => {
    const latest = byKey.get(keys[index] ?? "")
    return {
      approved: isApproved(one, context.now),
      latest: latest ? { id: latest.id, state: stateNow(latest, context.now), version: latest.version } : null
    }
  })
}

export async function status(config: Config, context: Context, input: StatusInput): Promise<RunStatus> {
  rulesFor(config, input.subjectType)
  await requireViewer(context, { subjectType: input.subjectType, subjectId: input.subjectId })
  const [found] = await statusesOf(context, [input])
  return found ?? { approved: false, latest: null }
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
    (await statusesOf(context, seen)).map((one, index): [StatusInput | undefined, RunStatus] => [seen[index], one])
  )
  return { statuses: records.map((record) => found.get(record) ?? null) }
}

export async function requireApproval(config: Config, context: Context, input: StatusInput) {
  rulesFor(config, input.subjectType)
  const [decided] = await findDecided(context, [input], await orgsOf(context, [input]))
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
