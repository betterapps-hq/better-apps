import type { SubjectRef } from "better-apps"
import { goToPlace, preparePlace } from "./advanceRun.js"
import { appCodeFor, runInfo, withAppErrors } from "./appCode.js"
import type { Config, StartableFlow } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { checkApprovers, checkFacts, findFlow, findFlowInCode } from "./findFlow.js"
import { planFlow } from "./flow.js"
import { hashOf } from "./ids.js"
import { inputs } from "./inputs.js"
import { engineOf, type Context, type Engine } from "./loadRun.js"
import { newProgress, startRun as findFirstPlace } from "./moveRun.js"
import { oneOfMany, type OneOfMany } from "./oneOfMany.js"
import type { StartInput } from "./options.js"
import { isSomeone, nobody, toEventPerson, toParty, type Party } from "./people.js"
import { requireStarter, runHook, versionNow } from "./rules.js"
import { runModel, type Definition, type RunRow } from "./schema.js"
import { checkAnchor, noPin, type Pin } from "./spots.js"
import { newDraft, note, partyOfAuthor, save, tell, type Draft } from "./updateRun.js"
import { viewRun, type RunAndViewer } from "./viewRuns.js"

const maxAttempts = 10

/** What a run is for, as one value: the organization, record, spot and flow. */
export async function runKey(orgId: string, ref: SubjectRef & { spot: string; flow: string }): Promise<string> {
  return hashOf([orgId, ref.subjectType, ref.subjectId, ref.spot, ref.flow])
}

export async function findLatest(engine: Pick<Engine, "db">, latestKey: string): Promise<RunRow | null> {
  return engine.db.findOne<RunRow>({ model: runModel, where: [{ field: "latestKey", value: latestKey }] })
}

type NewRun = Pick<RunRow, "orgId" | "data" | "givenData" | "approvers" | "batch"> & {
  input: StartInput
  flow: StartableFlow
  pin: Pin
  starter: Party
  /** The approval it renews, when it does. */
  renews: RunRow | null
}

/**
 * The flow a run keeps. When the flow doesn't say how long an approval lasts and the server set this one's end, the run
 * keeps how long that gave it. Its renewals last as long, since they'd last for ever otherwise.
 */
function definitionFor({ flow, input, renews }: Pick<NewRun, "flow" | "input" | "renews">, now: Date): Definition {
  const { definition } = flow
  const given = input.validUntil && { for: Math.ceil((input.validUntil.getTime() - now.getTime()) / 1000) }
  const valid = definition.valid ?? given ?? renews?.definition.valid
  return valid ? { ...definition, valid } : definition
}

export function newRun(
  { orgId, data, givenData, approvers, batch, input, flow, pin, starter, renews }: NewRun,
  now: Date,
  key: string
): RunRow {
  return {
    id: crypto.randomUUID(),
    orgId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    spot: input.spot ?? "",
    anchorKind: pin.anchorKind,
    anchor: pin.anchor,
    anchorVersion: pin.anchorVersion,
    flow: flow.key,
    flowVersion: flow.version,
    definition: definitionFor({ flow, input, renews }, now),
    state: "running",
    stepId: null,
    blocked: false,
    blockedBy: null,
    version: input.version ?? null,
    title: input.title ?? null,
    data,
    givenData,
    approvers,
    batch,
    starterUserId: starter.userId,
    starterPersonId: starter.personId,
    starterName: starter.name,
    starterEmail: starter.email,
    starterLeft: false,
    removals: 0,
    activeKey: key,
    latestKey: key,
    number: 1,
    lastNumber: 0,
    progress: newProgress,
    startedAt: now,
    decidedAt: null,
    validUntil: input.validUntil ?? null
  }
}

/** A run that hasn't been saved, for working out where it goes. */
export function draftOf(engine: Engine, run: RunRow): Draft {
  return newDraft(
    engine,
    { run, plan: planFlow(run.definition), step: null, assignments: [], responses: [], spoken: [] },
    { isNew: true, by: partyOfAuthor(engine.author) }
  )
}

/** The first place a new run goes. */
export async function findStart(draft: Draft) {
  const { ask } = appCodeFor(draft.engine.config, runInfo(draft.run))
  return preparePlace(draft, await findFirstPlace(draft.plan, ask))
}

/** Saves a new run, once, for a record that has none open. */
async function create(engine: Engine, start: NewRun): Promise<string> {
  const { input, flow, orgId, starter, renews } = start
  const key = await runKey(orgId, { ...input, spot: input.spot ?? "", flow: flow.key })
  for (let attempt = 1; ; attempt += 1) {
    const previous = await findLatest(engine, key)
    if (previous?.state === "running") {
      throw new WorkflowsError("CONFLICT", "This is already waiting for approval.")
    }
    const run = newRun(start, engine.now, key)
    const draft = draftOf(engine, run)
    draft.run.number = (previous?.number ?? 0) + 1
    note(draft, "run.started", { details: renews ? { renews: renews.id } : {} })
    tell(draft, "run.started", {
      starter: isSomeone(starter) ? toEventPerson(starter) : null,
      renews: renews?.id ?? null
    })
    goToPlace(draft, await withAppErrors(async () => findStart(draft)))
    if (previous) {
      // Its key goes first, since only one run can be the newest.
      draft.before.push({
        type: "updateMany",
        model: runModel,
        where: [{ field: "id", value: previous.id }],
        update: { latestKey: null }
      })
    }
    try {
      await save(draft)
      return draft.run.id
    } catch (error) {
      const now = await findLatest(engine, key)
      if (now?.id === previous?.id) {
        throw error
      }
      if (attempt >= maxAttempts) {
        throw new WorkflowsError("CONFLICT", "Too many people started this at once. Try again.", { cause: error })
      }
    }
  }
}

/** Who a run is started for: whoever the server names, or else the author of the call. */
function starterFor({ trusted, author }: Context, { starter }: StartInput): Party {
  if (starter) {
    return trusted ? toParty(starter) : refuseInput("Only the app's server can start a run for someone else.")
  }
  return author?.type === "user" || author?.type === "external" ? partyOfAuthor(author) : nobody
}

/**
 * What a run starts with, with the version the app says there is to approve. Only server code starts one for another: a
 * page may have been open since before the record changed, and nobody should approve what they weren't shown.
 */
export async function withVersion<Input extends StartInput>(
  config: Config,
  { trusted }: Pick<Context, "trusted">,
  input: Input
): Promise<Input> {
  const version = await versionNow(config, input)
  if (version === undefined || (trusted && input.version !== undefined)) {
    return input
  }
  if (input.version !== undefined && input.version !== version) {
    throw new WorkflowsError("CONFLICT", "This has changed since you opened it. Open it again before you start.")
  }
  return { ...input, version: version ?? undefined }
}

/** How a run comes to start, when it isn't on its own: the batch it's in, or the approval it renews. */
type Beginning = { batch?: string | null; renews?: RunRow | null }

/** Checks what `start` takes, once a hook has had its say, and everything that can be checked before the flow runs. */
export async function prepareStart(
  config: Config,
  context: Context,
  input: StartInput,
  { batch = null, renews = null }: Beginning = {}
) {
  const { subjects, actor, trusted, now } = context
  const { subjectType, subjectId, anchor, version = null } = input
  const orgId = (await subjects.getOrgId({ subjectType, subjectId }, actor)) ?? ""
  const flow = await findFlow(config, context, { orgId, subjectType, flow: input.flow })
  if (input.validUntil && !trusted) {
    refuseInput("Only the app's server can say when an approval runs out.")
  }
  if (input.validUntil && input.validUntil.getTime() <= now.getTime()) {
    refuseInput("The end date must be in the future.")
  }
  return {
    input,
    flow,
    pin: anchor ? await checkAnchor(config, anchor, version) : (renews ?? noPin),
    batch,
    renews,
    starter: starterFor(context, input),
    approvers: checkApprovers(flow, input.approvers),
    ...(await checkFacts(flow.version === null ? flow : null, input.data)),
    orgId
  }
}

export async function startOne(
  config: Config,
  context: Context,
  input: StartInput,
  beginning: Beginning = {}
): Promise<RunAndViewer> {
  const { subjectType, subjectId, spot = "", flow } = input
  // A flow the app can't have is a mistake in the call, whoever makes it. Which ones an organization has is its own.
  findFlowInCode(config, input)
  await requireStarter(config, context, { subjectType, subjectId, spot, flow })
  const changed = await runHook(
    config.options.hooks?.before?.start,
    { input: await withVersion(config, context, input), author: context.author, context },
    inputs.start
  )
  // A hook can change what a run starts with, and not which record or flow it's for.
  const start = await prepareStart(
    config,
    context,
    { ...changed, subjectType, subjectId, spot: input.spot, flow },
    beginning
  )
  return viewRun(config, context, await create(engineOf(config, context), start))
}

/** Starts several runs, one after another, and says which couldn't be. They share a `batch`. */
export async function startMany(
  config: Config,
  context: Context,
  { runs }: { runs: readonly StartInput[] }
): Promise<{ batch: string; results: OneOfMany<RunAndViewer>[] }> {
  const batch = crypto.randomUUID()
  const results: OneOfMany<RunAndViewer>[] = []
  for (const input of runs) {
    results.push(await oneOfMany(context, async () => startOne(config, context, input, { batch })))
  }
  return { batch, results }
}
