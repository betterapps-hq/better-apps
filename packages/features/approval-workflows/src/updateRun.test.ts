import { describe, expect, it } from "vite-plus/test"
import { pathOf, refusal, setup, stepOf } from "../test/app.js"
import type { Flow } from "./index.js"

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }] }
  ]
} as const satisfies Flow

describe("a change that another one beat", () => {
  /** An approval, with something else done to its run while the app is asked where it leads. */
  async function approving(meanwhile: (app: ReturnType<typeof setup>, stepId: string) => Promise<unknown>) {
    let interrupt = async (): Promise<unknown> => null
    const app = setup(
      { review },
      {
        conditions: {
          overLimit: async () => {
            await interrupt()
            return true
          }
        }
      }
    )
    const started = await app.api.start(record, app.as("dana"))
    const stepId = stepOf(started)
    interrupt = async () => meanwhile(app as never, stepId)
    return { ...app, stepId, call: app.api.respond({ decision: "approve", stepId, note: "Mine." }, app.as("lea")) }
  }

  it("is worked out again from how things are now", async () => {
    let isFirst = true
    const { api, as, call, events, app } = await approving(async ({ api: other, as: someone }, stepId) => {
      if (isFirst) {
        isFirst = false
        await other.respond({ decision: "abstain", stepId }, someone("lou"))
      }
    })
    expect(pathOf(await call)).toBe("legal approved > finance open > running")
    const { run } = await api.getLatest(record, as("dana"))
    expect(run?.steps[0]?.responses.map(({ decision }) => decision).sort()).toEqual(["abstain", "approve"])
    // The attempt that lost wrote nothing, and told nobody.
    expect(events("step.opened")).toHaveLength(2)
    expect(await app.db.count({ model: "workflows.response" })).toBe(2)
  })

  it("is refused when the run has been cancelled since", async () => {
    let isFirst = true
    const { api, as, call, app } = await approving(async ({ api: other, as: someone }) => {
      if (isFirst) {
        isFirst = false
        const { run } = await other.getLatest(record, someone("dana"))
        await other.cancel({ runId: run?.id ?? "" }, someone("dana"))
      }
    })
    expect(await refusal(call)).toMatchObject({ code: "CLOSED" })
    expect(pathOf(await api.getLatest(record, as("dana")))).toBe("legal cancelled > cancelled")
    expect(await app.db.count({ model: "workflows.response" })).toBe(0)
  })

  it("gives up after ten tries, and says so", async () => {
    let tries = 0
    const { call } = await approving(async ({ api: other, as: someone }, stepId) => {
      tries += 1
      await (tries % 2 === 1
        ? other.respond({ decision: "abstain", stepId }, someone("lou"))
        : other.retract({ stepId }, someone("lou")))
    })
    expect(await refusal(call)).toEqual({
      code: "CONFLICT",
      message: "Too many people changed this at once. Try again."
    })
    expect(tries).toBe(10)
  })

  it("starts one run when another starts while its first step is worked out", async () => {
    let interrupt = async (): Promise<unknown> => null
    const { app, api, as } = setup(
      { review },
      {
        conditions: { overLimit: () => true },
        groups: {
          legal: async () => {
            const once = interrupt
            interrupt = async () => null
            await once()
            return [{ userId: "lea" }]
          },
          finance: () => [{ userId: "mia" }]
        }
      }
    )
    interrupt = async () => api.start(record, as("mia"))
    expect(await refusal(api.start(record, as("dana")))).toEqual({
      code: "CONFLICT",
      message: "This is already waiting for approval."
    })
    expect(await app.db.count({ model: "workflows.run" })).toBe(1)
    expect((await api.getLatest(record, as("ada"))).run?.starter).toMatchObject({ userId: "mia" })
  })
})

describe("a database that fails", () => {
  it("gives its own error, without trying again", async () => {
    const { app, api, as, database } = setup({ review })
    const started = await api.start(record, as("dana"))
    database.onWrite(({ type, model }) => {
      if (type.startsWith("create") && model === "workflows.response") {
        throw new Error("The disk is full")
      }
    })
    await expect(api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))).rejects.toThrow(
      "The disk is full"
    )
    expect(await app.db.count({ model: "workflows.response" })).toBe(0)
  })
})

describe("the app's own deadline", () => {
  const day = 24 * 3600
  const due = {
    name: "Review",
    steps: [{ key: "legal", requires: [{ group: "legal" }], deadline: { dueAfter: day } }]
  } as const satisfies Flow

  it("replaces the flow's, and is asked again when a step can go on", async () => {
    const asked: unknown[] = []
    const monday = new Date("2026-03-09T09:00:00.000Z")
    const { api, as } = setup(
      { review: due },
      {
        dueAt: ({ step, openedAt, dueAfter }) => {
          asked.push([step.key, openedAt.toISOString(), dueAfter])
          return monday
        }
      }
    )
    const at = (hour: string) => ({ createdAt: new Date(`2026-03-06T${hour}:00:00.000Z`) })
    const { run } = await api.start(record, { ...as("dana"), ...at("09") })
    expect(run?.step?.dueAt).toEqual(monday)
    const stepId = stepOf({ run })
    await api.respond({ decision: "abstain", stepId }, { ...as("lea"), ...at("10") })
    await api.respond({ decision: "abstain", stepId }, { ...as("lou"), ...at("11") })
    await api.retract({ stepId }, { ...as("lou"), ...at("12") })
    expect(asked).toEqual([
      ["legal", "2026-03-06T09:00:00.000Z", day],
      ["legal", "2026-03-06T12:00:00.000Z", day]
    ])
  })

  it("gives the caller the app's error, and refuses anything but a date", async () => {
    const answers = [new Error("The calendar is down."), "tomorrow"]
    const { app, api, as } = setup(
      { review: due },
      {
        dueAt: () => {
          const answer = answers.shift()
          if (answer instanceof Error) {
            throw answer
          }
          return answer as never
        }
      }
    )
    await expect(api.start(record, as("dana"))).rejects.toThrow("The calendar is down.")
    await expect(api.start(record, as("dana"))).rejects.toThrow("`dueAt` must return a valid Date.")
    expect(await app.db.count({ model: "workflows.run" })).toBe(0)
  })
})
