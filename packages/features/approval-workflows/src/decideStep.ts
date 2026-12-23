import {
  countOf,
  voteOf,
  writtenRoutes,
  type CheckRequirement,
  type Count,
  type Outcome,
  type PeopleRequirement,
  type Quorum,
  type Step
} from "./flow.js"

/**
 * What the people a requirement asks have said, as numbers. It leaves out anyone who can't respond, such as the person who
 * started the run.
 */
export type Ballots = {
  approved: number
  rejected: number
  abstained: number
  /**
   * Who could still respond, or `null` when nobody knows, such as everyone with a role the identity provider can't list.
   * Then only a number of approvals can be met, and anything else is short.
   */
  waiting: number | null
}

/** How a requirement stands. `short` is when too few people are left for it to ever be met. */
export type Standing = "met" | "lost" | "short" | "undecided"

/** How many of `total` people a count or a quorum needs. */
function needed(count: Count | Quorum, total: number): number {
  if (count === "all") {
    return total
  }
  if (count === "majority") {
    return Math.floor(total / 2) + 1
  }
  // The small difference keeps two thirds of 3 at 2, when 2 / 3 * 3 isn't exact.
  return typeof count === "number" ? count : Math.max(1, Math.ceil(count.share * total - 1e-9))
}

function countApprovals(count: Count, { approved, rejected, waiting }: Ballots): Standing {
  if (rejected > 0) {
    return "lost"
  }
  if (waiting === null) {
    if (typeof count !== "number") {
      return "short"
    }
    return approved >= count ? "met" : "undecided"
  }
  const people = approved + waiting
  if (people === 0 || (typeof count === "number" && people < count)) {
    return "short"
  }
  return approved >= needed(count, people) ? "met" : "undecided"
}

/** Counts what a requirement's people have said. `isDue` is whether the step's deadline has passed. */
export function countBallots(requirement: PeopleRequirement, ballots: Ballots, isDue: boolean): Standing {
  const count = countOf(requirement)
  const vote = voteOf(requirement)
  if (!vote) {
    return countApprovals(count, ballots)
  }
  const { approved, rejected, abstained, waiting } = ballots
  if (waiting === null) {
    return "short"
  }
  const voted = approved + rejected
  const people = voted + waiting
  const abstentions = vote.quorumCountsAbstentions ? abstained : 0
  if (
    people === 0 ||
    (typeof count === "number" && people < count) ||
    (typeof vote.quorum === "number" && people + abstentions < vote.quorum)
  ) {
    return "short"
  }
  if (vote.quorum !== undefined && voted + abstentions < needed(vote.quorum, people + abstentions)) {
    return "undecided"
  }
  if (approved > 0 && approved >= needed(count, people)) {
    return "met"
  }
  if (approved + waiting < needed(count, people)) {
    return "lost"
  }
  if (!isDue || vote.quorum === undefined) {
    return "undecided"
  }
  // The deadline closes the vote, so whoever hasn't voted is left out. Silence only wins when the flow says so with a
  // quorum of 0, and nobody objecting is what `"all"` asks for.
  const isWon = voted === 0 ? count === "all" && vote.quorum === 0 : approved >= needed(count, voted)
  return isWon ? "met" : "lost"
}

/** A requirement that applies, with what's been said about it so far. */
export type Asked =
  | { requirement: PeopleRequirement; ballots: Ballots }
  | { requirement: CheckRequirement; decision: "approve" | "reject" | null }

function standingOf(asked: Asked, isDue: boolean): Standing {
  if ("ballots" in asked) {
    return countBallots(asked.requirement, asked.ballots, isDue)
  }
  switch (asked.decision) {
    case "approve":
      return "met"
    case "reject":
      return "lost"
    case null:
      return "undecided"
  }
}

/** Whether a requirement has all it needs, before any deadline. */
export function isMet(asked: Asked): boolean {
  return standingOf(asked, false) === "met"
}

/** Whether a requirement can only be met once everyone who could still respond has. */
export function needsEveryone(requirement: PeopleRequirement, ballots: Ballots): boolean {
  const { approved, waiting } = ballots
  if (waiting === null || waiting === 0) {
    return false
  }
  const allButOne = { ...ballots, approved: approved + waiting - 1, waiting: 1 }
  return countBallots(requirement, allButOne, false) !== "met"
}

/**
 * How a step stands: the outcome that decided it, `blocked` when it has nobody left to ask, or `open`. Someone asking for
 * changes ends a step at once, so that isn't counted here.
 */
export function decideStep(
  step: Step,
  asked: readonly Asked[],
  isDue: boolean
): Exclude<Outcome, "changes"> | "blocked" | "open" {
  const before = asked.map((one) => standingOf(one, false))
  if (before.includes("lost")) {
    return "reject"
  }
  // A deadline does nothing while there's nobody to ask.
  if (before.includes("short")) {
    return "blocked"
  }
  const now = isDue ? asked.map((one) => standingOf(one, true)) : before
  if (now.includes("lost")) {
    return "reject"
  }
  if (now.every((standing) => standing === "met")) {
    return "approve"
  }
  return isDue && writtenRoutes(step, "overdue").length > 0 ? "overdue" : "open"
}
