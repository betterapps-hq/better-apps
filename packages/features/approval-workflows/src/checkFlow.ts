import {
  isAlwaysTaken,
  isEnd,
  keyOf,
  outcomes,
  planFlow,
  voteOf,
  writtenRoutes,
  type Count,
  type Deadline,
  type Flow,
  type Outcome,
  type PeopleRequirement,
  type Plan,
  type Quorum,
  type Requirement,
  type Step,
  type Validity
} from "./flow.js"
import { findEndlessLoop, findLoopholes, findReachable } from "./flowSafety.js"

/** The names a flow can use, from the app's configuration. */
export type KnownNames = {
  groups: ReadonlySet<string>
  conditions: ReadonlySet<string>
  checks: ReadonlySet<string>
}

/** Something wrong with a flow, and the step it's about when there's one. */
export type FlowProblem = {
  /** The step's key. */
  step: string | null
  /** What's wrong, in words. */
  message: string
}

export const flowLimits = { steps: 50, requirements: 10, people: 100, routeMax: 20 } as const

const keyPattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

const refusals: Record<Exclude<Outcome, "approve">, string> = {
  reject: "a rejection",
  changes: "a request for changes",
  overdue: "a missed deadline"
}

function isWhole(value: number, min: number, max = Number.MAX_SAFE_INTEGER): boolean {
  return Number.isInteger(value) && value >= min && value <= max
}

function findRepeated(values: readonly string[]): readonly string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))]
}

function quote(keys: readonly string[]): string {
  return keys.map((key) => `"${key}"`).join(", then ")
}

function isShare(value: Count | Quorum): value is { share: number } {
  return typeof value === "object"
}

function checkCounting(requirement: PeopleRequirement): readonly string[] {
  const { count } = requirement
  const quorum = voteOf(requirement)?.quorum
  const key = keyOf(requirement)
  const messages: string[] = []
  if (typeof count === "number" && !isWhole(count, 1)) {
    messages.push(`The \`count\` of "${key}" must be a whole number, at least 1.`)
  }
  if (typeof quorum === "number" && !isWhole(quorum, 0)) {
    messages.push(`The \`quorum\` of "${key}" must be a whole number, at least 0.`)
  }
  for (const value of [count, quorum]) {
    if (value !== undefined && isShare(value) && !(value.share > 0 && value.share <= 1)) {
      messages.push(`A \`share\` of "${key}" must be more than 0 and at most 1.`)
    }
  }
  if ("people" in requirement) {
    const { length } = requirement.people
    if (!isWhole(length, 1, flowLimits.people)) {
      messages.push(`"${key}" must list from 1 to ${flowLimits.people} people.`)
    } else if (typeof count === "number" && count > length) {
      messages.push(`"${key}" needs ${count} approvals and lists fewer people than that.`)
    }
  }
  return messages
}

function checkRequirement(requirement: Requirement, names: KnownNames): readonly string[] {
  const messages: string[] = []
  if (requirement.when !== undefined && !names.conditions.has(requirement.when)) {
    messages.push(`There's no condition called "${requirement.when}".`)
  }
  if ("check" in requirement) {
    return names.checks.has(requirement.check)
      ? messages
      : [...messages, `There's no check called "${requirement.check}".`]
  }
  if ("group" in requirement && !names.groups.has(requirement.group)) {
    messages.push(`There's no group called "${requirement.group}".`)
  }
  return [...messages, ...checkCounting(requirement)]
}

function checkDeadline({ dueAfter, remindBefore, remindEvery }: Deadline): readonly string[] {
  const messages: string[] = []
  if (!isWhole(dueAfter, 1)) {
    messages.push("`dueAfter` must be a whole number of seconds, at least 1.")
  }
  if (remindBefore !== undefined && !isWhole(remindBefore, 1, dueAfter - 1)) {
    messages.push("`remindBefore` must be a whole number of seconds, less than `dueAfter`.")
  }
  if (remindEvery !== undefined && !isWhole(remindEvery, 1)) {
    messages.push("`remindEvery` must be a whole number of seconds, at least 1.")
  }
  return messages
}

function checkValidity(valid: Validity): readonly FlowProblem[] {
  const messages: string[] = []
  if (!isWhole(valid.for, 1)) {
    messages.push("`valid.for` must be a whole number of seconds, at least 1.")
  }
  if (valid.remindBefore !== undefined && !isWhole(valid.remindBefore, 1, valid.for - 1)) {
    messages.push("`valid.remindBefore` must be a whole number of seconds, less than `valid.for`.")
  }
  return messages.map((message) => ({ step: null, message }))
}

/** Whether a deadline settles this step by itself, because silence decides its only requirement. */
function isSettledBySilence({ requires: [only, ...others] }: Step): boolean {
  return only !== undefined && others.length === 0 && !("check" in only) && voteOf(only)?.quorum === 0
}

function checkTiming(step: Step): readonly string[] {
  const overdue = writtenRoutes(step, "overdue")
  const last = overdue.at(-1)
  const hasQuorum = step.requires.some(
    (requirement) => !("check" in requirement) && voteOf(requirement)?.quorum !== undefined
  )
  const messages: string[] = []
  if (!step.deadline && (last || hasQuorum)) {
    messages.push(`${last ? "An `overdue` route" : "A `quorum`"} needs a \`deadline\`.`)
  }
  if (last && !isAlwaysTaken(last)) {
    messages.push(
      "The last `overdue` route can't have a `when` or a `max`, so a missed deadline always leads somewhere."
    )
  }
  if (hasQuorum && !last && !isSettledBySilence(step)) {
    messages.push("Say where `overdue` leads, for when too few people vote.")
  }
  return messages
}

function checkRoutes(step: Step, plan: Plan, names: KnownNames): readonly string[] {
  return outcomes.flatMap((outcome) => {
    const routes = writtenRoutes(step, outcome)
    const always = routes.findIndex(isAlwaysTaken)
    const messages = routes.flatMap(({ to, when, max }) => [
      ...(isEnd(to) || plan.steps.has(to) ? [] : [`\`${outcome}\` leads to "${to}", which isn't a step.`]),
      ...(when === undefined || names.conditions.has(when) ? [] : [`There's no condition called "${when}".`]),
      ...(max === undefined || isWhole(max, 1, flowLimits.routeMax)
        ? []
        : [`A route's \`max\` must be a whole number from 1 to ${flowLimits.routeMax}.`])
    ])
    return always === -1 || always === routes.length - 1
      ? messages
      : [...messages, `Nothing can follow the \`${outcome}\` route to "${routes[always]?.to}", which is always taken.`]
  })
}

function checkStep(step: Step, plan: Plan, names: KnownNames): readonly string[] {
  const isDetour = !plan.order.includes(step.key)
  return [
    ...(isEnd(step.key) ? [`A step can't be called "${step.key}", which is where a run ends.`] : []),
    ...(isEnd(step.key) || keyPattern.test(step.key)
      ? []
      : ["A step's `key` must be lowercase words joined by hyphens, such as `client-review`."]),
    ...(isWhole(step.requires.length, 1, flowLimits.requirements)
      ? []
      : [`A step must have from 1 to ${flowLimits.requirements} requirements.`]),
    ...findRepeated(step.requires.map(keyOf)).map((key) => `Two requirements are called "${key}". Give one a \`key\`.`),
    ...step.requires.flatMap((requirement) => checkRequirement(requirement, names)),
    ...(step.deadline ? checkDeadline(step.deadline) : []),
    ...checkTiming(step),
    ...checkRoutes(step, plan, names),
    ...(step.revises && step.requires.some((requirement) => "check" in requirement)
      ? [
          "A step that `revises` can't wait on a check, because the record can change after it responds. Use another step."
        ]
      : []),
    ...(isDetour && !writtenRoutes(step, "approve").some(isAlwaysTaken)
      ? ["A detour must say where `approve` leads, with a route that has no `when` or `max`."]
      : [])
  ]
}

/** What's wrong with how the steps fit together. The steps themselves must be right. */
function checkWhole(plan: Plan): readonly FlowProblem[] {
  const reachable = findReachable(plan)
  const loop = findEndlessLoop(plan)
  return [
    ...[...plan.steps.keys()]
      .filter((key) => key !== "starter" && !reachable.has(key))
      .map((step) => ({ step, message: "No route leads to this step." })),
    ...(reachable.has("approved") ? [] : [{ step: null, message: "No route leads to `approved`." }]),
    ...findLoopholes(plan).map(({ step, outcome, through }) => ({
      step,
      message:
        `After ${refusals[outcome]} here, the run could be approved through ${quote(through)} with nobody agreeing ` +
        "besides the person who started it."
    })),
    ...(loop
      ? [
          {
            step: loop[0] ?? null,
            message: `A run could go round ${quote(loop)} for ever with nobody responding. Give a route there a \`max\`.`
          }
        ]
      : [])
  ]
}

/** Everything wrong with a flow, so it can all be fixed at once. A flow with no problems is safe to run. */
export function checkFlow(flow: Flow, names: KnownNames): readonly FlowProblem[] {
  const steps = [...flow.steps, ...(flow.detours ?? [])]
  if (flow.steps.length === 0 || steps.length > flowLimits.steps) {
    return [{ step: null, message: `A flow must have from 1 to ${flowLimits.steps} steps.` }]
  }
  const repeated = findRepeated(steps.map((step) => step.key))
  if (repeated.length > 0) {
    return repeated.map((step) => ({ step, message: `Two steps are called "${step}".` }))
  }
  const plan = planFlow(flow)
  const problems = [
    ...(flow.valid ? checkValidity(flow.valid) : []),
    ...steps.flatMap((step) => checkStep(step, plan, names).map((message) => ({ step: step.key, message })))
  ]
  return problems.length > 0 ? problems : checkWhole(plan)
}
