import { describe, expect, it } from "vite-plus/test"
import { countBallots, decideStep, needsEveryone, type Ballots, type Standing } from "./decideStep.js"
import type { Count, PeopleRequirement, Quorum, Step } from "./flow.js"

const ballots = (approved: number, rejected: number, abstained: number, waiting: number | null): Ballots => ({
  approved,
  rejected,
  abstained,
  waiting
})

const committee = (quorum?: Quorum, count?: Count): PeopleRequirement => ({
  group: "committee",
  count,
  vote: { quorum }
})

describe("countBallots", () => {
  it("needs one approval by default, and one rejection ends it", () => {
    expect(countBallots({ group: "legal" }, ballots(1, 0, 0, 4), false)).toBe("met")
    expect(countBallots({ group: "legal", count: 2 }, ballots(1, 1, 0, 3), false)).toBe("lost")
  })

  it("counts everyone who's left when someone abstains", () => {
    expect(countBallots({ chosen: "client", count: "all" }, ballots(1, 0, 0, 1), false)).toBe("undecided")
    expect(countBallots({ chosen: "client", count: "all" }, ballots(1, 0, 1, 0), false)).toBe("met")
    expect(countBallots({ group: "legal", count: { share: 2 / 3 } }, ballots(2, 0, 0, 1), false)).toBe("met")
  })

  it("is short when too few people are left to meet it", () => {
    expect(countBallots({ chosen: "client", count: "all" }, ballots(0, 0, 1, 0), false)).toBe("short")
    expect(countBallots({ group: "host" }, ballots(0, 0, 0, 0), true)).toBe("short")
    expect(countBallots({ group: "legal", count: 3 }, ballots(1, 0, 0, 1), false)).toBe("short")
    expect(countBallots(committee(5), ballots(2, 0, 3, 2), false)).toBe("short")
  })

  it("only meets a number when nobody knows who has the role", () => {
    expect(countBallots({ role: "manager" }, ballots(0, 0, 0, null), false)).toBe("undecided")
    expect(countBallots({ role: "manager" }, ballots(1, 0, 0, null), false)).toBe("met")
    expect(countBallots({ role: "board", count: "all" }, ballots(3, 0, 0, null), false)).toBe("short")
    expect(countBallots({ role: "board", vote: true }, ballots(3, 0, 0, null), false)).toBe("short")
  })

  it.each<[string, Ballots, Standing, Standing]>([
    ["two for, one against and four silent is short of the quorum", ballots(2, 1, 0, 4), "undecided", "undecided"],
    ["two for and one against pass once three abstain", ballots(2, 1, 3, 1), "undecided", "met"],
    ["three each is lost when the last member abstains", ballots(3, 3, 1, 0), "lost", "lost"],
    ["three each waits for the last member, and is lost without them", ballots(3, 3, 0, 1), "undecided", "lost"],
    ["four for is enough of seven", ballots(4, 0, 0, 3), "met", "met"]
  ])("counts a committee of seven: %s", (_, cast, before, after) => {
    expect(countBallots(committee("majority"), cast, false)).toBe(before)
    expect(countBallots(committee("majority"), cast, true)).toBe(after)
  })

  it("decides nothing until the quorum has voted, even with a majority already for", () => {
    const requirement = committee({ share: 2 / 3 })
    expect(countBallots(requirement, ballots(5, 0, 0, 4), false)).toBe("undecided")
    expect(countBallots(requirement, ballots(0, 5, 0, 4), true)).toBe("undecided")
    expect(countBallots(requirement, ballots(5, 1, 0, 3), false)).toBe("met")
  })

  it("counts abstentions toward the quorum only when the flow says so", () => {
    const counting: PeopleRequirement = {
      group: "committee",
      vote: { quorum: 5, quorumCountsAbstentions: true }
    }
    expect(countBallots(counting, ballots(2, 1, 2, 2), true)).toBe("met")
    expect(countBallots(committee(5), ballots(2, 1, 2, 2), true)).toBe("undecided")
  })

  it("never passes a vote on abstentions alone", () => {
    const counting: PeopleRequirement = {
      group: "committee",
      count: "all",
      vote: { quorum: 1, quorumCountsAbstentions: true }
    }
    expect(countBallots(counting, ballots(0, 0, 3, 1), true)).toBe("lost")
  })

  it("lets silence pass only when everyone would have to object", () => {
    expect(countBallots(committee(0, "all"), ballots(0, 0, 0, 5), false)).toBe("undecided")
    expect(countBallots(committee(0, "all"), ballots(0, 0, 0, 5), true)).toBe("met")
    expect(countBallots(committee(0, "all"), ballots(0, 1, 0, 4), true)).toBe("lost")
    expect(countBallots(committee(0, "majority"), ballots(0, 0, 0, 5), true)).toBe("lost")
    expect(countBallots(committee(0, { share: 2 / 3 }), ballots(0, 0, 0, 5), true)).toBe("lost")
    expect(countBallots(committee(0, "all"), ballots(0, 0, 5, 0), true)).toBe("short")
  })
})

describe("needsEveryone", () => {
  it("is `true` when a requirement needs all the people it asks", () => {
    expect(needsEveryone({ group: "legal" }, ballots(0, 0, 0, 1))).toBe(true)
    expect(needsEveryone({ group: "legal" }, ballots(0, 0, 0, 2))).toBe(false)
    expect(needsEveryone({ group: "legal", count: 2 }, ballots(0, 0, 0, 2))).toBe(true)
    expect(needsEveryone({ chosen: "client", count: "all" }, ballots(0, 0, 0, 5))).toBe(true)
  })

  it("is `false` when nobody is left, or nobody knows who is", () => {
    expect(needsEveryone({ group: "legal" }, ballots(1, 0, 0, 0))).toBe(false)
    expect(needsEveryone({ role: "board", count: 2 }, ballots(0, 0, 0, null))).toBe(false)
  })
})

describe("every way a group of up to seven can vote", () => {
  const sizes = Array.from({ length: 8 }, (_, size) => size)
  const upTo = (total: number) => Array.from({ length: total + 1 }, (_, value) => value)
  const counts: Count[] = [1, 2, 4, "all", "majority", { share: 2 / 3 }]
  const quorums: (Quorum | undefined)[] = [undefined, 0, 1, 3, "majority", { share: 2 / 3 }]

  const splits = (total: number) =>
    upTo(total).flatMap((approved) =>
      upTo(total - approved).flatMap((rejected) =>
        upTo(total - approved - rejected).map((abstained) =>
          ballots(approved, rejected, abstained, total - approved - rejected - abstained)
        )
      )
    )

  /** Every way whoever hasn't voted could still vote, abstain or stay silent. */
  const endings = (cast: Ballots) =>
    splits(cast.waiting ?? 0).map((rest) =>
      ballots(
        cast.approved + rest.approved,
        cast.rejected + rest.rejected,
        cast.abstained + rest.abstained,
        rest.waiting
      )
    )

  const cases = counts.flatMap((count) =>
    quorums.flatMap((quorum) =>
      [false, true].map((quorumCountsAbstentions) => ({
        requirement: {
          group: "committee",
          count,
          vote: { quorum, quorumCountsAbstentions }
        } satisfies PeopleRequirement,
        quorum
      }))
    )
  )

  it.each(cases)(
    "never settles $requirement.count with $requirement.vote too early or too late",
    ({ requirement, quorum }) => {
      const mistakes = sizes.flatMap(splits).filter((cast) => {
        const standing = countBallots(requirement, cast, false)
        const later = endings(cast).map((ending) => countBallots(requirement, ending, true))
        if (standing === "met") {
          // Somebody still to vote could have stopped it.
          return later.some((end) => end !== "met")
        }
        if (standing === "lost") {
          // Somebody still to vote could have saved it. Abstaining could leave too few people, which can't pass either.
          return later.includes("met")
        }
        const full = (approved: boolean) =>
          countBallots(
            requirement,
            ballots(
              cast.approved + (approved ? (cast.waiting ?? 0) : 0),
              cast.rejected + (approved ? 0 : (cast.waiting ?? 0)),
              cast.abstained,
              0
            ),
            false
          )
        const hasQuorum = quorum === undefined || countBallots(requirement, cast, true) !== "undecided"
        // Those still to vote couldn't take it either way, so it should have been settled.
        return standing === "undecided" && hasQuorum && !(full(true) === "met" && full(false) === "lost")
      })
      expect(mistakes).toEqual([])
    }
  )

  it.each(cases)(
    "knows when $requirement.count with $requirement.vote can't pass without everyone who's left",
    ({ requirement }) => {
      const mistakes = sizes
        .flatMap(splits)
        .filter(({ waiting }) => waiting !== 0)
        .filter((cast) => {
          const passing = endings(cast).filter((ending) => countBallots(requirement, ending, false) === "met")
          return needsEveryone(requirement, cast) !== passing.every(({ waiting }) => waiting === 0)
        })
      expect(mistakes).toEqual([])
    }
  )

  it.each(cases)(
    "only passes $requirement.count with $requirement.vote when enough voted for it",
    ({ requirement, quorum }) => {
      const passed = sizes
        .flatMap(splits)
        .flatMap((cast) => [false, true].map((isDue) => ({ cast, isDue })))
        .filter(({ cast, isDue }) => countBallots(requirement, cast, isDue) === "met")
      const mistakes = passed.filter(({ cast, isDue }) => {
        const isSilence = isDue && quorum === 0 && requirement.count === "all" && cast.rejected === 0
        const isOutvoted = requirement.count === "majority" && cast.approved <= cast.rejected
        return (cast.approved === 0 && !isSilence) || isOutvoted
      })
      expect(passed.length).toBeGreaterThan(0)
      expect(mistakes).toEqual([])
    }
  )
})

describe("decideStep", () => {
  const step: Step = { key: "reviews", requires: [{ group: "legal" }, { check: "brand" }], deadline: { dueAfter: 60 } }
  const legal: PeopleRequirement = { group: "legal" }
  const vote = committee("majority")
  const waiting = { requirement: { check: "brand" }, decision: null } as const
  const passed = { requirement: { check: "brand" }, decision: "approve" } as const
  const failed = { requirement: { check: "brand" }, decision: "reject" } as const

  it("approves once everything it needs is met", () => {
    const approved = { requirement: legal, ballots: ballots(1, 0, 0, 0) }
    expect(decideStep(step, [approved, waiting], false)).toBe("open")
    expect(decideStep(step, [approved, passed], false)).toBe("approve")
  })

  it("blocks a step with nobody left to ask, whatever its deadline says, and still lets others reject it", () => {
    const overdue: Step = { ...step, on: { overdue: "approved" } }
    const nobody = { requirement: legal, ballots: ballots(0, 0, 0, 0) }
    expect(decideStep(overdue, [nobody], true)).toBe("blocked")
    expect(decideStep(overdue, [nobody, failed], false)).toBe("reject")
    const tied = { requirement: vote, ballots: ballots(3, 3, 0, 1) }
    expect(decideStep(overdue, [nobody, tied], true)).toBe("blocked")
  })

  it("is overdue only when a route says where that leads", () => {
    expect(decideStep(step, [waiting], true)).toBe("open")
    expect(decideStep({ ...step, on: { overdue: "rejected" } }, [waiting], true)).toBe("overdue")
    expect(decideStep({ ...step, on: { overdue: "rejected" } }, [waiting], false)).toBe("open")
  })

  it("closes a vote at the deadline, and is overdue without its quorum", () => {
    const voting: Step = { ...step, on: { overdue: "rejected" } }
    expect(decideStep(voting, [{ requirement: vote, ballots: ballots(3, 1, 0, 3) }], true)).toBe("approve")
    expect(decideStep(voting, [{ requirement: vote, ballots: ballots(1, 3, 0, 3) }], true)).toBe("reject")
    expect(decideStep(voting, [{ requirement: vote, ballots: ballots(2, 1, 0, 4) }], true)).toBe("overdue")
  })
})
