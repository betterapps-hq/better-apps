import { getStep, isEnd, keyOf, routesFor, type Outcome, type Plan, type Step } from "./flow.js"

/** The most steps a run can open or pass over. */
export const maxStepsPerRun = 500

/** Asks one of the app's conditions. When it throws, the run stays where it is. */
export type AskCondition = (condition: string) => Promise<boolean>

/** What a run remembers between steps. */
export type Progress = {
  /** How many steps the run has opened or passed over. */
  opened: number
  /** How often each route with a `max` has been taken since its step last led somewhere without one. */
  taken: Readonly<Record<string, number>>
  /** The keys of the requirements each step asked when the run was last there. None, when it was passed over. */
  asked: Readonly<Record<string, readonly string[]>>
  /** The steps the run was last at before the record changed, which might now ask something they didn't. */
  stale: readonly string[]
}

/** Where a run is after it moves, and the steps it passed over on the way. */
export type Move = { progress: Progress; passedOver: readonly string[] } & (
  | { at: "step"; step: string }
  | { at: "end"; state: "approved" | "rejected" }
  /** The run would open more steps than it can, so an admin has to end it. */
  | { at: "limit" }
)

export const newProgress: Progress = { opened: 0, taken: {}, asked: {}, stale: [] }

async function holds(condition: string, ask: AskCondition): Promise<boolean> {
  const answer: unknown = await ask(condition)
  // An app without types could return nothing, and guessing what that means could skip a review.
  if (typeof answer !== "boolean") {
    throw new Error(`The "${condition}" condition must return true or false.`)
  }
  return answer
}

/** The keys of the requirements that apply to a step now. */
async function whatApplies(step: Step, ask: AskCondition): Promise<readonly string[]> {
  const keys: string[] = []
  for (const requirement of step.requires) {
    if (requirement.when === undefined || (await holds(requirement.when, ask))) {
      keys.push(keyOf(requirement))
    }
  }
  return keys
}

/** Takes the first route that applies, or none when an overdue step stays open. */
async function takeRoute(
  plan: Plan,
  step: Step,
  outcome: Outcome,
  progress: Progress,
  ask: AskCondition
): Promise<{ to: string; progress: Progress } | null> {
  const prefix = `${step.key}/`
  for (const [index, route] of routesFor(plan, step, outcome).entries()) {
    const id = `${prefix}${outcome}/${index}`
    const times = progress.taken[id] ?? 0
    if (route.max !== undefined && times >= route.max) {
      continue
    }
    if (route.when !== undefined && !(await holds(route.when, ask))) {
      continue
    }
    const taken =
      route.max === undefined
        ? Object.fromEntries(Object.entries(progress.taken).filter(([key]) => !key.startsWith(prefix)))
        : { ...progress.taken, [id]: times + 1 }
    return { to: route.to, progress: { ...progress, taken } }
  }
  return null
}

/**
 * After the record changes, the first step before `place` that now asks something it didn't, such as finance once an
 * amount goes over the limit, or else `place`. A detour has no steps before it, so the run is checked once it's back in
 * the list.
 */
async function withoutSkippingReviews(
  plan: Plan,
  place: string,
  progress: Progress,
  ask: AskCondition
): Promise<{ to: string; progress: Progress }> {
  const earlier = place === "approved" ? plan.order : plan.order.slice(0, Math.max(plan.order.indexOf(place), 0))
  const checked = earlier.filter((key) => progress.stale.includes(key))
  for (const key of checked) {
    const before = progress.asked[key] ?? []
    const now = await whatApplies(getStep(plan, key), ask)
    if (now.some((requirement) => !before.includes(requirement))) {
      return { to: key, progress }
    }
  }
  return { to: place, progress: { ...progress, stale: progress.stale.filter((key) => !checked.includes(key)) } }
}

/** Goes to a place, and on from there past every step that asks nobody. */
async function goTo(plan: Plan, place: string, from: Progress, ask: AskCondition): Promise<Move> {
  const passedOver: string[] = []
  let next = { to: place, progress: from }
  for (;;) {
    const { to, progress } = await withoutSkippingReviews(plan, next.to, next.progress, ask)
    if (isEnd(to)) {
      return { at: "end", state: to, progress, passedOver }
    }
    if (progress.opened >= maxStepsPerRun) {
      return { at: "limit", progress, passedOver }
    }
    const step = getStep(plan, to)
    const asked = await whatApplies(step, ask)
    const arrived: Progress = {
      ...progress,
      opened: progress.opened + 1,
      asked: { ...progress.asked, [to]: asked },
      stale: progress.stale.filter((key) => key !== to)
    }
    if (asked.length > 0) {
      return { at: "step", step: to, progress: arrived, passedOver }
    }
    passedOver.push(to)
    const approved = await takeRoute(plan, step, "approve", arrived, ask)
    if (!approved) {
      throw new Error(`The approval of "${to}" leads nowhere.`)
    }
    next = approved
  }
}

/** Starts a run at its flow's first step. */
export async function startRun(plan: Plan, ask: AskCondition): Promise<Move> {
  return goTo(plan, plan.first, newProgress, ask)
}

/**
 * Moves a run on from a step that's decided. Returns `null` when the step is overdue and stays open. `askRoute` asks the
 * conditions on that step's own routes, which can read the response that ended it.
 */
export async function moveRun(
  plan: Plan,
  { step, outcome, progress }: { step: string; outcome: Outcome; progress: Progress },
  ask: AskCondition,
  askRoute: AskCondition = ask
): Promise<Move | null> {
  const next = await takeRoute(plan, getStep(plan, step), outcome, progress, askRoute)
  return next && goTo(plan, next.to, next.progress, ask)
}

/**
 * Sends a run straight to a step or an end. It asks no condition, so every requirement of the step applies and nothing a
 * condition would have added is left out.
 */
export function sendRun(plan: Plan, to: string, progress: Progress): Move {
  if (isEnd(to)) {
    return { at: "end", state: to, progress, passedOver: [] }
  }
  if (progress.opened >= maxStepsPerRun) {
    return { at: "limit", progress, passedOver: [] }
  }
  const arrived: Progress = {
    ...progress,
    opened: progress.opened + 1,
    asked: { ...progress.asked, [to]: getStep(plan, to).requires.map(keyOf) },
    stale: progress.stale.filter((key) => key !== to)
  }
  return { at: "step", step: to, progress: arrived, passedOver: [] }
}

/**
 * Moves a run whose record has changed. Returns the run's progress alone when the step it's at is open and `revises`, since
 * the people there are making the changes and nothing interrupts them. Once they've answered, that was for the old record.
 */
export async function changeRun(
  plan: Plan,
  { step, isOpen, progress, keepPlace }: { step: string; isOpen: boolean; progress: Progress; keepPlace: boolean },
  ask: AskCondition
): Promise<Move | { at: "same"; progress: Progress }> {
  const changed: Progress = { ...progress, stale: Object.keys(progress.asked) }
  if (isOpen && getStep(plan, step).revises) {
    return { at: "same", progress: changed }
  }
  return goTo(plan, keepPlace ? step : plan.first, changed, ask)
}
