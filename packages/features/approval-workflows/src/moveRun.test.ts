import { describe, expect, it, vi } from "vite-plus/test"
import { designApproval, hostApproval, invoicePayment, seniorReview, structureApplication } from "../test/flows.js"
import { answering, follow } from "../test/follow.js"
import { planFlow, type Flow, type Outcome } from "./flow.js"
import { changeRun, maxStepsPerRun, moveRun, newProgress, startRun, type Move } from "./moveRun.js"

const approve = "approve"
const reject = "reject"
const changes = "changes"
const overdue = "overdue"

/** The step a run is at, failing the test when it has ended. */
function atStep(move: Move | { at: "same" } | null) {
  if (move?.at !== "step") {
    throw new Error(`The run is at ${move?.at ?? "nothing"}, not a step.`)
  }
  return move
}

describe("an agency's design", () => {
  const claims = { makesClaims: true }

  it("goes through its steps in order", async () => {
    await expect(follow(designApproval, [approve, approve, approve, approve], claims)).resolves.toBe(
      "designer approve > brand approve > reviews approve > publish approve > approved"
    )
  })

  it("goes back to the designer three times for the brand check, and is then rejected", async () => {
    const tries: Outcome[] = [approve, reject, approve, reject, approve, reject, approve, reject]
    await expect(follow(designApproval, tries)).resolves.toMatch(/brand reject > rejected$/)
    await expect(follow(designApproval, tries.slice(0, 7))).resolves.toMatch(/designer approve > brand\?$/)
  })

  it("gives the brand check its three tries again after the client asks for changes", async () => {
    const tries: Outcome[] = [approve, reject, approve, reject, approve, reject, approve, approve, changes]
    await expect(
      follow(designApproval, [...tries, approve, reject, approve, reject, approve, reject, approve], claims)
    ).resolves.toMatch(/reviews changes > .* > brand\?$/)
  })

  it("sends other requests for changes to whoever started it, and then through every step again", async () => {
    await expect(follow(designApproval, [approve, approve, approve, changes, approve], claims)).resolves.toMatch(
      /publish changes > starter approve > designer\?$/
    )
  })

  it("takes the first route that applies", async () => {
    await expect(follow(seniorReview, [approve, reject, approve, approve], { manyIssues: true })).resolves.toBe(
      "designer approve > brand reject > senior approve > reviews approve > approved"
    )
    await expect(follow(seniorReview, [approve, reject], { manyIssues: false })).resolves.toBe(
      "designer approve > brand reject > designer?"
    )
  })
})

describe("a homeowners' association", () => {
  it("only asks the board about structural work", async () => {
    await expect(follow(structureApplication, [approve, approve], { structural: false })).resolves.toBe(
      "staff approve > committee approve > (board) > approved"
    )
    await expect(follow(structureApplication, [approve, approve], { structural: true })).resolves.toBe(
      "staff approve > committee approve > board?"
    )
  })

  it("votes again once when too few vote, and then the board decides", async () => {
    await expect(follow(structureApplication, [approve, overdue, overdue, approve])).resolves.toBe(
      "staff approve > committee overdue > committee overdue > hearing approve > approved"
    )
  })

  it("rejects an application nobody appeals, and hears one somebody does", async () => {
    await expect(follow(structureApplication, [approve, reject, overdue])).resolves.toMatch(
      /appeal overdue > rejected$/
    )
    await expect(follow(structureApplication, [approve, reject, approve, reject])).resolves.toMatch(
      /appeal approve > hearing reject > rejected$/
    )
  })
})

describe("a booking", () => {
  it("is accepted by silence, and goes to the guest and back when the host asks for changes", async () => {
    await expect(follow(hostApproval, [overdue])).resolves.toBe("host overdue > approved")
    await expect(follow(hostApproval, [changes, approve, approve])).resolves.toBe(
      "host changes > starter approve > host approve > approved"
    )
    await expect(follow(hostApproval, [changes, overdue])).resolves.toBe("host changes > starter overdue > rejected")
  })
})

describe("an invoice", () => {
  it("is approved by its payment, and a declined card goes to finance and back", async () => {
    await expect(follow(invoicePayment, [approve, reject, approve, approve], { overLimit: false })).resolves.toBe(
      "manager approve > (finance) > payment reject > declined approve > payment approve > approved"
    )
  })

  it("stays at its step when that step has no route for a missed deadline", async () => {
    await expect(follow(invoicePayment, [overdue])).resolves.toBe("manager overdue > manager stays open")
  })

  it("never skips finance when the limit can't be read", async () => {
    await expect(follow(invoicePayment, [approve])).rejects.toThrow('"overLimit" couldn\'t be read.')
  })

  it("refuses a condition that returns something else", async () => {
    const plan = planFlow(invoicePayment)
    const { step, progress } = atStep(await startRun(plan, answering({})))
    const broken = vi.fn<() => Promise<boolean>>()
    // An app without types can return nothing.
    await expect(moveRun(plan, { step, outcome: approve, progress }, broken)).rejects.toThrow(
      'The "overLimit" condition must return true or false.'
    )
  })
})

describe("a record that changes", () => {
  const small = answering({ overLimit: false })
  const large = answering({ overLimit: true })
  const plan = planFlow(invoicePayment)

  /** An invoice under the limit, waiting for its payment. */
  async function atPayment() {
    const start = atStep(await startRun(plan, small))
    return atStep(await moveRun(plan, { ...start, outcome: approve }, small))
  }

  it("sends the run back to its first step", async () => {
    const payment = await atPayment()
    expect(payment.step).toBe("payment")
    expect(atStep(await changeRun(plan, { ...payment, isOpen: true, keepPlace: false }, small)).step).toBe("manager")
  })

  it("keeps its place with `keepPlace`, unless an earlier step now applies", async () => {
    const payment = await atPayment()
    expect(atStep(await changeRun(plan, { ...payment, isOpen: true, keepPlace: true }, small)).step).toBe("payment")
    expect(atStep(await changeRun(plan, { ...payment, isOpen: true, keepPlace: true }, large)).step).toBe("finance")
  })

  it("goes to finance on the way out of a detour, when the amount changed there", async () => {
    const declined = atStep(await moveRun(plan, { ...(await atPayment()), outcome: reject }, small))
    const same = atStep(await changeRun(plan, { ...declined, isOpen: true, keepPlace: true }, large))
    expect(same.step).toBe("declined")
    expect(atStep(await moveRun(plan, { ...same, outcome: approve }, large)).step).toBe("finance")
  })

  it("doesn't interrupt the people making the changes, and still asks finance after them", async () => {
    const revising: Flow = {
      name: "Revising",
      steps: [
        { key: "finance", requires: [{ group: "finance", when: "overLimit" }] },
        { key: "author", requires: [{ starter: true }], revises: true },
        { key: "manager", requires: [{ role: "manager" }] }
      ]
    }
    const revisingPlan = planFlow(revising)
    const author = atStep(await startRun(revisingPlan, small))
    const change = await changeRun(revisingPlan, { ...author, isOpen: true, keepPlace: false }, large)
    expect(change.at).toBe("same")
    const next = await moveRun(revisingPlan, { step: "author", outcome: approve, progress: change.progress }, large)
    expect(atStep(next).step).toBe("finance")
  })
})

it("stops a run that has opened too many steps", async () => {
  const progress = { ...newProgress, opened: maxStepsPerRun }
  await expect(
    moveRun(planFlow(designApproval), { step: "designer", outcome: approve, progress }, answering({}))
  ).resolves.toMatchObject({ at: "limit" })
})
