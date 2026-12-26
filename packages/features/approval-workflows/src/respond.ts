import { decide, settle } from "./advanceRun.js"
import {
  canRespondHere,
  identifyCaller,
  requireShownAuthor,
  rolesIn,
  rowsAsking,
  type Caller,
  type ShownAuthor
} from "./caller.js"
import type { Config } from "./config.js"
import { countStep } from "./countStep.js"
import { isEndedByDeadline, isPastDue } from "./deadlines.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { keyOf } from "./flow.js"
import { hashOf } from "./ids.js"
import { inputs } from "./inputs.js"
import { jsonBytes, sortedJson } from "./json.js"
import { limits } from "./limits.js"
import {
  askedAt,
  engineOf,
  findRun,
  findStep,
  isClosedVote,
  loadAround,
  notRetracted,
  type Context,
  type LoadedRun
} from "./loadRun.js"
import { oneOfMany, type OneOfMany } from "./oneOfMany.js"
import type { RespondInput } from "./options.js"
import { addressesAmong, isSamePerson, isSomeone, nobody, partyColumns, partyOf, type Party } from "./people.js"
import { runHook } from "./rules.js"
import {
  assignmentModel,
  responseModel,
  type AssignmentRow,
  type Decision,
  type ResponseRow,
  type StepRow
} from "./schema.js"
import { updateRun, eventResponse, eventStep, notFound, note, tell, type Draft } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

const hookNames = { approve: "approve", reject: "reject", changes: "requestChanges", abstain: "abstain" } as const

type OpenRun = LoadedRun & { step: StepRow }

export const stepEnded = () => new WorkflowsError("CLOSED", "That step has ended. Look at what's happened since.")
const alreadyResponded = () => new WorkflowsError("CONFLICT", "You've already responded. Take that back first.")

/** The caller's response at a step, whether or not the step has ended. */
async function findOwnResponse(context: Context, stepId: string, party: Party): Promise<ResponseRow | null> {
  const responses = await context.db.findMany<ResponseRow>({
    model: responseModel,
    where: [{ field: "stepId", value: stepId }, notRetracted]
  })
  const people = responses.filter((response) => isSomeone(partyOf(response)))
  const addresses = await addressesAmong(context.identity, [party, ...people.map(partyOf)])
  return people.find((response) => isSamePerson(partyOf(response), party, addresses)) ?? null
}

/** Refuses someone the step isn't waiting on, without saying it exists to someone who can't see the record. */
async function refuseUnasked(context: Context, { run }: LoadedRun): Promise<never> {
  const { subjectType, subjectId } = run
  const { actor, request, subjects, trusted } = context
  throw trusted || (await subjects.canView(actor, { subjectType, subjectId }, { request }))
    ? new WorkflowsError("FORBIDDEN", "This step isn't waiting on you.")
    : notFound("step")
}

/** The rows of an open step that the caller can answer, or a refusal. */
async function requireAsked(
  config: Config,
  context: Context,
  loaded: OpenRun,
  caller: Caller,
  decision: Decision | null
): Promise<AssignmentRow[]> {
  const roles = await rolesIn(context, caller, loaded.run.orgId)
  const rows = await rowsAsking(context, loaded, caller, roles)
  if (rows.length === 0 || !(await canRespondHere(config, loaded, loaded.step, caller))) {
    return refuseUnasked(context, loaded)
  }
  if (decision === "changes") {
    const keys = new Set(rows.map(({ requirement }) => requirement))
    const isOnlyVoting = askedAt(loaded.plan, loaded.step)
      .filter((requirement) => keys.has(keyOf(requirement)))
      .every((requirement) => "vote" in requirement && Boolean(requirement.vote))
    if (isOnlyVoting) {
      throw new WorkflowsError("FORBIDDEN", "You can vote for or against this, but you can't ask for changes.")
    }
  }
  return rows
}

function newResponse(
  draft: Draft,
  step: StepRow,
  who: { party: Party } | { check: string },
  { said, sentHash }: Answered,
  isVote: boolean
): ResponseRow {
  // A user's name and address come from the identity provider whenever they're shown.
  const party = "party" in who ? who.party : nobody
  const stored = party.userId === null ? party : { ...nobody, userId: party.userId }
  return {
    id: crypto.randomUUID(),
    runId: draft.run.id,
    stepId: step.id,
    orgId: draft.run.orgId,
    ...partyColumns(stored),
    check: "check" in who ? who.check : null,
    decision: said.decision,
    note: said.note || null,
    data: said.data ?? null,
    private: isVote,
    sentHash,
    createdAt: draft.engine.now,
    retractedAt: null
  }
}

/** Whether a response is a vote in a closed vote. A request for changes never is, since a vote can't ask for any. */
function isPrivate({ plan }: Draft, step: StepRow, decision: Decision, rows: readonly AssignmentRow[]): boolean {
  const answered = new Set(rows.map(({ requirement }) => requirement))
  return (
    decision !== "changes" &&
    askedAt(plan, step).some((requirement) => isClosedVote(requirement) && answered.has(keyOf(requirement)))
  )
}

type Said = { decision: Decision; note?: string | undefined; data?: Record<string, unknown> | undefined }

/** What someone says, once a hook has had its say, with the hash of what they sent. */
export type Answered = { said: Said; sentHash: string }

/**
 * A hash of what someone sends, before a hook can change it, so a repeat of it is known. An empty note is the same as
 * none, and so are the same facts in another order.
 */
export async function hashSent({ decision, note: said, data }: Said): Promise<string> {
  return hashOf([decision, said ?? "", sortedJson(data ?? null)])
}

/** Adds a response to an open step, and does what follows from it. `rows` are the ones it answers. */
export async function addResponse(
  draft: Draft,
  step: StepRow,
  who: { party: Party } | { check: string },
  answered: Answered,
  rows: readonly AssignmentRow[]
): Promise<void> {
  const { decision } = answered.said
  const response = newResponse(draft, step, who, answered, isPrivate(draft, step, decision, rows))
  draft.isPrivate = response.private
  draft.by = "party" in who ? who.party : nobody
  draft.newResponses.push(response)
  draft.responses.push(response)
  setOpen(draft, rows, false)
  note(draft, "response.recorded", { step, response })
  if (!draft.isPrivate) {
    tell(draft, "response.recorded", { step: eventStep(draft, step), response: eventResponse(response) })
  }
  if (decision === "changes") {
    const { votes } = await countStep(draft.engine.identity, { ...draft, step })
    await decide(draft, step, { outcome: "changes", response, votes })
    return
  }
  await settle(draft, step, { isDue: isPastDue(step, draft.engine.now), response })
}

/** Says whether rows still wait. A role's rows are shared, so one person's response leaves them open. */
function setOpen(draft: Draft, rows: readonly AssignmentRow[], open: boolean): void {
  const ids = rows.filter(({ role }) => role === null).map(({ id }) => id)
  if (ids.length > 0) {
    draft.writes.push({
      type: "updateMany",
      model: assignmentModel,
      where: [{ field: "id", operator: "in", value: ids }],
      update: { open }
    })
  }
}

/** Finds a step with its run, or refuses. */
export async function loadStep(context: Context, stepId: string): Promise<OpenRun> {
  const step = (await findStep(context.db, stepId)) ?? notFound("step")
  const run = (await findRun(context.db, step.runId)) ?? notFound("step")
  const loaded = await loadAround(context.db, run)
  return { ...loaded, step }
}

/** The step a run is at, unless it's another one, or this one has ended or its deadline has ended it. */
export async function findOpen(draft: Draft, stepId: string): Promise<StepRow | null> {
  const { step, engine } = draft
  if (step?.id !== stepId || step.state !== "open") {
    return null
  }
  return (await isEndedByDeadline(engine.identity, { ...draft, step }, engine.now)) ? null : step
}

export async function requireOpen(draft: Draft, stepId: string): Promise<StepRow> {
  const step = await findOpen(draft, stepId)
  if (!step) {
    throw stepEnded()
  }
  return step
}

/** Refuses a response with more data than a page or a condition should have to read. */
export function requireSmall(data: Record<string, unknown> | undefined): void {
  if (data && jsonBytes(data) > limits.responseBytes) {
    refuseInput(`A response's \`data\` must be at most ${limits.responseBytes / 1024} KB.`)
  }
}

/** Saves what the caller says at a step. The same again changes nothing, whenever it comes. */
export async function respond(
  config: Config,
  context: Context,
  input: RespondInput & { author?: ShownAuthor | undefined }
): Promise<RunAndViewer> {
  const { author, decision, ...said } = input
  const sentHash = await hashSent(input)
  const loaded = await loadStep(context, input.stepId)
  const { run, step } = loaded
  const caller = await identifyCaller(context, run)
  await requireShownAuthor(context, caller, run, author)
  const given = await findOwnResponse(context, step.id, caller.party)
  if (given?.sentHash === sentHash) {
    return viewRun(config, context, run.id)
  }
  if (step.state !== "open" || run.stepId !== step.id) {
    if (given || (await wasAsked(context, loaded, caller))) {
      throw stepEnded()
    }
    return refuseUnasked(context, loaded)
  }
  await requireAsked(config, context, loaded, caller, decision)
  if (given) {
    throw alreadyResponded()
  }
  const changed = await runHook(
    config.options.hooks?.before?.[hookNames[decision]],
    { input: said, author: caller.author, context, loaded, step },
    inputs.response
  )
  requireSmall(changed.data)
  await updateRun({ ...engineOf(config, context), author: caller.author }, run.id, async (draft) => {
    const now = await findOwnResponse(context, step.id, caller.party)
    if (now?.sentHash === sentHash) {
      return
    }
    const open = await requireOpen(draft, step.id)
    if (now) {
      throw alreadyResponded()
    }
    const rows = await requireAsked(config, context, { ...draft, step: open }, caller, decision)
    await addResponse(draft, open, { party: caller.party }, { said: { ...changed, decision }, sentHash }, rows)
  })
  return viewRun(config, context, run.id)
}

/** Whether a step that has ended asked the caller. */
async function wasAsked(context: Context, loaded: OpenRun, caller: Caller): Promise<boolean> {
  const { step } = loaded
  const assignments = await context.db.findMany<AssignmentRow>({
    model: assignmentModel,
    where: [{ field: "stepId", value: step.id }]
  })
  const roles = await rolesIn(context, caller, loaded.run.orgId)
  return (await rowsAsking(context, { ...loaded, assignments }, caller, roles)).length > 0
}

/** Takes the caller's response back, so an open step waits on them again. */
export async function retract(
  config: Config,
  context: Context,
  input: { stepId: string; author?: ShownAuthor | undefined }
): Promise<RunAndViewer> {
  const loaded = await loadStep(context, input.stepId)
  const { run, step } = loaded
  const caller = await identifyCaller(context, run)
  await requireShownAuthor(context, caller, run, input.author)
  const given = await findOwnResponse(context, step.id, caller.party)
  if (!given) {
    return (await wasAsked(context, loaded, caller)) ? viewRun(config, context, run.id) : refuseUnasked(context, loaded)
  }
  if (step.state !== "open") {
    throw stepEnded()
  }
  await runHook(
    config.options.hooks?.before?.retract,
    { input: { stepId: step.id }, author: caller.author, context, loaded, step },
    inputs.step
  )
  await updateRun({ ...engineOf(config, context), author: caller.author }, run.id, async (draft) => {
    const open = await requireOpen(draft, step.id)
    const response = draft.responses.find(({ id }) => id === given.id)
    if (response) {
      await takeBack(draft, open, response, caller.party)
    }
  })
  return viewRun(config, context, run.id)
}

/** Leaves a response out of the step from now on. The history still has it. */
export function withdraw(draft: Draft, response: ResponseRow): void {
  draft.responses = draft.responses.filter(({ id }) => id !== response.id)
  draft.writes.push({
    type: "updateMany",
    model: responseModel,
    where: [{ field: "id", value: response.id }],
    update: { retractedAt: draft.engine.now }
  })
}

/** Takes a response back, and counts the step again, since it may have someone to ask now. */
export async function takeBack(draft: Draft, step: StepRow, response: ResponseRow, party: Party): Promise<void> {
  const { engine } = draft
  draft.isPrivate = response.private
  draft.by = party
  withdraw(draft, response)
  const addresses = await addressesAmong(engine.identity, [
    partyOf(response),
    ...draft.assignments.map(partyOf).filter(isSomeone)
  ])
  setOpen(
    draft,
    draft.assignments.filter((row) =>
      response.check === null ? isSamePerson(partyOf(row), partyOf(response), addresses) : row.check === response.check
    ),
    true
  )
  note(draft, "response.retracted", { step, response })
  if (!draft.isPrivate) {
    tell(draft, "response.retracted", { step: eventStep(draft, step), response: eventResponse(response) })
  }
  await settle(draft, step, { isDue: isPastDue(step, engine.now), response: null })
}

export async function approveMany(
  config: Config,
  context: Context,
  {
    stepIds,
    note: said,
    author
  }: { stepIds: readonly string[]; note?: string | undefined; author?: ShownAuthor | undefined }
): Promise<{ results: ({ stepId: string } & OneOfMany<RunAndViewer>)[] }> {
  const results: ({ stepId: string } & OneOfMany<RunAndViewer>)[] = []
  // One after another, since several can be steps of one run's record and each writes a batch of its own.
  for (const stepId of new Set(stepIds)) {
    const result = await oneOfMany(context, async () =>
      respond(config, context, { stepId, decision: "approve", note: said, author })
    )
    results.push({ stepId, ...result })
  }
  return { results }
}
