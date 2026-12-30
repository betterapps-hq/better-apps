import { findNextPlace, type NextPlace } from "./advanceRun.js"
import { stepInfo, withAppErrors } from "./appCode.js"
import type { Config } from "./config.js"
import { countStep } from "./countStep.js"
import { getStep, writtenRoutes, type Outcome } from "./flow.js"
import { inputs } from "./inputs.js"
import { engineOf, type Context } from "./loadRun.js"
import type { PreviewInput, PreviewResponse } from "./options.js"
import { isSomeone, partyOf, starterOf, type Party } from "./people.js"
import { requireStarter, runHook } from "./rules.js"
import type { ResponseRow } from "./schema.js"
import { draftOf, findStart, newRun, prepareStart, withVersion } from "./startRun.js"
import type { Draft } from "./updateRun.js"
import { toRunPerson, usersById, type RunPerson } from "./viewRuns.js"

/** The most steps a preview follows, for a flow that can go round with everyone approving. */
const maxSteps = 100

export type PreviewStep = {
  key: string
  name: string
  /** Whether nobody would be asked here, so it would be passed over. */
  passedOver: boolean
  /** Who would be asked by name. */
  people: RunPerson[]
  /** The roles whose people would be asked. */
  roles: string[]
  /** The checks it would wait on. */
  checks: string[]
  /** Its deadline, if it opened now. `null` without one. */
  dueAt: Date | null
  /** Whether too few people would be asked for it to ever be approved. The preview stops here. */
  blocked: boolean
  /** The answer that was supposed here, or `null` when it was passed over or the preview stopped. */
  decision: Outcome | null
}

/** Where a run would go. */
export type FlowPreview = {
  /** The steps it would come to, in order. */
  steps: PreviewStep[]
  /** How the run would end, or `null` when it would stop at the last step. */
  state: "approved" | "rejected" | null
}

type Place = NonNullable<NextPlace["opened"]>

/** The response a route's condition is asked about, or `null` when a deadline ended the step. */
function routeResponse(given: PreviewResponse, { step }: Place): ResponseRow | null {
  if (given.decision === "overdue") {
    return null
  }
  return {
    id: "",
    runId: step.runId,
    stepId: step.id,
    orgId: "",
    userId: null,
    personId: null,
    personName: null,
    personEmail: null,
    check: given.check ?? null,
    decision: given.decision,
    note: null,
    data: given.data ?? null,
    private: false,
    sentHash: null,
    createdAt: step.openedAt,
    retractedAt: null
  }
}

/**
 * Who a step's answer must have come from. Nobody can say which of several people would respond, so that's everyone an
 * approval needs, or the only person who could have given another answer.
 */
async function whoSpoke(
  draft: Draft,
  { step, assignments }: Place,
  decision: Outcome,
  check: string | undefined
): Promise<readonly Party[]> {
  const count = await countStep(draft.engine.identity, { ...draft, step, assignments, responses: [] })
  if (decision === "approve") {
    return count.needed
  }
  return decision !== "overdue" && check === undefined && count.waiting?.length === 1 ? count.waiting : []
}

/** Follows a flow without starting it, supposing everyone approves unless `responses` says otherwise. */
export async function preview(config: Config, context: Context, given: PreviewInput): Promise<FlowPreview> {
  const { responses = [], ...input } = given
  const { subjectType, subjectId, spot = "", flow } = input
  await requireStarter(config, context, { subjectType, subjectId, spot, flow })
  // The same hook as `start`, so it follows the facts the app would give the run.
  const changed = await runHook(
    config.options.hooks?.before?.start,
    { input: await withVersion(config, context, input), author: context.author, context },
    inputs.start
  )
  const start = await prepareStart(config, context, { ...changed, subjectType, subjectId, spot: input.spot, flow })
  const draft = draftOf(engineOf(config, context), newRun(start, context.now, ""))
  const left = [...responses]
  const places: { place: Place; decision: Outcome | null }[] = []
  const passed = new Set<Place["step"]>()
  let next = await withAppErrors(async () => findStart(draft))
  for (;;) {
    for (const step of next.passedOver) {
      passed.add(step)
      places.push({ place: { step, assignments: [], short: [] }, decision: null })
    }
    const { move, opened } = next
    if (!opened) {
      return { steps: await describe(), state: move.at === "end" ? move.state : null }
    }
    const { step } = opened
    const index = left.findIndex((one) => one.step === step.key)
    const [response = { step: step.key, decision: "approve" }] = index === -1 ? [] : left.splice(index, 1)
    const { decision, check } = response
    const staysOpen = decision === "overdue" && writtenRoutes(getStep(draft.plan, step.key), "overdue").length === 0
    if (opened.short.length > 0 || staysOpen || places.length >= maxSteps) {
      places.push({ place: opened, decision: null })
      return { steps: await describe(), state: null }
    }
    places.push({ place: opened, decision })
    if (draft.run.definition.separate) {
      const spoke = await whoSpoke(draft, opened, decision, check)
      draft.spoken = [...draft.spoken, ...spoke.map((party) => ({ party, step: step.key }))]
    }
    draft.step = step
    draft.run.progress = move.progress
    next = await withAppErrors(async () => findNextPlace(draft, step, decision, routeResponse(response, opened)))
  }

  async function describe(): Promise<PreviewStep[]> {
    const users = await usersById(context, [
      starterOf(draft.run),
      ...places.flatMap(({ place }) => place.assignments.map(partyOf))
    ])
    return places.map(({ place: { step, assignments, short }, decision }) => ({
      key: step.key,
      name: stepInfo(step, getStep(draft.plan, step.key)).name,
      passedOver: passed.has(step),
      people: assignments
        .map(partyOf)
        .filter(isSomeone)
        .map((party) => toRunPerson(party, users, false)),
      roles: assignments.flatMap(({ role }) => role ?? []),
      checks: assignments.flatMap(({ check }) => check ?? []),
      dueAt: step.dueAt,
      blocked: short.length > 0,
      decision
    }))
  }
}
