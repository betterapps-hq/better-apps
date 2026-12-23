import { describe, expect, it } from "vite-plus/test"
import {
  designApproval,
  hostApproval,
  invoicePayment,
  names,
  seniorReview,
  structureApplication
} from "../test/flows.js"
import { checkFlow } from "./checkFlow.js"
import type { Detour, Flow, Requirement, Step, Validity } from "./flow.js"

const person: Requirement = { group: "legal" }
const maybe: Requirement = { group: "legal", when: "structural" }
const check: Requirement = { check: "brand" }
const deadline = { dueAfter: 60 }

const flow = (steps: readonly Step[], detours: readonly Detour[] = []): Flow => ({ name: "Test", steps, detours })
const messages = (steps: readonly Step[], detours?: readonly Detour[]) =>
  checkFlow(flow(steps, detours), names).map(({ step, message }) => `${step ?? "flow"}: ${message}`)

describe("checkFlow", () => {
  it.each([designApproval, seniorReview, structureApplication, hostApproval, invoicePayment])(
    "accepts $name",
    (example) => {
      expect(checkFlow(example, names)).toEqual([])
    }
  )

  it("lists every problem with the steps at once", () => {
    expect(
      messages([
        { key: "Client Review", requires: [] },
        {
          key: "legal",
          requires: [
            { group: "lawyers", count: 0 },
            { check: "spelling", when: "isLong" },
            { people: [{ userId: "u_1" }], count: 2 }
          ],
          on: { reject: "nowhere", changes: { to: "legal", max: 21 } }
        }
      ])
    ).toEqual([
      "Client Review: A step's `key` must be lowercase words joined by hyphens, such as `client-review`.",
      "Client Review: A step must have from 1 to 10 requirements.",
      'legal: There\'s no group called "lawyers".',
      'legal: The `count` of "lawyers" must be a whole number, at least 1.',
      'legal: There\'s no condition called "isLong".',
      'legal: There\'s no check called "spelling".',
      'legal: "people" needs 2 approvals and lists fewer people than that.',
      'legal: `reject` leads to "nowhere", which isn\'t a step.',
      "legal: A route's `max` must be a whole number from 1 to 20."
    ])
  })

  it("refuses a flow with no steps, two steps with one key, or a step named after an end", () => {
    expect(messages([])).toEqual(["flow: A flow must have from 1 to 50 steps."])
    expect(
      messages([
        { key: "legal", requires: [person] },
        { key: "legal", requires: [person] }
      ])
    ).toEqual(['legal: Two steps are called "legal".'])
    expect(messages([{ key: "approved", requires: [person] }])).toEqual([
      'approved: A step can\'t be called "approved", which is where a run ends.'
    ])
  })

  it("refuses a check where the changes are made, which could respond before the last of them", () => {
    const starter: Requirement = { starter: true }
    expect(
      messages([
        { key: "legal", requires: [person] },
        { key: "designer", requires: [starter, check], revises: true }
      ])
    ).toEqual([
      "designer: A step that `revises` can't wait on a check, because the record can change after it responds. Use " +
        "another step."
    ])
    expect(
      messages([
        { key: "designer", requires: [starter], revises: true },
        { key: "legal", requires: [person, check] }
      ])
    ).toEqual([])
  })

  it("asks for a key when two requirements in a step would share one", () => {
    const again: Requirement = { group: "legal", count: 2 }
    expect(messages([{ key: "a", requires: [person, again] }])).toEqual([
      'a: Two requirements are called "legal". Give one a `key`.'
    ])
    expect(messages([{ key: "a", requires: [person, { ...again, key: "second" }] }])).toEqual([])
  })

  it("makes sure a deadline either ends a step or doesn't", () => {
    const vote: Requirement = { group: "committee", vote: { quorum: "majority" } }
    expect(messages([{ key: "a", requires: [person], on: { overdue: "approved" } }])).toEqual([
      "a: An `overdue` route needs a `deadline`."
    ])
    expect(messages([{ key: "a", requires: [person], deadline, on: { overdue: { to: "a", max: 1 } } }])).toEqual([
      "a: The last `overdue` route can't have a `when` or a `max`, so a missed deadline always leads somewhere."
    ])
    expect(messages([{ key: "a", requires: [vote] }])).toEqual([
      "a: A `quorum` needs a `deadline`.",
      "a: Say where `overdue` leads, for when too few people vote."
    ])
    expect(
      messages([{ key: "a", requires: [{ group: "committee", count: "all", vote: { quorum: 0 } }], deadline }])
    ).toEqual([])
  })

  it("refuses a route after one that's always taken", () => {
    expect(messages([{ key: "a", requires: [person], on: { reject: ["rejected", { to: "a", max: 1 }] } }])).toEqual([
      'a: Nothing can follow the `reject` route to "rejected", which is always taken.'
    ])
  })

  it("refuses steps nothing leads to, and flows that never approve", () => {
    const lost: Detour = { key: "lost", requires: [person], on: { approve: "a" } }
    expect(messages([{ key: "a", requires: [person] }], [lost])).toEqual(["lost: No route leads to this step."])
    expect(messages([{ key: "a", requires: [person], on: { approve: "rejected" } }])).toEqual([
      "flow: No route leads to `approved`."
    ])
  })

  it("needs a detour to say where its approval leads", () => {
    const detour: Detour = { key: "b", requires: [person], on: { approve: { to: "a", max: 1 } } }
    expect(messages([{ key: "a", requires: [person], on: { reject: "b" } }], [detour])).toEqual([
      "b: A detour must say where `approve` leads, with a route that has no `when` or `max`."
    ])
  })
})

describe("a refusal that nobody else overturns", () => {
  const committee: Step = { key: "committee", requires: [{ group: "committee" }], on: { reject: "appeal" } }
  const staff: Step = { key: "staff", requires: [person] }
  const appeal = (to: string, requires: Requirement = { starter: true }): Detour => ({
    key: "appeal",
    requires: [requires],
    on: { approve: to }
  })

  it("is refused when an appeal by the starter leads to a step that can be passed over", () => {
    expect(messages([staff, committee, { key: "board", requires: [maybe] }], [appeal("board")])).toEqual([
      'committee: After a rejection here, the run could be approved through "appeal", then "board" with nobody ' +
        "agreeing besides the person who started it."
    ])
  })

  it.each([
    ["the starter", { starter: true }],
    ["a check", check],
    ["a vote that silence passes", { group: "committee", count: "all", vote: { quorum: 0 } }]
  ] satisfies [string, Requirement][])("is refused when only %s approves the appeal", (_, requires) => {
    const detour: Detour = { ...appeal("approved", requires), deadline }
    expect(messages([staff, committee], [detour])).toEqual([
      'committee: After a rejection here, the run could be approved through "appeal" with nobody agreeing besides ' +
        "the person who started it."
    ])
  })

  it("is refused when the starter could be the one approving, with `selfApproval`", () => {
    expect(messages([staff, committee], [{ ...appeal("approved", person), selfApproval: true }])).toHaveLength(1)
    expect(messages([staff, committee], [appeal("approved", person)])).toEqual([])
  })

  it("is refused when the appeal's own deadline approves the run", () => {
    const silent: Detour = { ...appeal("committee"), deadline, on: { approve: "committee", overdue: "approved" } }
    expect(messages([staff, committee], [silent])).toHaveLength(1)
  })

  it("is refused when going back to the first step asks nobody else", () => {
    const review: Detour = { key: "review", requires: [person], on: { approve: "approved" } }
    expect(messages([{ key: "brand", requires: [check], on: { reject: "review" } }], [review])).toEqual([
      'review: After a request for changes here, the run could be approved through "starter", then "brand" with ' +
        "nobody agreeing besides the person who started it."
    ])
  })

  it("is fine when the run goes back to the step that refused, or to someone else", () => {
    expect(messages([staff, committee], [appeal("committee")])).toEqual([])
    expect(messages([staff, committee], [appeal("staff")])).toEqual([])
    expect(messages([staff, committee, { key: "board", requires: [person] }], [appeal("board")])).toEqual([])
  })

  it("doesn't stop a route from naming `approved` itself, or finance asking for changes to one invoice", () => {
    expect(messages([{ key: "host", requires: [person], deadline, on: { overdue: "approved" } }])).toEqual([])
    expect(messages([{ key: "finance", requires: [maybe] }])).toEqual([])
  })
})

describe("a loop with no person in it", () => {
  const endless = (keys: string) =>
    `A run could go round ${keys} for ever with nobody responding. Give a route there a \`max\`.`

  it("is refused between checks, and fine with a `max`", () => {
    const steps = (max?: number): readonly Step[] => [
      { key: "a", requires: [check] },
      { key: "b", requires: [check], on: { reject: { to: "a", max } } }
    ]
    expect(messages(steps())).toEqual([`a: ${endless('"a", then "b"')}`])
    expect(messages(steps(2))).toEqual([])
  })

  it("is refused between deadlines, since time alone goes round them", () => {
    const steps: readonly Step[] = [
      { key: "a", requires: [person] },
      { key: "b", requires: [person], deadline, on: { overdue: "b" } }
    ]
    expect(messages(steps)).toEqual([`b: ${endless('"b"')}`])
  })

  it("is refused when a check asks for changes in it", () => {
    expect(messages([{ key: "a", requires: [check], on: { changes: "a" } }])).toEqual([`a: ${endless('"a"')}`])
  })

  it("is refused when silence decides a vote in it", () => {
    const silent: Requirement = { group: "committee", vote: { quorum: 0 } }
    expect(messages([{ key: "a", requires: [silent], deadline, on: { reject: "a" } }])).toEqual([
      `a: ${endless('"a"')}`
    ])
  })

  it("is fine when a person has to act each time round", () => {
    const steps: readonly Step[] = [
      { key: "a", requires: [{ starter: true }] },
      { key: "b", requires: [check], on: { reject: "a" } }
    ]
    expect(messages(steps)).toEqual([])
  })
})

describe("how long an approval lasts", () => {
  const messagesFor = (valid: Validity) =>
    checkFlow({ name: "Contract", steps: [{ key: "legal", requires: [person] }], valid }, names).map(
      ({ step, message }) => `${step}: ${message}`
    )

  it("is in whole seconds, with the reminder before the end", () => {
    expect(messagesFor({ for: 3600, remindBefore: 3599 })).toEqual([])
    expect(messagesFor({ for: 0 })).toEqual(["null: `valid.for` must be a whole number of seconds, at least 1."])
    expect(messagesFor({ for: 3600, remindBefore: 3600 })).toEqual([
      "null: `valid.remindBefore` must be a whole number of seconds, less than `valid.for`."
    ])
  })
})
