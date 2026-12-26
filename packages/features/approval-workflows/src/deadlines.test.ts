import { eventModel } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { day, hour, pathOf, refusal, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow, Step } from "./index.js"
import { logModel } from "./schema.js"

stopTheClock()

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const legal = { key: "legal", requires: [{ group: "legal", count: "all" }] } as const satisfies Step
const finance = {
  key: "finance",
  requires: [{ group: "finance" }],
  deadline: { dueAfter: day }
} as const satisfies Step

async function started<const Steps extends readonly [Step, ...Step[]]>(...steps: Steps) {
  const app = setup({ review: { name: "Review", steps } satisfies Flow })
  const view = await app.api.start(record, app.as("dana"))
  const path = async () => pathOf(await app.api.getLatest(record, app.as("ada")))
  return { ...app, stepId: stepOf(view), path }
}

describe("reminders", () => {
  it("say who a step still waits on, before its deadline and after", async () => {
    const { api, as, after, events, stepId } = await started({
      ...legal,
      requires: [...legal.requires, { role: "account-manager" }, { check: "brand" }],
      deadline: { dueAfter: 2 * day, remindBefore: day }
    })
    await api.respond({ decision: "approve", stepId }, as("lea"))
    await api.respond({ decision: "approve", stepId }, as("mia"))
    await after(day - 1)
    expect(events("step.dueSoon")).toEqual([])
    await after(1)
    const waiting = { people: [{ userId: "lou" }], roles: [], checks: ["brand"] }
    expect(events("step.dueSoon")).toMatchObject([
      { actor: null, author: null, data: { step: { id: stepId, state: "open", ...waiting } } }
    ])
    await after(day)
    expect(events("step.overdue")).toMatchObject([{ data: { step: { id: stepId, state: "open", ...waiting } } }])
    await after(30 * day)
    expect([events("step.dueSoon").length, events("step.overdue").length]).toEqual([1, 1])
  })

  it("name who hasn't voted in a closed vote, and nobody's answer", async () => {
    const { api, as, after, events, stepId } = await started({
      key: "vote",
      requires: [{ group: "legal", count: "all", vote: { closed: true } }],
      deadline: { dueAfter: 2 * day, remindBefore: day }
    })
    await api.respond({ decision: "approve", stepId, note: "Fine by me" }, as("lea"))
    await after(day)
    await after(day)
    for (const type of ["step.dueSoon", "step.overdue"] as const) {
      const sent = events(type)
      expect(sent).toMatchObject([{ actor: null, author: null, data: { step: { people: [{ userId: "lou" }] } } }])
      expect(JSON.stringify(sent)).not.toMatch(/lea|Fine by me|approve|votes/)
    }
  })

  it("come again as often as the flow says, up to ten times", async () => {
    const { after, events, app } = await started({ ...legal, deadline: { dueAfter: day, remindEvery: hour } })
    await after(day)
    for (let count = 2; count <= 12; count += 1) {
      await after(hour)
      expect(events("step.overdue")).toHaveLength(Math.min(count, 10))
    }
    expect(await app.db.count({ model: eventModel })).toBe(0)
  })

  it("still leave time between them after the app was down for a while", async () => {
    const { after, events } = await started({ ...legal, deadline: { dueAfter: day, remindEvery: hour } })
    await after(4 * day)
    await after(0)
    await after(hour - 1)
    expect(events("step.overdue")).toHaveLength(1)
    await after(1)
    expect(events("step.overdue")).toHaveLength(2)
  })

  it("aren't sent for a deadline that passed before the reminder could go out", async () => {
    const { after, events } = await started({ ...legal, deadline: { dueAfter: day, remindBefore: hour } })
    await after(day)
    expect(events("step.dueSoon")).toEqual([])
    expect(events("step.overdue")).toHaveLength(1)
  })
})

describe("a deadline", () => {
  it("does nothing to a step that ended in time, or that opened again since", async () => {
    const { api, as, after, stepId, path, events } = await started(
      { ...legal, requires: [{ group: "legal" }], deadline: { dueAfter: day }, on: { overdue: "rejected" } },
      { ...finance, on: { changes: "legal" } }
    )
    const ready = await api.respond({ decision: "approve", stepId }, as("lea"))
    await after(hour)
    await api.respond({ decision: "changes", stepId: stepOf(ready) }, as("mia"))
    // The first opening's deadline comes, an hour before the second's.
    await after(23 * hour)
    expect(await path()).toBe("legal approved > finance changesRequested > legal open > running")
    await after(hour)
    expect(await path()).toBe("legal approved > finance changesRequested > legal overdue > rejected")
    expect(events("step.overdue")).toEqual([])
  })

  it("waits while there's nobody to ask, and starts again once there is", async () => {
    const { api, as, after, stepId, path } = await started({
      ...legal,
      deadline: { dueAfter: day },
      on: { overdue: "rejected" }
    })
    await api.respond({ decision: "abstain", stepId }, as("lea"))
    await api.respond({ decision: "abstain", stepId }, as("lou"))
    await after(5 * day)
    expect(await path()).toBe("legal open > running")
    await api.retract({ stepId }, as("lou"))
    await after(day - 1)
    expect(await path()).toBe("legal open > running")
    await after(1)
    expect(await path()).toBe("legal overdue > rejected")
  })

  it("counts from when there was someone to ask again, and the first date does nothing", async () => {
    const { api, as, after, stepId, path } = await started({
      ...legal,
      deadline: { dueAfter: day },
      on: { overdue: "rejected" }
    })
    await api.respond({ decision: "abstain", stepId }, as("lea"))
    await api.respond({ decision: "abstain", stepId }, as("lou"))
    await after(day / 2)
    await api.retract({ stepId }, as("lou"))
    await after(day / 2)
    expect(await path()).toBe("legal open > running")
    await after(day / 2)
    expect(await path()).toBe("legal overdue > rejected")
  })

  it("is kept while the app can't say where it leads, and nothing said later counts", async () => {
    const { api, as, given, after, stepId, path } = await started({
      ...legal,
      deadline: { dueAfter: day },
      on: { overdue: [{ to: "approved", when: "makesClaims" }, "rejected"] }
    })
    given.conditions.makesClaims = new Error("The site is down.")
    await after(day)
    expect(await path()).toBe("legal overdue > running")
    expect(await refusal(api.respond({ decision: "approve", stepId }, as("lea")))).toMatchObject({ code: "CLOSED" })
    given.conditions.makesClaims = false
    await after(hour)
    expect(await path()).toBe("legal overdue > rejected")
  })

  it("leaves a run in one state when an approval and a cancel come at the same moment", async () => {
    const { app, api, as, after, stepId } = await started({
      ...legal,
      requires: [{ group: "legal" }],
      deadline: { dueAfter: day },
      on: { overdue: "rejected" }
    })
    const { run } = await api.getLatest(record, as("dana"))
    const id = run?.id ?? ""
    const inTime = { createdAt: new Date(Date.now() + (day - 1) * 1000) }
    await Promise.allSettled([
      api.respond({ decision: "approve", stepId }, { ...as("lea"), ...inTime }),
      api.cancel({ runId: id }, { ...as("dana"), ...inTime }),
      after(day)
    ])
    const rows = await app.db.findMany<{ type: string; number: number }>({
      model: logModel,
      where: [{ field: "runId", value: id }],
      sortBy: { field: "number", direction: "asc" }
    })
    const types = rows.map(({ type }) => type)
    const endings = ["run.approved", "run.rejected", "run.cancelled"]
    expect(types.filter((type) => endings.includes(type))).toHaveLength(1)
    expect(types.filter((type) => type === "step.ended")).toHaveLength(1)
    expect(rows.map(({ number }) => number)).toEqual(rows.map((_, index) => index + 1))
    expect(types.at(-1)).toBe(`run.${(await api.getLatest(record, as("dana"))).run?.state}`)
  })
})

describe("a crash after a change and before what it schedules", () => {
  /** Makes the outbox fail to remove events, as if the server stopped right after a subscriber's change. */
  function crashing(database: ReturnType<typeof setup>["database"]) {
    database.sqlite.exec(
      `CREATE TRIGGER crash BEFORE DELETE ON ${eventModel} WHEN OLD.type IN ('step.due', 'run.check') ` +
        "BEGIN SELECT RAISE(ABORT, 'The server stopped.'); END"
    )
    return () => database.sqlite.exec("DROP TRIGGER crash")
  }

  it("still gives the next step its deadline", async () => {
    const { after, database, path, events } = await started(
      { ...legal, deadline: { dueAfter: day }, on: { overdue: "finance" } },
      { ...finance, on: { overdue: "rejected" } }
    )
    const recover = crashing(database)
    await after(day)
    expect(await path()).toBe("legal overdue > finance open > running")
    recover()
    await after(hour)
    await after(day - hour)
    expect(await path()).toBe("legal overdue > finance overdue > rejected")
    expect(events("step.opened")).toHaveLength(2)
  })

  it("still sends the next reminder, and none twice", async () => {
    const { after, database, events } = await started({ ...legal, deadline: { dueAfter: day, remindEvery: day } })
    const recover = crashing(database)
    await after(day)
    recover()
    await after(hour)
    expect(events("step.overdue")).toHaveLength(1)
    await after(day)
    expect(events("step.overdue")).toHaveLength(2)
  })

  it("sends one notice of a deadline whose reminder was delivered twice", async () => {
    const { after, database, events } = await started({ ...legal, deadline: { dueAfter: day, remindBefore: hour } })
    const recover = crashing(database)
    await after(23 * hour)
    recover()
    await after(hour / 2)
    await after(hour / 2)
    await after(hour)
    expect([events("step.dueSoon").length, events("step.overdue").length]).toEqual([1, 1])
  })

  it("still tells the admins when the app can't say where a step leads", async () => {
    const { api, as, given, after, database } = await started(
      { ...legal, deadline: { dueAfter: day }, on: { overdue: "finance" } },
      { ...finance, requires: [{ group: "finance", when: "overLimit" }, { role: "account-manager" }] }
    )
    given.conditions.overLimit = new Error("The ledger is down.")
    const recover = crashing(database)
    await after(day)
    recover()
    await after(hour)
    await after(hour)
    expect((await api.getLatest(record, as("ada"))).run?.blockedBy).toEqual({ condition: "overLimit" })
  })
})
