import { createBetterAppsClient } from "better-apps/client"
import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test"
import { day, flows, refusal, stepOf, stopTheClock } from "../test/app"
import { browser } from "../test/browser"
import { createWorkflowsClient } from "./client"
import { workflowsHttp } from "./http"
import type { Flow } from "./index"
import type { CheckKeyOf } from "./options"
import { createWorkflowsRepository } from "./query"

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

function inboxBehindProxy(status: number) {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ count: 7 }))
    .mockResolvedValueOnce(new Response(null, { status }))
  return createWorkflowsClient(createBetterAppsClient({ http: { workflows: workflowsHttp }, fetch }))
}

describe("the store", () => {
  it("applies a repository decision to the loaded run without waiting for another read", async () => {
    const { api, as, client, workflows } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    const { respond } = createWorkflowsRepository().endpoints
    const answer = await respond.run(client, { stepId: stepOf({ run }), decision: "approve" })
    expect(workflows.find("getLatest", record)?.data?.run).toEqual(answer.run)
    expect(answer.run.step?.key).toBe("finance")
  })

  it("holds what was read, with its dates as dates again", async () => {
    const { api, as, workflows } = open()
    expect(workflows.find("getLatest", record)).toBeUndefined()
    await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    const read = workflows.find("getLatest", record)
    expect(read).toMatchObject({ state: "ready", error: null, stale: false })
    expect(read?.data).toEqual(await api.getLatest(record, as("lea")))
    expect(read?.data?.run?.step?.dueAt).toEqual(new Date(Date.now() + day * 1000))
  })

  it("lets a fresh read finish when the router supplies an older snapshot", async () => {
    const { api, as, workflows } = open()
    await workflows.load("getLatest", record)
    const earlier = workflows.dehydrate()
    const { run } = await api.start(record, as("dana"))
    const loading = workflows.load("getLatest", record)
    workflows.hydrate(earlier)
    await loading
    expect(workflows.find("getLatest", record)?.data?.run?.id).toBe(run.id)
  })

  it("keeps what was read when a later read fails", async () => {
    const { api, as, workflows, unreachable } = open()
    await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    unreachable.add("getLatest").add("inbox")
    await expect(workflows.load("getLatest", record)).rejects.toMatchObject({ code: "NETWORK_ERROR" })
    expect(workflows.find("getLatest", record)).toMatchObject({
      state: "ready",
      data: { run: { state: "running" } },
      error: { code: "NETWORK_ERROR" }
    })
    await expect(workflows.load("inbox", undefined)).rejects.toMatchObject({ code: "NETWORK_ERROR" })
    expect(workflows.find("inbox", undefined)).toMatchObject({ state: "error", data: null })
  })

  it.each([
    ["UNAUTHENTICATED", "getLatest", record, "ada", null],
    ["NOT_FOUND", "getLatest", record, "ada", "gus"],
    ["FORBIDDEN", "list", { open: true }, "ada", "lea"]
  ] as const)("forgets what was read when the server says %s", async (code, name, input, first, next) => {
    const { api, as, workflows, session } = open(first)
    await api.start(record, as("dana"))
    await workflows.load(name, input as never)
    expect(workflows.find(name, input as never)).toMatchObject({ state: "ready" })
    session.userId = next
    await expect(workflows.load(name, input as never)).rejects.toMatchObject({ code })
    expect(workflows.find(name, input as never)).toMatchObject({ state: "error", data: null, error: { code } })
  })

  it.each([401, 403, 404])("drops the cached inbox count when a proxy returns an empty HTTP %i", async (status) => {
    const workflows = inboxBehindProxy(status)
    await workflows.load("inboxCount", undefined)
    expect(workflows.find("inboxCount", undefined)?.data).toBe(7)
    await expect(workflows.load("inboxCount", undefined)).rejects.toMatchObject({ status })
    expect(workflows.find("inboxCount", undefined)).toMatchObject({ state: "error", data: null, error: { status } })
    expect(workflows.dehydrate().reads).toEqual({})
  })

  it("keeps the cached inbox count during a temporary HTTP 503 outage", async () => {
    const workflows = inboxBehindProxy(503)
    await workflows.load("inboxCount", undefined)
    const loaded = workflows.dehydrate()
    await expect(workflows.load("inboxCount", undefined)).rejects.toMatchObject({ status: 503 })
    expect(workflows.find("inboxCount", undefined)).toMatchObject({ state: "ready", data: 7, error: { status: 503 } })
    expect(workflows.dehydrate()).toEqual(loaded)
  })

  it("has what was loaded, even when something outdated it on its way", async () => {
    const { api, as, workflows, answered, hold } = open()
    const { run } = await api.start(record, as("dana"))
    const release = hold("inbox")
    const reading = workflows.load("inbox", undefined)
    await expect.poll(() => answered).toEqual(["inbox"])
    await workflows.write("approve", { stepId: stepOf({ run }) })
    release()
    await reading
    expect(workflows.find("inbox", undefined)).toMatchObject({ state: "ready", data: { items: [] }, stale: false })
    const again = workflows.load("getLatest", record)
    workflows.refresh()
    await again
    expect(workflows.find("getLatest", record)).toMatchObject({ state: "ready", data: { run: { id: run.id } } })
  })

  it("has no status for a record the person can't see", async () => {
    const { workflows } = open()
    const hidden = { ...record, subjectId: "globex-site" }
    await workflows.load("status", hidden)
    expect(workflows.find("status", hidden)).toMatchObject({ state: "ready", data: null, error: null })
  })
})

describe("write", () => {
  it.each([
    ["approve", "approve"],
    ["reject", "reject"],
    ["requestChanges", "changes"],
    ["abstain", "abstain"]
  ] as const)("sends %s as the decision %s, with who the page showed only in a header", async (word, decision) => {
    const { api, as, workflows, sent } = open()
    const stepId = stepOf(await api.start(record, as("dana")))
    await workflows.write(word, { stepId, note: "Read it.", author: { type: "user", userId: "lea" } })
    expect(sent).toEqual([
      {
        address: `PUT /steps/${stepId}/responses/me`,
        author: '{"type":"user","userId":"lea"}',
        body: { decision, note: "Read it." }
      }
    ])
  })

  it("puts its answer in what shows the run, and marks only what it may have changed", async () => {
    const { api, as, workflows, asked } = open()
    const { run } = await api.start(record, as("dana"))
    const other = { ...record, subjectId: "acme-shop" }
    const [mine, latest] = [{ runId: run.id }, { ...design, latest: true }] as const
    await Promise.all([
      workflows.load("getLatest", record),
      workflows.load("getLatest", other),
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
    expect(asked()).toEqual(["respond"])
    expect(workflows.find("getLatest", record)).toMatchObject({
      stale: false,
      data: { run: { step: { key: "finance" } } }
    })
    expect(workflows.find("list", latest)).toMatchObject({
      stale: true,
      data: { items: [{ run: { step: { key: "finance" } } }] }
    })
    const isStale = [
      workflows.find("inbox", undefined),
      workflows.find("inboxCount", undefined),
      workflows.find("history", mine),
      workflows.find("status", record),
      workflows.find("getLatest", other),
      workflows.find("list", { ...design, subjectId: "acme-shop", latest: true }),
      workflows.find("status", other)
    ].map((read) => read?.stale)
    expect(isStale).toEqual([true, true, true, true, false, false, false])
  })

  it("isn't undone by an answer that was on its way before it", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    const release = hold("getLatest")
    const reading = workflows.load("getLatest", record)
    await expect.poll(async () => (await api.getLatest(record, as("lea"))).run?.step?.key).toBe("legal")
    await workflows.write("approve", { stepId: stepOf({ run }) })
    release()
    await reading
    expect(workflows.find("getLatest", record)?.data?.run?.step?.key).toBe("finance")
  })

  it("is read again when a later write's answer came first", async () => {
    const both = {
      name: "Both",
      steps: [{ key: "both", requires: [{ group: "legal" }, { group: "finance" }] }]
    } as const
    const { api, as, workflows, hold } = browser({ review: both }, { userId: "lea" })
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    const release = hold("respond")
    const approving = workflows.write("approve", { stepId: stepOf({ run }) })
    const response = async () => (await api.getLatest(record, as("lea"))).viewer.response
    await expect.poll(response).not.toBeNull()
    await workflows.write("retract", { stepId: stepOf({ run }) })
    expect(workflows.find("getLatest", record)).toMatchObject({ stale: false, data: { viewer: { response: null } } })
    release()
    expect((await approving).viewer.response).not.toBeNull()
    expect(workflows.find("getLatest", record)).toMatchObject({ stale: true, data: { viewer: { response: null } } })
  })

  it("doesn't undo what was read while it was under way", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    const release = hold("respond")
    const approving = workflows.write("approve", { stepId: stepOf({ run }) })
    await expect.poll(async () => (await api.getLatest(record, as("lea"))).run?.step?.key).toBe("finance")
    await api.cancel({ runId: run.id }, as("dana"))
    await workflows.load("getLatest", record)
    release()
    expect((await approving).run.state).toBe("running")
    expect(workflows.find("getLatest", record)).toMatchObject({ stale: true, data: { run: { state: "cancelled" } } })
  })

  it("puts its answer in a read that began after it and hasn't arrived", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    const release = hold("getLatest")
    const approving = workflows.write("approve", { stepId: stepOf({ run }) })
    const reading = workflows.load("getLatest", record)
    await approving
    expect(workflows.find("getLatest", record)).toMatchObject({
      state: "ready",
      data: { run: { step: { key: "finance" } } },
      stale: true
    })
    release()
    await reading
  })

  it("doesn't take an older run for the latest when that hasn't loaded", async () => {
    const lasting = { review: { ...review, steps: [review.steps[0]], valid: { for: 30 * day } } } as const
    const { api, as, workflows, after, unreachable } = browser(lasting, { userId: "ada" })
    const { run } = await api.respond(
      { decision: "approve", stepId: stepOf(await api.start(record, as("dana"))) },
      as("lea")
    )
    await after(1)
    await api.start(record, as("dana"))
    unreachable.add("getLatest").add("get")
    await expect(workflows.load("getLatest", record)).rejects.toMatchObject({ code: "NETWORK_ERROR" })
    await expect(workflows.load("get", { runId: run.id })).rejects.toMatchObject({ code: "NETWORK_ERROR" })
    await workflows.write("extend", { runId: run.id, validUntil: new Date(Date.now() + 60 * day * 1000) })
    expect(workflows.find("getLatest", record)?.stale).toBe(true)
    expect(workflows.find("get", { runId: run.id })).toMatchObject({ stale: false, data: { run: { id: run.id } } })
  })

  it("leaves a newer run in place when it's about an older one", async () => {
    const lasting = { review: { ...review, steps: [review.steps[0]], valid: { for: 30 * day } } } as const
    const { api, as, workflows, after } = browser(lasting, { userId: "ada" })
    const started = await api.start(record, as("dana"))
    const old = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("lea"))
    await after(1)
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    await workflows.write("extend", { runId: old.run.id, validUntil: new Date(Date.now() + 60 * day * 1000) })
    expect(workflows.find("getLatest", record)).toMatchObject({ stale: true, data: { run: { id: run.id } } })
  })

  it("leaves a newer run in place even when both started at the same moment", async () => {
    const lasting = { review: { ...review, steps: [review.steps[0]], valid: { for: 30 * day } } } as const
    const { api, as, workflows } = browser(lasting, { userId: "ada" })
    const old = await api.respond(
      { decision: "approve", stepId: stepOf(await api.start(record, as("dana"))) },
      as("lea")
    )
    const { run } = await api.start(record, as("dana"))
    expect(run.startedAt).toEqual(old.run.startedAt)
    await workflows.load("getLatest", record)
    await workflows.write("extend", { runId: old.run.id, validUntil: new Date(Date.now() + 60 * day * 1000) })
    expect(workflows.find("getLatest", record)).toMatchObject({ stale: true, data: { run: { id: run.id } } })
  })

  it("marks everything when it's refused, since the page may be out of date", async () => {
    const { api, as, workflows } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lou"))
    const late = workflows.write("reject", { stepId: stepOf({ run }) })
    expect(await refusal(late)).toMatchObject({ code: "CLOSED" })
    expect(workflows.find("getLatest", record)?.stale).toBe(true)
  })

  it("marks everything when a call for many had one refused", async () => {
    const { api, as, workflows } = open()
    const { run } = await api.start(record, as("dana"))
    await Promise.all([workflows.load("getLatest", record), workflows.load("inbox", undefined)])
    await api.respond({ decision: "approve", stepId: stepOf({ run }) }, as("lou"))
    const { results } = await workflows.write("approveMany", { stepIds: [stepOf({ run })] })
    expect(results).toMatchObject([{ ok: false, error: { code: "CLOSED" } }])
    expect([workflows.find("getLatest", record)?.stale, workflows.find("inbox", undefined)?.stale]).toEqual([
      true,
      true
    ])
  })

  it("puts in every run that a call for many returned", async () => {
    const { workflows } = open("dana")
    const footer = { ...record, spot: "footer" }
    await Promise.all([workflows.load("getLatest", record), workflows.load("getLatest", footer)])
    const { results } = await workflows.write("startMany", { runs: [record, footer, record] })
    expect(results.map(({ ok }) => ok)).toEqual([true, true, false])
    const found = [workflows.find("getLatest", record), workflows.find("getLatest", footer)]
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

  it("keeps both pages when a refresh invalidates the inbox", async () => {
    const { workflows, items } = await inbox()
    await workflows.loadMore("inbox", undefined)
    const ids = items().map(({ run }) => run.id)
    workflows.refresh()
    await workflows.load("inbox", undefined)
    expect(items().map(({ run }) => run.id)).toEqual(ids)
  })

  it("refetches both pages after approving an item on the second page", async () => {
    const { workflows, items } = await inbox()
    await workflows.loadMore("inbox", undefined)
    const { run } = items()[21]
    await workflows.write("approve", { stepId: stepOf({ run }) })
    await workflows.load("inbox", undefined)
    expect(items().map((item) => item.run.id)).not.toContain(run.id)
    expect(items()).toHaveLength(24)
  })

  it("stay out of date when a page is added to one that already was", async () => {
    const { workflows, items } = await inbox()
    workflows.refresh()
    await workflows.loadMore("inbox", undefined)
    expect(items()).toHaveLength(25)
    expect(workflows.find("inbox", undefined)?.stale).toBe(true)
  })

  it("stay out of date when the next page of one that already was doesn't load", async () => {
    const { workflows, items, unreachable } = await inbox()
    workflows.refresh()
    unreachable.add("inbox")
    await expect(workflows.loadMore("inbox", undefined)).rejects.toMatchObject({ code: "NETWORK_ERROR" })
    expect(items()).toHaveLength(20)
    expect(workflows.find("inbox", undefined)).toMatchObject({ stale: true, error: { code: "NETWORK_ERROR" } })
  })

  it("leave nothing behind when someone else signs in while a page loads", async () => {
    const { workflows } = await inbox()
    workflows.refresh()
    const reading = workflows.loadMore("inbox", undefined).catch((error: unknown) => error)
    workflows.reset()
    expect(await reading).toMatchObject({ code: "ABORTED" })
    expect(workflows.store.getSnapshot()).toEqual({ reads: {} })
  })

  it("have every latest run on a record, however many there are", async () => {
    const { api, as, workflows, asked } = open()
    const spots = Array.from({ length: 120 }, (_, index) => ({ ...record, spot: `frame:${index}` }))
    for (const start of [0, 50, 100]) {
      await api.startMany({ runs: spots.slice(start, start + 50) }, as("dana"))
    }
    await workflows.load("list", { ...design, latest: true })
    expect(workflows.find("list", { ...design, latest: true })?.data).toMatchObject({ cursor: null })
    expect(workflows.find("list", { ...design, latest: true })?.data?.items).toHaveLength(120)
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
    await Promise.all([app.workflows.load("getLatest", record), app.workflows.load("get", { runId: run.id })])
    app.asked()
    app.answered.length = 0
    const step = () => app.workflows.find("getLatest", record)?.data?.run?.step?.key
    const approve = async () => app.api.respond({ decision: "approve", stepId: stepOf({ run }) }, app.as("lou"))
    return { ...app, id: run.id, step, approve }
  }

  it("follows the list when that's read again", async () => {
    const { api, as, workflows, asked, id, approve } = await listed()
    await approve()
    await workflows.load("list", latest)
    const now = await api.getLatest(record, as("lea"))
    expect(now.run?.step?.key).toBe("finance")
    expect(workflows.find("getLatest", record)).toEqual({ state: "ready", data: now, error: null, stale: false })
    expect(workflows.find("get", { runId: id })).toEqual({ state: "ready", data: now, error: null, stale: false })
    expect(asked()).toEqual(["list"])
  })

  it("is read again instead when it was read while the list was on its way", async () => {
    const { workflows, answered, hold, step, approve } = await listed()
    const release = hold("list")
    const reading = workflows.load("list", latest)
    await expect.poll(() => answered).toEqual(["list"])
    await approve()
    await workflows.load("getLatest", record)
    release()
    await reading
    expect([step(), workflows.find("getLatest", record)?.stale]).toEqual(["finance", true])
  })

  it("is read again when the list was read while it was on its way", async () => {
    const { workflows, answered, hold, step, approve } = await listed()
    const release = hold("getLatest")
    const reading = workflows.load("getLatest", record)
    await expect.poll(() => answered).toEqual(["getLatest"])
    await approve()
    await workflows.load("list", latest)
    release()
    await reading
    expect([step(), workflows.find("getLatest", record)?.stale]).toEqual(["legal", true])
  })

  it.each([
    ["getLatest", "list"],
    ["list", "getLatest"]
  ] as const)("isn't read twice when both were on their way and agree, with the %s first", async (first, last) => {
    const { workflows, asked, hold, step, approve } = await listed()
    await approve()
    workflows.refresh()
    const releases = { getLatest: hold("getLatest"), list: hold("list") }
    const load = { getLatest: () => workflows.load("getLatest", record), list: () => workflows.load("list", latest) }
    const [sooner, later] = [load[first](), load[last]()]
    releases[first]()
    await sooner
    releases[last]()
    await later
    expect([step(), workflows.find("getLatest", record)?.stale]).toEqual(["finance", false])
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
    await api.respond({ decision: "approve", stepId: first.run.step.id }, as("lou"))
    await workflows.load("getLatest", shown)
    await workflows.loadMore("inbox", undefined)
    expect(workflows.find("getLatest", shown)).toMatchObject({
      stale: false,
      data: { run: { step: { key: "finance" } } }
    })
  })
})

describe("someone else signing in", () => {
  it("never sees what the last person could, or finishes what they were doing", async () => {
    const { api, as, workflows, hold } = open()
    const { run } = await api.start(record, as("dana"))
    await workflows.load("getLatest", record)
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
    expect((await api.getLatest(record)).run?.step?.key).toBe("finance")
  })
})

describe("a server render", () => {
  it("sends what it read to the page as JSON", async () => {
    const server = open()
    const { run } = await server.api.start(record, server.as("dana"))
    await Promise.all([
      server.workflows.load("getLatest", record),
      server.workflows.load("inbox", undefined),
      server.workflows.load("inboxCount", undefined),
      server.workflows.load("history", { runId: run.id }),
      server.workflows.load("status", record),
      server.workflows.load("preview", { ...record, subjectId: "acme-shop" }),
      server.workflows.load("get", { runId: "nope" }).catch(() => undefined)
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

describe("an organization's flows", () => {
  const definition = { name: "Own", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
  const input = { key: "own", subjectTypes: ["design"], definition } as const
  const admin = () =>
    browser(
      { review },
      { userId: "ada" },
      { subjects: { design: { flows: ["review"], orgFlows: true, canStart: () => true } } }
    )

  it("are read with their steps, and a change to one shows wherever it's read", async () => {
    const { workflows } = admin()
    const created = await workflows.write("createFlow", input)
    await Promise.all([
      workflows.load("listFlows", undefined),
      workflows.load("getFlow", { flow: "own" }),
      workflows.load("getLatest", { ...design, flow: "own" })
    ])
    expect(workflows.find("listFlows", undefined)?.data).toMatchObject([{ key: "own", name: "Own", problems: [] }])
    expect(workflows.find("getFlow", { flow: "own" })?.data).toEqual(created)
    const off = await workflows.write("updateFlow", { flow: "own", enabled: false })
    expect(workflows.find("getFlow", { flow: "own" })).toMatchObject({ stale: false, data: off })
    // Whether a record can start it has changed too.
    expect(workflows.find("getLatest", { ...design, flow: "own" })?.stale).toBe(true)
    expect(workflows.find("listFlows", undefined)?.stale).toBe(true)
  })

  it("aren't put back by the late answer to an earlier change", async () => {
    const { api, as, workflows, answered, hold } = admin()
    await workflows.write("createFlow", input)
    const release = hold("updateFlow")
    const changing = workflows.write("updateFlow", { flow: "own", enabled: false })
    await expect.poll(() => answered).toContain("updateFlow")
    const { flow: newest } = await api.updateFlow({ flow: "own", enabled: true }, as("ada"))
    await workflows.load("getFlow", { flow: "own" })
    release()
    expect((await changing).version).toBeLessThan(newest.version)
    expect(workflows.find("getFlow", { flow: "own" })).toMatchObject({ stale: true, data: newest })
  })

  it("are gone when someone else removed them first", async () => {
    const { api, as, workflows, sent } = admin()
    await api.createFlow(input, as("ada"))
    await api.removeFlow({ flow: "own" }, as("ada"))
    expect(await workflows.write("removeFlow", { flow: "own", ifVersion: 1 })).toBeUndefined()
    expect(sent).toMatchObject([{ address: "DELETE /flows/own?ifVersion=1", body: null }])
  })

  it("aren't shown as they were once they're removed", async () => {
    const { workflows } = admin()
    await workflows.write("createFlow", input)
    await workflows.load("getFlow", { flow: "own" })
    await workflows.write("removeFlow", { flow: "own" })
    expect(workflows.find("getFlow", { flow: "own" })?.stale).toBe(true)
    await expect(workflows.load("getFlow", { flow: "own" })).rejects.toMatchObject({ code: "NOT_FOUND" })
  })
})

describe("an organization's history", () => {
  it("has its dates again, and is out of date after any change to a run", async () => {
    const { api, as, workflows } = open("ada")
    const { run } = await api.start(record, as("dana"))
    const today = { from: new Date() }
    await workflows.load("organizationHistory", today)
    const read = () => workflows.find("organizationHistory", today)
    expect(read()?.data?.items).toEqual((await api.organizationHistory(today, as("ada"))).entries)
    await workflows.write("override", { stepId: stepOf({ run }), decision: "approve" })
    expect(read()?.stale).toBe(true)
  })
})

describe("the app's own types", () => {
  it("say what each call takes", () => {
    const { app, workflows } = browser(flows, { userId: null })
    const { latestRun, startRun } = createWorkflowsRepository<typeof app>().endpoints
    expectTypeOf<Parameters<typeof latestRun.run>[1]>().toEqualTypeOf<
      Parameters<typeof workflows.load<"getLatest">>[1]
    >()
    expectTypeOf<Parameters<typeof startRun.run>[1]>().toEqualTypeOf<Parameters<typeof workflows.write<"start">>[1]>()
    type Latest = Parameters<typeof workflows.load<"getLatest">>[1]
    expectTypeOf<Latest["flow"]>().toEqualTypeOf<keyof typeof flows>()
    const start = async () =>
      // @ts-expect-error The flow asks a client.
      workflows.write("start", { ...design, flow: "design-approval" })
    expectTypeOf(start).returns.resolves.toHaveProperty("viewer")
  })

  it("take any flow when the app's type doesn't say which it has", () => {
    const workflows = createWorkflowsClient(createBetterAppsClient({ http: { workflows: workflowsHttp } }))
    const any = { ...design, flow: "any" }
    expectTypeOf(workflows.load<"getLatest">).toBeCallableWith("getLatest", any)
    expectTypeOf(workflows.load<"list">).toBeCallableWith("list", { ...design, latest: true })
    expectTypeOf(workflows.write<"approve">).toBeCallableWith("approve", { stepId: "step" })
    expectTypeOf(workflows.write<"start">).toBeCallableWith("start", { ...any, data: { pages: 3 } })
    const definition = { name: "Own", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
    const flow = { key: "own", subjectTypes: ["design"], definition }
    expectTypeOf(workflows.write<"createFlow">).toBeCallableWith("createFlow", flow)
  })

  it("know the checks an app has, and that it has none", () => {
    type Without = { flows: typeof flows; subjects: { design: Record<never, never> } }
    expectTypeOf<CheckKeyOf<Without>>().toBeNever()
    expectTypeOf<CheckKeyOf<Without & { checks: { brand: { name: string } } }>>().toEqualTypeOf<"brand">()
  })
})
