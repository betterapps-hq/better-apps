import {
  getStep,
  isEnd,
  outcomes,
  routesFor,
  voteOf,
  type Outcome,
  type Plan,
  type Requirement,
  type Route,
  type Step
} from "./flow.js"

type Edge = { outcome: Outcome; route: Route }

/** Whether only a person can meet or lose this. A quorum of 0 lets silence do both once the deadline passes. */
function needsPerson(requirement: Requirement): boolean {
  return !("check" in requirement) && voteOf(requirement)?.quorum !== 0
}

function canAskForChanges(requirement: Requirement): boolean {
  return "check" in requirement || voteOf(requirement) === undefined
}

/** Every way a step can lead somewhere, leaving out what nobody there can say. */
function edgesFrom(plan: Plan, step: Step): readonly Edge[] {
  return outcomes
    .filter((outcome) => outcome !== "changes" || step.requires.some(canAskForChanges))
    .flatMap((outcome) => routesFor(plan, step, outcome).map((route) => ({ outcome, route })))
}

/** Whether a step's approval always means that someone besides the person who started the run approved. */
function asksSomeoneElse(step: Step): boolean {
  return (
    !step.selfApproval &&
    step.requires.some(
      (requirement) => requirement.when === undefined && needsPerson(requirement) && !("starter" in requirement)
    )
  )
}

/** Whether a step can end this way without a person doing anything. */
function canRunByItself(step: Step, outcome: Outcome): boolean {
  switch (outcome) {
    case "approve":
      return !step.requires.some((requirement) => requirement.when === undefined && needsPerson(requirement))
    case "reject":
      return !step.requires.every(needsPerson)
    case "changes":
      return step.requires.some((requirement) => "check" in requirement)
    case "overdue":
      return true
  }
}

/** Every place a run can get to, including where it ends. */
export function findReachable(plan: Plan): ReadonlySet<string> {
  const reached = new Set([plan.first])
  for (const place of reached) {
    if (!isEnd(place)) {
      for (const { route } of edgesFrom(plan, getStep(plan, place))) {
        reached.add(route.to)
      }
    }
  }
  return reached
}

/** The steps a run could be approved through after `refused` turns it down, with nobody else having to agree. */
function findWayAround(plan: Plan, refused: string, start: string): readonly string[] | undefined {
  const paths: string[][] = [[start]]
  const seen = new Set([start])
  for (const path of paths) {
    const key = path.at(-1) ?? start
    // Going back to the step that refused asks it again.
    if (key === refused || isEnd(key)) {
      continue
    }
    const step = getStep(plan, key)
    for (const { outcome, route } of edgesFrom(plan, step)) {
      if (outcome === "approve" && asksSomeoneElse(step)) {
        continue
      }
      if (route.to === "approved") {
        return path
      }
      if (!seen.has(route.to)) {
        seen.add(route.to)
        paths.push([...path, route.to])
      }
    }
  }
  return undefined
}

/** A refusal that a run can get around, such as by the person who started it filing an appeal. */
export type Loophole = { step: string; outcome: Exclude<Outcome, "approve">; through: readonly string[] }

export function findLoopholes(plan: Plan): readonly Loophole[] {
  const loopholes: Loophole[] = []
  for (const step of plan.steps.values()) {
    for (const { outcome, route } of edgesFrom(plan, step)) {
      // The flow can say that the refusal itself approves the run, such as a booking accepted by silence.
      if (outcome === "approve" || isEnd(route.to)) {
        continue
      }
      const through = findWayAround(plan, step.key, route.to)
      if (through) {
        loopholes.push({ step: step.key, outcome, through })
      }
    }
  }
  return loopholes
}

/** Steps that could send a run round for ever with no person doing anything, or nothing when there are none. */
export function findEndlessLoop(plan: Plan): readonly string[] | undefined {
  const finished = new Set<string>()
  const follow = (key: string, path: readonly string[]): readonly string[] | undefined => {
    if (path.includes(key)) {
      return path.slice(path.indexOf(key))
    }
    if (isEnd(key) || finished.has(key)) {
      return undefined
    }
    const step = getStep(plan, key)
    for (const { outcome, route } of edgesFrom(plan, step)) {
      if (route.max === undefined && canRunByItself(step, outcome)) {
        const loop = follow(route.to, [...path, key])
        if (loop) {
          return loop
        }
      }
    }
    finished.add(key)
    return undefined
  }
  for (const key of plan.steps.keys()) {
    const loop = follow(key, [])
    if (loop) {
      return loop
    }
  }
  return undefined
}
