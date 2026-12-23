import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { day, flows, refusal, stepOf, stopTheClock } from "../test/app.js"
import { browser } from "../test/browser.js"
import { createWorkflowsClient } from "./client.js"
import type { Flow } from "./index.js"

stopTheClock()

const design = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...design, flow: "review" } as const
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }], deadline: { dueAfter: day } },
    { key: "finance", requires: [{ group: "finance" }] }
  ]
} as const satisfies Flow

const open = (userId: "ada" | "dana" | "lea" = "lea") => browser({ review }, { userId })

describe("the store", () => {
  it("holds what was read, with its dates as dates again", async () => {
    const { api, as, workflows } = open()
    expect(workflows.find("get", record)).toBeUndefined()
    await api.start(record, as("dana"))
    await workflows.load("get", record)
    const read = workflows.find("get", record)
    expect(read).toMatchObject({ state: "ready", error: null, stale: false })
    expect(read?.data).toEqual(await api.get(record, as("lea")))
    expect(read?.data?.run?.step?.dueAt).toEqual(new Date(Date.now() + day * 1000))
  })

  it("keeps what was read when a later read fails", async () => {
    const { api, as, workflows, session } = open()
    await api.start(record, as("dana"))
    await workflows.load("get", record)
    session.userId = null
    await expect(workflows.load("get", record)).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    expect(workflows.find("get", record)).toMatchObject({
      state: "ready",
      data: { run: { state: "running" } },
      error: { code: "UNAUTHENTICATED" }
    })
    await expect(workflows.load("inbox", undefined)).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    expect(workflows.find("inbox", undefined)).toMatchObject({ state: "error", data: null })
  })

  it("is one for each Better Apps client", () => {
    const { client, workflows } = open()
    expect(createWorkflowsClient(client)).toBe(workflows)
  })
})

describe("write", () => {
  it("puts its answer in what shows the run, and marks only what it may have changed", async () => {
    const { api, as, workflows, asked } = open()
    const { run } = await api.start(record, as("dana"))
    const other = { ...record, subjectId: "acme-shop" }
    const [mine, latest] = [{ id: run.id }, { ...design, latest: true }] as const
    await Promise.all([
      workflows.load("get", record),
      workflows.load("get", other),
      workflows.load("list", latest),
      workflows.load("list", { ...design, subjectId: "acme-shop", latest: true }),
      workflows.load("inbox", undefined),
      workflows.load("inboxCount", undefined),
      workflows.load("history", mine),
      workflows.load("status", record),
      workflows.load("status", other)
    ])
    asked()
    const { viewer } = await workflows.write("approve", { stepId: stepOf({ run }) })
    expect(viewer.canRespond).toBe(false)
    expect(asked()).toEqual(["approve"])
    expect(workflows.find("get", record)).toMatchObject({ stale: false, data: { run: { step: { key: "finance" } } } })
    expect(workflows.find("list", latest)).toMatchObject({
      stale: true,
      data: { items: [{ run: { step: { key: "finance" } } }] }
    })
    const isStale = [
      workflows.find("inbox", undefined),
      workflows.find("inboxCount", undefined),
      workflows.find("history", mine),
      workflows.find("status", record),
      workflows.find("get", other),
      workflows.find("list", { ...design, subjectId: "acme-shop", latest: true }),
      workflows.find("status", other)
    ].map((read) => read?.stale)
    expect(isStale).toEqual([true, true, true, true, false, false, false])
  })

  it("isn't undone by an answer that was on its way before it", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    const release = hold("get")
    const reading = workflows.load("get", record)
    await expect.poll(async () => (await api.get(record, as("lea"))).run?.step?.key).toBe("legal")
    await workflows.write("approve", { stepId: stepOf({ run }) })
    release()
    await reading
    expect(workflows.find("get", record)?.data?.run?.step?.key).toBe("finance")
  })

  it("is read again when a later write's answer came first", async () => {
    const both = {
      name: "Both",
      steps: [{ key: "both", requires: [{ group: "legal" }, { group: "finance" }] }]
    } as const
    const { api, as, workflows, hold } = browser({ review: both }, { userId: "lea" })
    const { run } = await api.start(record, as("dana"))
    await workflows.load("get", record)
    const release = hold("approve")
    const approving = workflows.write("approve", { stepId: stepOf({ run }) })
    const response = async () => (await api.get(record, as("lea"))).viewer.response
    await expect.poll(response).not.toBeNull()
    await workflows.write("retract", { stepId: stepOf({ run }) })
    expect(workflows.find("get", record)).toMatchObject({ stale: false, data: { viewer: { response: null } } })
    release()
    expect((await approving).viewer.response).not.toBeNull()
    expect(workflows.find("get", record)).toMatchObject({ stale: true, data: { viewer: { response: null } } })
  })

  it("doesn't undo what was read while it was under way", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("get", record)
    const release = hold("approve")
    const approving = workflows.write("approve", { stepId: stepOf({ run }) })
    await expect.poll(async () => (await api.get(record, as("lea"))).run?.step?.key).toBe("finance")
    await api.cancel({ id: run.id }, as("dana"))
    await workflows.load("get", record)
    release()
    expect((await approving).run.state).toBe("running")
    expect(workflows.find("get", record)).toMatchObject({ stale: true, data: { run: { state: "cancelled" } } })
  })

  it("leaves a newer run in place when it's about an older one", async () => {
    const lasting = { review: { ...review, steps: [review.steps[0]], valid: { for: 30 * day } } } as const
    const { api, as, workflows, after } = browser(lasting, { userId: "ada" })
    const started = await api.start(record, as("dana"))
    const old = await api.approve({ stepId: stepOf(started) }, as("lea"))
    await after(1)
    const { run } = await api.start(record, as("dana"))
    await workflows.load("get", record)
    await workflows.write("extend", { id: old.run.id, validUntil: new Date(Date.now() + 60 * day * 1000) })
    expect(workflows.find("get", record)).toMatchObject({ stale: true, data: { run: { id: run.id } } })
  })

  it("leaves a newer run in place even when both started at the same moment", async () => {
    const lasting = { review: { ...review, steps: [review.steps[0]], valid: { for: 30 * day } } } as const
    const { api, as, workflows } = browser(lasting, { userId: "ada" })
    const old = await api.approve({ stepId: stepOf(await api.start(record, as("dana"))) }, as("lea"))
    const { run } = await api.start(record, as("dana"))
    expect(run.startedAt).toEqual(old.run.startedAt)
    await workflows.load("get", record)
    await workflows.write("extend", { id: old.run.id, validUntil: new Date(Date.now() + 60 * day * 1000) })
    expect(workflows.find("get", record)).toMatchObject({ stale: true, data: { run: { id: run.id } } })
  })

  it("marks everything when it's refused, since the page may be out of date", async () => {
    const { api, as, workflows } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("get", record)
    await api.approve({ stepId: stepOf({ run }) }, as("lou"))
    const late = workflows.write("reject", { stepId: stepOf({ run }) })
    expect(await refusal(late)).toMatchObject({ code: "CONFLICT" })
    expect(workflows.find("get", record)?.stale).toBe(true)
  })

  it("marks everything when a call for many had one refused", async () => {
    const { api, as, workflows } = open()
    const { run } = await api.start(record, as("dana"))
    await Promise.all([workflows.load("get", record), workflows.load("inbox", undefined)])
    await api.approve({ stepId: stepOf({ run }) }, as("lou"))
    const { results } = await workflows.write("approveMany", { stepIds: [stepOf({ run })] })
    expect(results).toMatchObject([{ ok: false, error: { code: "CONFLICT" } }])
    expect([workflows.find("get", record)?.stale, workflows.find("inbox", undefined)?.stale]).toEqual([true, true])
  })

  it("puts in every run that a call for many returned", async () => {
    const { workflows } = open("dana")
    const footer = { ...record, spot: "footer" }
    await Promise.all([workflows.load("get", record), workflows.load("get", footer)])
    const { results } = await workflows.write("startMany", { runs: [record, footer, record] })
    expect(results.map(({ ok }) => ok)).toEqual([true, true, false])
    const found = [workflows.find("get", record), workflows.find("get", footer)]
    expect(found.map((read) => read?.data?.run?.startedAt)).toEqual([new Date(), new Date()])
  })
})

describe("longer lists", () => {
  /** Lea's inbox, with 25 designs to approve. */
  async function inbox() {
    const app = open()
    const runs = Array.from({ length: 25 }, (_, index) => ({ ...record, subjectId: `acme-${index}` }))
    await app.api.startMany({ runs }, app.as("dana"))
    await app.workflows.load("inbox", undefined)
    const items = () => app.workflows.find("inbox", undefined)?.data?.items ?? []
    return { ...app, items }
  }

  it("add a page at a time, and keep as many when they're read again", async () => {
    const { workflows, items } = await inbox()
    expect(items()).toHaveLength(20)
    await workflows.loadMore("inbox", undefined)
    expect(new Set(items().map(({ run }) => run.id)).size).toBe(25)
    await workflows.loadMore("inbox", undefined)
    await workflows.load("inbox", undefined)
    expect(items()).toHaveLength(25)
  })

  it("stay out of date when a page is added to one that already was", async () => {
    const { workflows, items } = await inbox()
    workflows.refresh()
    await workflows.loadMore("inbox", undefined)
    expect(items()).toHaveLength(25)
    expect(workflows.find("inbox", undefined)?.stale).toBe(true)
  })

  it("stay out of date when the next page of one that already was doesn't load", async () => {
    const { workflows, items, session } = await inbox()
    workflows.refresh()
    session.userId = null
    await expect(workflows.loadMore("inbox", undefined)).rejects.toMatchObject({ code: "UNAUTHENTICATED" })
    expect(items()).toHaveLength(20)
    expect(workflows.find("inbox", undefined)).toMatchObject({ stale: true, error: { code: "UNAUTHENTICATED" } })
  })

  it("have every latest run on a record, however many there are", async () => {
    const { api, as, workflows, asked } = open()
    const spots = Array.from({ length: 60 }, (_, index) => ({ ...record, spot: `frame:${index}` }))
    await api.startMany({ runs: spots.slice(0, 50) }, as("dana"))
    await api.startMany({ runs: spots.slice(50) }, as("dana"))
    await workflows.load("list", { ...design, latest: true })
    expect(workflows.find("list", { ...design, latest: true })?.data).toMatchObject({ cursor: null })
    expect(workflows.find("list", { ...design, latest: true })?.data?.items).toHaveLength(60)
    expect(asked()).toEqual(["list", "list"])
  })
})

describe("a run in a list, and in a read of its own", () => {
  const latest = { ...design, latest: true } as const

  /** A page with a run in a list and in reads of its own, as a row's hook has. */
  async function listed() {
    const app = open()
    const { run } = await app.api.start(record, app.as("dana"))
    await app.workflows.load("list", latest)
    await Promise.all([app.workflows.load("get", record), app.workflows.load("get", { id: run.id })])
    app.asked()
    app.answered.length = 0
    const step = () => app.workflows.find("get", record)?.data?.run?.step?.key
    const approve = async () => app.api.approve({ stepId: stepOf({ run }) }, app.as("lou"))
    return { ...app, id: run.id, step, approve }
  }

  it("follows the list when that's read again", async () => {
    const { api, as, workflows, asked, id, approve } = await listed()
    await approve()
    await workflows.load("list", latest)
    const now = await api.get(record, as("lea"))
    expect(now.run?.step?.key).toBe("finance")
    expect(workflows.find("get", record)).toEqual({ state: "ready", data: now, error: null, stale: false })
    expect(workflows.find("get", { id })).toEqual({ state: "ready", data: now, error: null, stale: false })
    expect(asked()).toEqual(["list"])
  })

  it("is read again instead when it was read while the list was on its way", async () => {
    const { workflows, answered, hold, step, approve } = await listed()
    const release = hold("list")
    const reading = workflows.load("list", latest)
    await expect.poll(() => answered).toEqual(["list"])
    await approve()
    await workflows.load("get", record)
    release()
    await reading
    expect([step(), workflows.find("get", record)?.stale]).toEqual(["finance", true])
  })

  it("is read again when the list was read while it was on its way", async () => {
    const { workflows, answered, hold, step, approve } = await listed()
    const release = hold("get")
    const reading = workflows.load("get", record)
    await expect.poll(() => answered).toEqual(["get"])
    await approve()
    await workflows.load("list", latest)
    release()
    await reading
    expect([step(), workflows.find("get", record)?.stale]).toEqual(["legal", true])
  })

  it.each([
    ["get", "list"],
    ["list", "get"]
  ] as const)("isn't read twice when both were on their way and agree, with the %s first", async (first, last) => {
    const { workflows, asked, hold, step, approve } = await listed()
    await approve()
    workflows.refresh()
    const releases = { get: hold("get"), list: hold("list") }
    const load = { get: () => workflows.load("get", record), list: () => workflows.load("list", latest) }
    const [sooner, later] = [load[first](), load[last]()]
    releases[first]()
    await sooner
    releases[last]()
    await later
    expect([step(), workflows.find("get", record)?.stale]).toEqual(["finance", false])
    expect(asked()).toEqual([first, last])
  })

  it("isn't put back by what a longer list already had when its next page loads", async () => {
    const { api, as, workflows } = open()
    const runs = Array.from({ length: 25 }, (_, index) => ({ ...record, subjectId: `acme-${index}` }))
    await api.startMany({ runs }, as("dana"))
    await workflows.load("inbox", undefined)
    const first = workflows.find("inbox", undefined)?.data?.items[0] as {
      run: { subjectId: string; step: { id: string } }
    }
    const shown = { ...record, subjectId: first.run.subjectId }
    await api.approve({ stepId: first.run.step.id }, as("lou"))
    await workflows.load("get", shown)
    await workflows.loadMore("inbox", undefined)
    expect(workflows.find("get", shown)).toMatchObject({ stale: false, data: { run: { step: { key: "finance" } } } })
  })
})

describe("someone else signing in", () => {
  it("never sees what the last person could, or finishes what they were doing", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("get", record)
    const release = hold("inbox")
    const reading = workflows.load("inbox", undefined).catch((error: unknown) => error)
    const heard: string[] = []
    const stop = workflows.onReset(() => heard.push("reset"))
    workflows.reset()
    release()
    expect(await reading).toMatchObject({ code: "ABORTED" })
    expect(workflows.store.getSnapshot()).toEqual({ reads: {} })
    stop()
    workflows.reset()
    expect(heard).toEqual(["reset"])
    await workflows.write("approve", { stepId: stepOf({ run }) })
    expect((await api.get(record)).run?.step?.key).toBe("finance")
  })
})

describe("a server render", () => {
  it("sends what it read to the page as JSON", async () => {
    const server = open()
    const { run } = await server.api.start(record, server.as("dana"))
    await Promise.all([
      server.workflows.load("get", record),
      server.workflows.load("inbox", undefined),
      server.workflows.load("inboxCount", undefined),
      server.workflows.load("history", { id: run.id }),
      server.workflows.load("status", record),
      server.workflows.load("preview", { ...record, subjectId: "acme-shop" }),
      server.workflows.load("get", { id: "nope" }).catch(() => undefined)
    ])
    const page = open()
    const sent = JSON.stringify(server.workflows.dehydrate())
    page.workflows.hydrate(JSON.parse(sent) as ReturnType<typeof server.workflows.dehydrate>)
    const { reads } = server.workflows.store.getSnapshot()
    const ready = Object.fromEntries(Object.entries(reads).filter(([, { state }]) => state === "ready"))
    expect(Object.keys(ready)).toHaveLength(6)
    expect(page.workflows.store.getSnapshot().reads).toEqual(ready)
  })
})

describe("the app's own types", () => {
  it("say what each call takes", () => {
    const { workflows } = browser(flows, { userId: null })
    type Get = Parameters<typeof workflows.load<"get">>[1]
    expectTypeOf<Extract<Get, { flow: string }>["flow"]>().toEqualTypeOf<keyof typeof flows>()
    const start = async () =>
      // @ts-expect-error The flow asks a client.
      workflows.write("start", { ...design, flow: "design-approval" })
    expectTypeOf(start).returns.resolves.toHaveProperty("viewer")
  })
})
