import { beforeAll, describe, expect, it } from "vite-plus/test"
import { names } from "../test/flows.js"
import { checkFlow } from "./checkFlow.js"
import { decideStep, type Asked, type Ballots } from "./decideStep.js"
import {
  getStep,
  keyOf,
  outcomes,
  planFlow,
  type Detour,
  type Flow,
  type Outcome,
  type Requirement,
  type Route,
  type Routes,
  type Step
} from "./flow.js"
import { changeRun, moveRun, startRun, type AskCondition, type Move } from "./moveRun.js"
import { canAskAgain, wasSentBack } from "./repeats.js"
import type { StepState } from "./schema.js"

/** Random numbers that are the same on every run, so a failure can be repeated. */
function createRandom(seed: number) {
  let state = seed
  const below = (limit: number) => {
    state = (state * 48_271) % 2_147_483_647
    return state % limit
  }
  const pick = <T>(first: T, ...rest: readonly T[]): T => [first, ...rest][below(rest.length + 1)] ?? first
  return { below, pick, chance: (oneIn: number) => below(oneIn) === 0 }
}

type Random = ReturnType<typeof createRandom>

function randomFlow(random: Random): Flow {
  const keys = ["a", "b", "c", "d", "e"].slice(0, 2 + random.below(4))
  const listed = 1 + random.below(keys.length)
  const condition = () => random.pick("structural", "overLimit")
  const requirement = (key: string): Requirement => {
    const when = random.chance(3) ? condition() : undefined
    return random.pick<Requirement>(
      { key, when, group: "legal" },
      { key, when, group: "legal", count: "all" },
      { key, when, starter: true },
      { key, when, check: "brand" },
      { key, when, group: "committee", vote: { quorum: "majority" } },
      { key, when, group: "committee", count: "all", vote: { quorum: 0 } }
    )
  }
  const place = () => random.pick("approved", "rejected", "starter", ...keys)
  /** Routes that are laid out properly, so only the rules about safety can refuse the flow. */
  const routes = (): Routes => {
    const some = random.pick<Route>({ to: place(), max: 1 + random.below(2) }, { to: place(), when: condition() })
    return random.chance(3) ? [some, place()] : place()
  }
  const step = (key: string): Step => {
    const requires = random.chance(3) ? [requirement("first"), requirement("second")] : [requirement("first")]
    const isVote = requires.some((one) => !("check" in one) && one.vote)
    const on = Object.fromEntries(
      outcomes
        .filter((outcome) => random.chance(3) || (outcome === "overdue" && isVote))
        .map((outcome) => [outcome, routes()])
    )
    return { key, requires, on, deadline: { dueAfter: 60 }, selfApproval: random.chance(4) }
  }
  return {
    name: "Random",
    steps: keys.slice(0, listed).map(step),
    detours: keys.slice(listed).map((key): Detour => {
      const detour = step(key)
      return { ...detour, on: { ...detour.on, approve: random.pick("approved", ...keys) } }
    })
  }
}

/** Flows that pass every check, which are the ones an app could run. */
function safeFlows(random: Random, count: number): readonly Flow[] {
  const flows: Flow[] = []
  while (flows.length < count) {
    const flow = randomFlow(random)
    if (checkFlow(flow, names).length === 0) {
      flows.push(flow)
    }
  }
  return flows
}

type Ending = { outcome: Outcome; approvedBy: ReadonlySet<"starter" | "someone else"> }

/**
 * Plays out one step: people, checks and its deadline act in a random order until it's decided. Returns nothing when it
 * waits for ever, such as for people when only programs and time are allowed to act.
 */
function playStep(random: Random, step: Step, asked: readonly string[], withPeople: boolean): Ending | undefined {
  const approvedBy = new Set<"starter" | "someone else">()
  const state = step.requires
    .filter((requirement) => asked.includes(keyOf(requirement)))
    .map((requirement) => ({
      requirement,
      decision: null as "approve" | "reject" | null,
      ballots: { approved: 0, rejected: 0, abstained: 0, waiting: "starter" in requirement ? 1 : 3 }
    }))
  const stand = (isDue: boolean) =>
    decideStep(
      step,
      state.map(({ requirement, decision, ballots }): Asked =>
        "check" in requirement ? { requirement, decision } : { requirement, ballots }
      ),
      isDue
    )
  for (let turn = 0; ; turn++) {
    const one = random.pick(state[0], ...state)
    // However little anyone does, the deadline comes.
    if (!one || turn === 12 || random.chance(5)) {
      const due = stand(true)
      return due === "open" || due === "blocked" ? undefined : { outcome: due, approvedBy }
    }
    if ("check" in one.requirement) {
      if (random.chance(4)) {
        return { outcome: "changes", approvedBy }
      }
      one.decision = random.pick("approve", "reject")
    } else if (withPeople && one.ballots.waiting > 0) {
      if (!one.requirement.vote && random.chance(6)) {
        return { outcome: "changes", approvedBy }
      }
      const said = random.pick<Exclude<keyof Ballots, "waiting">>("approved", "approved", "rejected", "abstained")
      one.ballots = { ...one.ballots, [said]: one.ballots[said] + 1, waiting: one.ballots.waiting - 1 }
      if (said === "approved") {
        // At a step with `selfApproval`, any approval could be the starter's own.
        approvedBy.add("starter" in one.requirement || step.selfApproval ? "starter" : "someone else")
      }
    }
    const standing = stand(false)
    if (standing !== "open" && standing !== "blocked") {
      return { outcome: standing, approvedBy }
    }
  }
}

const isRefusal = (outcome: Outcome) => outcome !== "approve"

describe("random flows that pass every check", () => {
  let flows: readonly Flow[] = []
  beforeAll(() => {
    flows = safeFlows(createRandom(20_261_222), 500)
  })

  it("are never approved after a refusal unless someone besides the starter agrees, or it's asked again", async () => {
    const random = createRandom(3)
    const mistakes: unknown[] = []
    let approvals = 0
    for (const flow of flows) {
      const plan = planFlow(flow)
      const ask: AskCondition = async () => random.chance(2)
      for (let run = 0; run < 30; run++) {
        const refusedBy = new Set<string>()
        let last: { step: string; outcome: Outcome } | undefined
        let move: Move = await startRun(plan, ask)
        for (;;) {
          for (const key of [...move.passedOver, ...(move.at === "step" ? [move.step] : [])]) {
            refusedBy.delete(key)
          }
          if (move.at !== "step") {
            break
          }
          const { step, progress } = move
          const ending = playStep(random, getStep(plan, step), progress.asked[step] ?? [], true)
          const next = ending && (await moveRun(plan, { step, outcome: ending.outcome, progress }, ask))
          if (!ending || !next) {
            break
          }
          if (isRefusal(ending.outcome)) {
            refusedBy.add(step)
          } else if (ending.approvedBy.has("someone else")) {
            refusedBy.clear()
          }
          last = { step, outcome: ending.outcome }
          move = next
        }
        if (move.at === "end" && move.state === "approved") {
          approvals++
          // A step's own refusal can still lead to `approved`, such as a booking accepted by silence.
          if (last && isRefusal(last.outcome) && move.passedOver.length === 0) {
            refusedBy.delete(last.step)
          }
          if (refusedBy.size > 0) {
            mistakes.push({ flow, refusedBy })
          }
        }
      }
    }
    expect(mistakes).toEqual([])
    expect(approvals).toBeGreaterThan(1_000)
  })

  it("never get back to where they were when no person does anything", async () => {
    const random = createRandom(7)
    const mistakes: unknown[] = []
    let longest = 0
    for (const flow of flows) {
      const plan = planFlow(flow)
      const ask: AskCondition = async () => random.chance(2)
      for (let run = 0; run < 30; run++) {
        const states = new Set<string>()
        let move: Move = await startRun(plan, ask)
        while (move.at === "step") {
          const { step, progress } = move
          // At the same step with every route taken as often as before, whatever happened since could happen for ever.
          const state = JSON.stringify([step, Object.entries(progress.taken).sort()])
          if (states.has(state)) {
            mistakes.push({ flow, state })
            break
          }
          states.add(state)
          const ending = playStep(random, getStep(plan, step), progress.asked[step] ?? [], false)
          const next = ending && (await moveRun(plan, { step, outcome: ending.outcome, progress }, ask))
          if (!next) {
            break
          }
          move = next
        }
        longest = Math.max(longest, states.size)
      }
    }
    expect(mistakes).toEqual([])
    expect(longest).toBeGreaterThan(5)
  })

  it("are never approved without a review that a change to the record made necessary", async () => {
    const random = createRandom(99)
    const mistakes: unknown[] = []
    let reviews = 0
    for (const flow of flows) {
      const plan = planFlow(flow)
      for (let run = 0; run < 20; run++) {
        const facts = new Map([
          ["structural", random.chance(2)],
          ["overLimit", random.chance(2)]
        ])
        const ask: AskCondition = async (condition) => facts.get(condition) ?? false
        const seen = new Map<string, ReadonlySet<string>>()
        const applies = (key: string) =>
          getStep(plan, key)
            .requires.filter(({ when }) => when === undefined || facts.get(when))
            .map(keyOf)
        const visit = (to: Move) => {
          for (const key of [...to.passedOver, ...(to.at === "step" ? [to.step] : [])]) {
            seen.set(key, new Set(applies(key)))
          }
        }
        let move: Move = await startRun(plan, ask)
        visit(move)
        while (move.at === "step") {
          if (random.chance(3)) {
            facts.set(random.pick("structural", "overLimit"), random.chance(2))
            const changed = await changeRun(plan, { ...move, isOpen: true, keepPlace: run % 2 === 0 }, ask)
            if (changed.at === "same") {
              move = { ...move, progress: changed.progress, passedOver: [] }
            } else {
              move = changed
              visit(move)
            }
            continue
          }
          const { step, progress } = move
          const ending = playStep(random, getStep(plan, step), progress.asked[step] ?? [], true)
          const next = ending && (await moveRun(plan, { step, outcome: ending.outcome, progress }, ask))
          if (!next) {
            break
          }
          move = next
          visit(move)
        }
        if (move.at === "end" && move.state === "approved") {
          for (const key of plan.order.filter((listed) => seen.has(listed))) {
            reviews++
            const missed = applies(key).filter((requirement) => !seen.get(key)?.has(requirement))
            if (missed.length > 0) {
              mistakes.push({ flow, key, missed })
            }
          }
        }
      }
    }
    expect(mistakes).toEqual([])
    expect(reviews).toBeGreaterThan(1_000)
  })

  it(
    "never take an answer for a repeat when its check is asked again with nobody sending the run back",
    { timeout: 30_000 },
    async () => {
      const random = createRandom(41)
      const states = {
        approve: "approved",
        reject: "rejected",
        changes: "changesRequested",
        overdue: "overdue"
      } as const
      const mistakes: unknown[] = []
      let repeats = 0
      const checked = safeFlows(random, 3_000).filter((one) => JSON.stringify(one).includes("brand"))
      for (const flow of checked) {
        const plan = planFlow(flow)
        const ask: AskCondition = async () => random.chance(2)
        for (let run = 0; run < 30; run++) {
          const path: { key: string; state: StepState; asksCheck: boolean }[] = []
          let move: Move = await startRun(plan, ask)
          while (move.at === "step" && path.length < 40) {
            const { step: key, progress, passedOver } = move
            path.push(...passedOver.map((over) => ({ key: over, state: "passedOver" as const, asksCheck: false })))
            const asked = progress.asked[key] ?? []
            const asksCheck = getStep(plan, key).requires.some((one) => "check" in one && asked.includes(keyOf(one)))
            const ending = playStep(random, getStep(plan, key), asked, true)
            path.push({ key, state: ending ? states[ending.outcome] : "open", asksCheck })
            const next = ending && (await moveRun(plan, { step: key, outcome: ending.outcome, progress }, ask))
            if (!next) {
              break
            }
            move = next
          }
          for (const [start, { key: own, asksCheck }] of path.entries()) {
            if (!asksCheck || canAskAgain(plan, own, "brand")) {
              continue
            }
            // The answer was given at `own`. Follow the run from there until someone sends it back.
            for (let now = start + 1; now < path.length; now++) {
              if (wasSentBack(plan, own, path.slice(start, now + 1))) {
                break
              }
              if (path[now]?.asksCheck) {
                mistakes.push({ flow, path, own })
                break
              }
              repeats++
            }
          }
        }
      }
      expect(mistakes).toEqual([])
      expect(repeats).toBeGreaterThan(1_000)
    }
  )
})
