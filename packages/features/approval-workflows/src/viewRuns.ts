import type { Anchor } from "@better-apps/anchors"
import type { IdentityUser } from "better-apps"
import { runInfo, stepInfo } from "./appCode.js"
import {
  canRespondHere,
  identifyCallers,
  rolesIn,
  rowsAsking,
  shownAuthorOf,
  type Caller,
  type ShownAuthor
} from "./caller.js"
import type { Config } from "./config.js"
import { metRequirements } from "./countStep.js"
import { isEndedByDeadline } from "./deadlines.js"
import { canUseFlows } from "./findFlow.js"
import { planFlow } from "./flow.js"
import { definitionAt, findIn, findRun, hasClosedVote, notRetracted, type Context, type LoadedRun } from "./loadRun.js"
import {
  getUsers,
  isSamePerson,
  isSomeone,
  partyOf,
  readAddresses,
  starterOf,
  type Addresses,
  type Party
} from "./people.js"
import { canManage, canSeeData, canStart } from "./rules.js"
import {
  assignmentModel,
  responseModel,
  stepModel,
  type AssignmentRow,
  type BlockedBy,
  type Decision,
  type ResponseRow,
  type RunRow,
  type RunState,
  type StepRow,
  type StepState,
  type VoteTotals
} from "./schema.js"

/** Someone as a page shows them. */
export type RunPerson = {
  /** The user's id, or `null` for a person without an account. */
  userId: string | null
  /** The id or address the run knows a person by, for admins. `null` for everyone else, and for a user. */
  id: string | null
  name: string | null
  image: string | null
  /** A person's address, for admins. */
  email: string | null
}

export type RunResponse = {
  id: string
  /** `null` for a check. */
  person: RunPerson | null
  /** The check that responded, or `null` for a person. */
  check: string | null
  /** `changes` asked for changes, and `abstain` counted neither for nor against. */
  decision: Decision
  /** Why, in their own words. */
  note: string | null
  /** The facts they gave for a condition on a route to read. */
  data: Record<string, unknown> | null
  createdAt: Date
}

/** One time a step opened, or was passed over. */
export type RunStep = {
  /** What `respond` and the others take as the `stepId`. */
  id: string
  /** The step's key in the flow, which a run can come to more than once. */
  key: string
  /** What people see. */
  name: string
  /** `passedOver` when there was nobody to ask, and `cancelled` when it closed before it was decided. */
  state: StepState
  openedAt: Date
  /** `null` while it's open. */
  endedAt: Date | null
  /** Its deadline, or `null` without one. */
  dueAt: Date | null
  /** The step it led to, or how it ended the run. */
  ledTo: string | null
  /**
   * Who and what it still waits on, without those it has enough answers from. They're in the order the step asks for them,
   * and people who are asked together go by name. `null` when that's private, as in a closed vote.
   */
  waitingOn: { people: RunPerson[]; roles: string[]; checks: string[] } | null
  /** What was said, as far as the caller can see it. */
  responses: RunResponse[]
  /** The totals of its votes, once it has ended. */
  votes: VoteTotals[]
}

/** A run, as far as the caller can see it. */
export type WorkflowRun = {
  id: string
  subjectType: string
  subjectId: string
  /** The part of the record it's for, or `null` for the whole record. */
  spot: string | null
  /** The spot it's pinned to, as `start` takes it, or `null` for the whole record. */
  anchor: Anchor | null
  /** The flow's key. */
  flow: string
  /** The flow's name. */
  name: string
  /** `lapsed` once an approval has run out. */
  state: RunState
  /** The app's name for what's being approved, such as a revision's id. */
  version: string | null
  /** What people see the run called. */
  title: string | null
  /** What the runs started together have in common, or `null` for one started on its own. */
  batch: string | null
  /** The facts it carries. `null` when it has none, or the caller can't see the whole run. */
  data: Record<string, unknown> | null
  /** `null` when the app started it for nobody, or the caller can't see who did. */
  starter: RunPerson | null
  /** The step it's at, when the caller can see it. */
  step: RunStep | null
  /** Every step so far that the caller can see, in order. */
  steps: RunStep[]
  /** Whether it needs an admin. */
  blocked: boolean
  /** Why it needs one, for admins. */
  blockedBy: BlockedBy | null
  startedAt: Date
  /** When it was approved or rejected. `null` while it's running, and for one that was cancelled. */
  decidedAt: Date | null
  /** When its approval runs out, or `null` when it doesn't. */
  validUntil: Date | null
}

/** What the caller can do with a record's run. */
export type RunViewer = {
  /** Who they'd respond as, or `null` when they can't. Send it back as `Shown-Author` with each response. */
  author: ShownAuthor | null
  /** Whether they can start a run now. Never while one is open. */
  canStart: boolean
  /** Whether the open step waits on them. */
  canRespond: boolean
  /** Whether they're an admin, who can put the run right. */
  canManage: boolean
  /** What they've said at the open step. */
  response: RunResponse | null
}

/** A run with what the caller can do. `run` is `null` when there's none they can see, and never after a write. */
export type RunAndViewer<Run extends WorkflowRun | null = WorkflowRun> = { run: Run; viewer: RunViewer }

/**
 * How much of a run someone sees: all of it with addresses, all of it, the steps that asked them, or nothing. `status` is
 * for the last.
 */
export type ViewLevel = "manage" | "all" | "own" | "none"

/** A run with everything under it, and what one caller may see of it. */
export type SeenRun = LoadedRun & {
  steps: StepRow[]
  allAssignments: AssignmentRow[]
  allResponses: ResponseRow[]
  caller: Caller
  roles: readonly string[]
  level: ViewLevel
  /** Whether someone the run knows is the caller. */
  isCaller: (party: Party) => boolean
  /** The rows of the open step that ask the caller. */
  asking: readonly AssignmentRow[]
  /** The requirements of the open step that have all the answers they need, so it waits on nobody for them. */
  met: ReadonlySet<string>
  /** The steps the caller sees, by id. */
  visible: ReadonlySet<string>
}

/** Whether a row names the caller, or a role they have. */
function asks(
  row: AssignmentRow,
  { isCaller, caller, roles }: Pick<SeenRun, "isCaller" | "caller" | "roles">
): boolean {
  return row.role === null ? isCaller(partyOf(row)) : caller.party.userId !== null && roles.includes(row.role)
}

/**
 * The verified addresses of the users in some runs, for someone who isn't signed in and may be one of them. A user's own
 * address is already known.
 */
async function addressesFor(
  context: Context,
  callers: readonly Caller[],
  parties: readonly Party[]
): Promise<Addresses> {
  return callers.some(({ party }) => party.userId === null && party.personId !== null)
    ? readAddresses(
        context.identity,
        parties.flatMap(({ userId }) => userId ?? [])
      )
    : new Map()
}

function groupBy<Row>(rows: readonly Row[], keyOf: (row: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return groups
}

async function visibleSteps(config: Config, seen: Omit<SeenRun, "visible">): Promise<ReadonlySet<string>> {
  const { run, plan, steps, allAssignments, allResponses, caller, level, isCaller } = seen
  if (level === "manage") {
    return new Set(steps.map(({ id }) => id))
  }
  const own = new Set(
    [
      ...allAssignments.filter((row) => asks(row, seen)),
      ...allResponses.filter((response) => isCaller(partyOf(response)))
    ].map(({ stepId }) => stepId)
  )
  const isUsual = ({ id }: StepRow) => level === "all" || (level === "own" && own.has(id))
  const { canSeeStep } = config.options
  if (!canSeeStep) {
    return new Set(steps.filter(isUsual).map(({ id }) => id))
  }
  const { actor, author } = caller
  const answers = await Promise.all(
    steps.map(
      async (step) =>
        (await canSeeStep({ actor, author, run: runInfo(run), step: stepInfo(step, definitionAt(plan, step)) })) ??
        isUsual(step)
    )
  )
  return new Set(steps.filter((_, index) => answers[index] === true).map(({ id }) => id))
}

/** Reads runs with everything under them, and works out what the caller may see of each. */
export async function seeRuns(config: Config, context: Context, runs: readonly RunRow[]): Promise<SeenRun[]> {
  if (runs.length === 0) {
    return []
  }
  const { db } = context
  const runIds = runs.map(({ id }) => id)
  const [steps, assignments, responses, callers, everything, manageable] = await Promise.all([
    findIn<StepRow>(db, stepModel, "runId", runIds),
    findIn<AssignmentRow>(db, assignmentModel, "runId", runIds),
    findIn<ResponseRow>(db, responseModel, "runId", runIds, [notRetracted]),
    identifyCallers(context, runs),
    context.trusted
      ? runs.map(() => true)
      : canSeeData(
          context.subjects,
          runs.map((run) => ({ actor: context.actor, run }))
        ),
    managedOrgs(config, context, runs)
  ])
  const addresses = await addressesFor(context, callers, [
    ...runs.map(starterOf),
    ...assignments.map(partyOf),
    ...responses.map(partyOf)
  ])
  const stepsByRun = groupBy(steps, ({ runId }) => runId)
  const assignmentsByRun = groupBy(assignments, ({ runId }) => runId)
  const responsesByRun = groupBy(responses, ({ runId }) => runId)
  return Promise.all(
    runs.map(async (run, index) => {
      const caller = callers[index]
      if (!caller) {
        throw new Error("Every run has a caller.")
      }
      const roles = await rolesIn(context, caller, run.orgId)
      const allSteps = (stepsByRun.get(run.id) ?? []).sort((a, b) => a.number - b.number)
      const allAssignments = assignmentsByRun.get(run.id) ?? []
      const allResponses = (responsesByRun.get(run.id) ?? []).sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
      )
      const step = allSteps.find(({ id }) => id === run.stepId) ?? null
      const keys = new Map(allSteps.map(({ id, key }) => [id, key]))
      const isCaller = (party: Party) => isSamePerson(party, caller.party, addresses)
      const isOwn =
        isCaller(starterOf(run)) ||
        allAssignments.some((row) => asks(row, { isCaller, caller, roles })) ||
        // Someone who has lost the role that asked them still sees what they said.
        allResponses.some((response) => isCaller(partyOf(response)))
      const loaded = {
        run,
        plan: planFlow(run.definition),
        step,
        assignments: allAssignments.filter(({ stepId }) => stepId === run.stepId),
        responses: allResponses.filter(({ stepId }) => stepId === run.stepId),
        spoken: run.definition.separate
          ? allResponses.flatMap((response) => {
              const party = partyOf(response)
              const key = keys.get(response.stepId)
              return response.stepId !== run.stepId && key !== undefined && isSomeone(party)
                ? [{ party, step: key }]
                : []
            })
          : []
      }
      const seen = {
        ...loaded,
        steps: allSteps,
        allAssignments,
        allResponses,
        caller,
        roles,
        isCaller,
        asking: step?.state === "open" ? await rowsAsking(context, { ...loaded, step }, caller, roles) : [],
        met: await metRequirements(context.identity, loaded),
        level: levelOf({ isManager: manageable.has(run.orgId), seesAll: everything[index] === true, isOwn })
      }
      return { ...seen, visible: await visibleSteps(config, seen) }
    })
  )
}

function levelOf({ isManager, seesAll, isOwn }: { isManager: boolean; seesAll: boolean; isOwn: boolean }): ViewLevel {
  if (isManager) {
    return "manage"
  }
  if (seesAll) {
    return "all"
  }
  return isOwn ? "own" : "none"
}

async function managedOrgs(config: Config, context: Context, runs: readonly RunRow[]): Promise<ReadonlySet<string>> {
  const orgIds = [...new Set(runs.map(({ orgId }) => orgId))]
  const answers = await Promise.all(
    orgIds.map(async (orgId) => context.trusted || (await canManage(config, context.actor, orgId)))
  )
  return new Set(orgIds.filter((_, index) => answers[index]))
}

/** Someone as a page shows them. Only admins get what a person without an account is known by. */
export function toRunPerson(party: Party, users: ReadonlyMap<string, IdentityUser>, isManager: boolean): RunPerson {
  const user = party.userId === null ? undefined : users.get(party.userId)
  return {
    userId: party.userId,
    id: isManager ? party.personId : null,
    name: user?.name ?? party.name,
    image: user?.image ?? null,
    email: isManager && party.userId === null ? party.email : null
  }
}

export async function usersById(
  context: Context,
  parties: readonly Party[]
): Promise<ReadonlyMap<string, IdentityUser>> {
  const users = await getUsers(
    context.identity,
    parties.flatMap(({ userId }) => userId ?? [])
  )
  return new Map(users.map((user) => [user.id, user]))
}

/** Whether the caller sees who voted which way at a step. */
export async function seesVotes(
  config: Config,
  context: Context,
  { run, plan }: Pick<LoadedRun, "run" | "plan">,
  step: StepRow
): Promise<boolean> {
  if (!hasClosedVote(plan, step)) {
    return true
  }
  const { actor } = context
  const args = { run: runInfo(run), step: stepInfo(step, definitionAt(plan, step)) }
  return actor !== null && (await config.options.canSeeVotes?.({ actor, ...args })) === true
}

export function toRunResponse(
  response: ResponseRow,
  users: ReadonlyMap<string, IdentityUser>,
  isManager: boolean
): RunResponse {
  const { id, check, decision, note, data, createdAt } = response
  const party = partyOf(response)
  return {
    id,
    person: isSomeone(party) ? toRunPerson(party, users, isManager) : null,
    check,
    decision,
    note,
    data,
    createdAt
  }
}

async function describeStep(
  config: Config,
  context: Context,
  seen: SeenRun,
  step: StepRow,
  users: ReadonlyMap<string, IdentityUser>
): Promise<RunStep> {
  const { plan, level, allAssignments, allResponses, visible, steps, isCaller } = seen
  const isManager = level === "manage"
  const seesAll = isManager || level === "all"
  const showsVotes = await seesVotes(config, context, seen, step)
  const responses = allResponses.filter(
    (response) =>
      response.stepId === step.id && (isCaller(partyOf(response)) || (seesAll && (showsVotes || !response.private)))
  )
  const nameOf = ({ userId, personName }: AssignmentRow) =>
    (userId === null ? undefined : users.get(userId)?.name) ?? personName ?? ""
  // A database returns rows in any order, so they go by what the step asks first, then by name.
  const waiting = allAssignments
    .filter(
      (row) => row.stepId === step.id && row.open && !seen.met.has(row.requirement) && (seesAll || asks(row, seen))
    )
    .sort(
      (a, b) =>
        step.asked.indexOf(a.requirement) - step.asked.indexOf(b.requirement) || nameOf(a).localeCompare(nameOf(b))
    )
  const next = steps.find(({ number }) => number === step.number + 1)
  const isHiddenNext = next !== undefined && !visible.has(next.id)
  return {
    ...stepInfo(step, definitionAt(plan, step)),
    state: step.state,
    openedAt: step.openedAt,
    endedAt: step.endedAt,
    dueAt: step.dueAt,
    ledTo: isHiddenNext ? null : step.ledTo,
    waitingOn:
      step.state === "open" && hasClosedVote(plan, step) && !showsVotes && !isManager
        ? null
        : {
            people: waiting
              .map(partyOf)
              .filter(isSomeone)
              .map((party) => toRunPerson(party, users, isManager)),
            roles: waiting.flatMap(({ role }) => role ?? []),
            checks: waiting.flatMap(({ check }) => check ?? [])
          },
    responses: responses.map((response) => toRunResponse(response, users, isManager)),
    votes: seesAll ? (step.votes ?? []) : []
  }
}

async function describeRun(
  config: Config,
  context: Context,
  seen: SeenRun,
  users: ReadonlyMap<string, IdentityUser>
): Promise<WorkflowRun | null> {
  const { run, level, visible, steps: allSteps, isCaller } = seen
  if (level === "none" && visible.size === 0) {
    return null
  }
  const steps = await Promise.all(
    allSteps.filter(({ id }) => visible.has(id)).map(async (step) => describeStep(config, context, seen, step, users))
  )
  const seesAll = level === "manage" || level === "all"
  const starter = starterOf(run)
  const seesStarter = isSomeone(starter) && (seesAll || isCaller(starter))
  return {
    id: run.id,
    subjectType: run.subjectType,
    subjectId: run.subjectId,
    spot: run.spot || null,
    anchor: run.anchorKind === null ? null : { kind: run.anchorKind, value: run.anchor, version: run.anchorVersion },
    flow: run.flow,
    name: run.definition.name,
    state: stateNow(run, context.now),
    version: run.version,
    title: run.title,
    batch: run.batch,
    data: seesAll ? run.data : null,
    starter: seesStarter ? toRunPerson(starter, users, level === "manage") : null,
    step: steps.find(({ id }) => id === run.stepId) ?? null,
    steps,
    blocked: run.blocked,
    blockedBy: level === "manage" ? run.blockedBy : null,
    startedAt: run.startedAt,
    decidedAt: run.decidedAt,
    validUntil: run.validUntil
  }
}

/** A run's state, counting an approval as lapsed from the moment its time runs out. */
export function stateNow({ state, validUntil }: Pick<RunRow, "state" | "validUntil">, now: Date): RunState {
  return state === "approved" && validUntil !== null && validUntil.getTime() <= now.getTime() ? "lapsed" : state
}

/** The author a page shows, whose id stands for a person's own. */
async function viewerOf(
  config: Config,
  context: Context,
  seen: SeenRun,
  { users, isStartable }: { users: ReadonlyMap<string, IdentityUser>; isStartable: boolean }
): Promise<RunViewer> {
  const { run, step, caller, responses, level, isCaller, asking } = seen
  const own = responses.find((response) => isCaller(partyOf(response)))
  const open = step?.state === "open" ? { ...seen, step } : null
  const isWaiting =
    open !== null &&
    own === undefined &&
    asking.length > 0 &&
    (await canRespondHere(config, seen, open.step, caller)) &&
    !(await isEndedByDeadline(context.identity, open, context.now))
  return {
    author: context.trusted ? null : await shownAuthorOf(caller, run),
    canStart: isStartable && (await canStart(config, context, run)),
    canRespond: isWaiting,
    canManage: level === "manage",
    response: own ? toRunResponse(own, users, level === "manage") : null
  }
}

/** The runs that have ended and whose flow could start another. */
async function findStartable(config: Config, context: Context, runs: readonly RunRow[]): Promise<ReadonlySet<string>> {
  const ended = runs.filter(({ state, latestKey }) => state !== "running" && latestKey !== null)
  const answers = await canUseFlows(config, context, ended)
  return new Set(ended.filter((_, index) => answers[index]).map(({ id }) => id))
}

/** What the caller sees of each run, and what they can do with it. */
export async function viewSeenRuns(
  config: Config,
  context: Context,
  seen: readonly SeenRun[]
): Promise<RunAndViewer<WorkflowRun | null>[]> {
  const [users, startable] = await Promise.all([
    usersById(
      context,
      seen.flatMap((one) => [
        starterOf(one.run),
        ...one.allAssignments.filter(({ open }) => open).map(partyOf),
        ...one.allResponses.map(partyOf)
      ])
    ),
    findStartable(
      config,
      context,
      seen.map(({ run }) => run)
    )
  ])
  return Promise.all(
    seen.map(async (one) => ({
      run: await describeRun(config, context, one, users),
      viewer: await viewerOf(config, context, one, { users, isStartable: startable.has(one.run.id) })
    }))
  )
}

export async function viewRuns(
  config: Config,
  context: Context,
  runs: readonly RunRow[]
): Promise<RunAndViewer<WorkflowRun | null>[]> {
  return viewSeenRuns(config, context, await seeRuns(config, context, runs))
}

/** Whether the caller can see a run at all. */
export function isVisible(view: RunAndViewer<WorkflowRun | null> | undefined): view is RunAndViewer {
  return view !== undefined && view.run !== null
}

/**
 * A run after a call that changed it. Whoever made the call had a part in the run, so they see that much of it, even when
 * the change ended their part, such as taking back what they said for a role they've lost.
 */
export async function viewRun(config: Config, context: Context, runId: string): Promise<RunAndViewer> {
  const run = await findRun(context.db, runId)
  const seen = run ? await seeRuns(config, context, [run]) : []
  const [view] = await viewSeenRuns(
    config,
    context,
    seen.map((one) => (one.level === "none" ? { ...one, level: "own" } : one))
  )
  if (!isVisible(view)) {
    throw new Error("A run that was just changed is gone.")
  }
  return view
}

/** A run as server code sees it, whoever it makes the call for. */
export async function viewForServer(config: Config, context: Context, runId: string): Promise<WorkflowRun> {
  const { run } = await viewRun(config, { ...context, trusted: true }, runId)
  return run
}
