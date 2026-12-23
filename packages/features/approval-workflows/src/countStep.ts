import type { Identity } from "better-apps"
import { countBallots, isMet, needsEveryone, type Asked, type Ballots } from "./decideStep.js"
import { getStep, keyOf, type PeopleRequirement, type Requirement } from "./flow.js"
import { limits } from "./limits.js"
import { askedAt, hasClosedVote, type LoadedRun } from "./loadRun.js"
import {
  addressesAmong,
  isSamePerson,
  isSomeone,
  partyOf,
  starterOf,
  uniqueParties,
  userParty,
  type Addresses,
  type Party
} from "./people.js"
import type { AssignmentRow, StepRow, VoteTotals } from "./schema.js"

/** How a step stands: what each requirement has so far, those with too few people left, and its votes. */
export type Count = {
  asked: readonly Asked[]
  short: readonly string[]
  votes: VoteTotals[]
  /** Everyone who could still respond, or `null` when nobody knows. */
  waiting: readonly Party[] | null
  /** Those of them it can't be approved without. */
  needed: readonly Party[]
}

/** Who has a role: all of them, or `null` when nobody can say, and whether one user does. */
type RoleHolders = { members: readonly Party[] | null; has: (userId: string) => boolean }

async function readRole(
  identity: Identity,
  orgId: string | null,
  role: string,
  responders: readonly string[]
): Promise<RoleHolders> {
  const listed = await identity.listMembers?.({ orgId, role, limit: limits.people })
  if (listed && !listed.hasMore) {
    const userIds = new Set(listed.userIds)
    return { members: listed.userIds.map(userParty), has: (userId) => userIds.has(userId) }
  }
  // Nobody can say how many have the role, but whoever has responded can still be checked.
  const actors = responders.length > 0 ? await identity.getActorsFor(responders, orgId) : []
  const holders = new Set(actors.filter(({ roles }) => roles.includes(role)).map(({ userId }) => userId))
  return { members: null, has: (userId) => holders.has(userId) }
}

/**
 * Whether a requirement leaves someone out: the person who started the run, unless their own approval counts at the step,
 * and in a `separate` flow whoever responded at a different one. A requirement that asks the person who started the run
 * always takes them.
 */
export function isLeftOut(
  { run, plan, spoken }: Pick<LoadedRun, "run" | "plan" | "spoken">,
  stepKey: string,
  requirement: Requirement,
  party: Party,
  addresses: Addresses
): boolean {
  if ("starter" in requirement) {
    return false
  }
  return (
    (!getStep(plan, stepKey).selfApproval && isSamePerson(starterOf(run), party, addresses)) ||
    spoken.some((other) => other.step !== stepKey && isSamePerson(other.party, party, addresses))
  )
}

/** Counts what's been said at a step. */
export async function countStep(
  identity: Identity,
  loaded: Omit<LoadedRun, "step"> & { step: StepRow }
): Promise<Count> {
  const { run, plan, step, assignments, responses, spoken } = loaded
  const spoke = responses.flatMap((response) => {
    const party = partyOf(response)
    return isSomeone(party) ? [{ party, decision: response.decision }] : []
  })
  const responders = spoke.flatMap(({ party }) => party.userId ?? [])
  const roles = new Map<string, RoleHolders>()
  for (const { role } of assignments) {
    if (role !== null && !roles.has(role)) {
      roles.set(role, await readRole(identity, run.orgId || null, role, responders))
    }
  }
  const members = [...roles.values()].flatMap((holders) => holders.members ?? [])
  const addresses = await addressesAmong(
    identity,
    [
      starterOf(run),
      ...assignments.map(partyOf),
      ...members,
      ...spoke.map(({ party }) => party),
      ...spoken.map(({ party }) => party)
    ].filter(isSomeone)
  )

  const tally = (requirement: PeopleRequirement): { ballots: Ballots; candidates: Party[] } => {
    const rows = assignments.filter((row) => row.requirement === keyOf(requirement))
    const named = rows.map(partyOf).filter(isSomeone)
    const holders = rows.flatMap(({ role }) => (role === null ? [] : (roles.get(role) ?? [])))
    const isAsked = (party: Party) =>
      !isLeftOut(loaded, step.key, requirement, party, addresses) &&
      (named.some((one) => isSamePerson(one, party, addresses)) ||
        holders.some(({ has }) => party.userId !== null && has(party.userId)))
    const counted = spoke.filter(({ party }) => isAsked(party))
    const isUnknown = holders.some((holder) => holder.members === null)
    const candidates = uniqueParties(
      [...named, ...holders.flatMap((holder) => holder.members ?? [])],
      addresses
    ).filter((party) => isAsked(party) && !spoke.some((other) => isSamePerson(other.party, party, addresses)))
    const saying = (decision: string) => counted.filter((one) => one.decision === decision).length
    return {
      ballots: {
        approved: saying("approve"),
        rejected: saying("reject"),
        abstained: saying("abstain"),
        waiting: isUnknown ? null : candidates.length
      },
      candidates
    }
  }

  const waiting: Party[] = []
  const needed: Party[] = []
  let isAnyUnknown = false
  const asked = askedAt(plan, step).map((requirement): Asked => {
    if (!("check" in requirement)) {
      const { ballots, candidates } = tally(requirement)
      waiting.push(...candidates)
      needed.push(...(needsEveryone(requirement, ballots) ? candidates : []))
      isAnyUnknown ||= ballots.waiting === null
      return { requirement, ballots }
    }
    const decision = responses.find(({ check }) => check === requirement.check)?.decision
    return { requirement, decision: decision === "approve" || decision === "reject" ? decision : null }
  })
  return {
    asked,
    short: asked.flatMap((one) =>
      "ballots" in one && countBallots(one.requirement, one.ballots, false) === "short" ? [keyOf(one.requirement)] : []
    ),
    votes: asked.flatMap((one) =>
      "ballots" in one && one.requirement.vote
        ? [
            {
              requirement: keyOf(one.requirement),
              approved: one.ballots.approved,
              rejected: one.ballots.rejected,
              abstained: one.ballots.abstained
            }
          ]
        : []
    ),
    waiting: isAnyUnknown ? null : uniqueParties(waiting, addresses),
    needed: uniqueParties(needed, addresses)
  }
}

/**
 * What an open step has all the answers for while it waits for something else. In a closed vote that would say how it's
 * going, so nothing counts as met there.
 */
export async function metRequirements(identity: Identity, loaded: LoadedRun): Promise<ReadonlySet<string>> {
  const { plan, step, responses } = loaded
  if (step?.state !== "open" || step.asked.length < 2 || responses.length === 0 || hasClosedVote(plan, step)) {
    return new Set()
  }
  const { asked } = await countStep(identity, { ...loaded, step })
  return new Set(asked.filter(isMet).map(({ requirement }) => keyOf(requirement)))
}

/** The rows of an open step that still need an answer. */
export async function findWaiting(identity: Identity, loaded: LoadedRun): Promise<AssignmentRow[]> {
  const met = await metRequirements(identity, loaded)
  return loaded.assignments.filter(({ open, requirement }) => open && !met.has(requirement))
}
