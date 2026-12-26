// The addresses of workflows' calls, reached over HTTP as a program that knows only them would.
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { linkFor, setup, type Link, type UserId } from "../test/app.js"
import type { Flow, OrganizationFlow, OrganizationHistoryPage, RunAndViewer, WorkflowRun } from "./index.js"

const record = { subjectType: "design", subjectId: "acme-site", flow: "review" } as const
const site = "/subjects/design/acme-site/flows/review"
const review = {
  name: "Review",
  steps: [
    { key: "legal", requires: [{ group: "legal" }] },
    { key: "brand", requires: [{ check: "brand" }] }
  ]
} as const satisfies Flow
const short = { name: "Short", steps: [review.steps[0]], valid: { for: 30 * 24 * 60 * 60 } } as const satisfies Flow
const paid = { ...short, data: z.object({ cents: z.number().int() }) } as const satisfies Flow
const own = {
  key: "own",
  subjectTypes: ["design"],
  definition: { name: "Own", steps: [{ key: "legal", requires: [{ group: "legal" }] }] }
}

type Answer = {
  run: WorkflowRun
  viewer: RunAndViewer["viewer"]
  runs: RunAndViewer[]
  items: RunAndViewer[]
  entries: OrganizationHistoryPage["entries"]
  results: { ok: boolean; run?: WorkflowRun; error?: { code: string; issues?: { path: string[] }[] } }[]
  flow: OrganizationFlow
  flows: OrganizationFlow[]
  error: { code: string }
}

/** The test app, called only over HTTP. */
function calling() {
  const rules = { flows: ["review", "short", "paid"], orgFlows: true, canStart: () => true }
  const app = setup(
    { review, short, paid },
    {
      subjects: {
        design: {
          ...rules,
          canApproveWhenShared: ({ share }: { share: { metadata: Readonly<Record<string, unknown>> | null } }) =>
            share.metadata?.canApprove === true
        },
        invoice: { flows: ["short"] }
      }
    }
  )
  const call = async (address: string, userId: UserId | null, body?: unknown, headers: Record<string, string> = {}) => {
    const signedIn = userId === null ? {} : app.identity.headers(userId)
    const response = await app.send(address, body, { ...signedIn, ...headers })
    const text = await response.text()
    return {
      status: response.status,
      location: response.headers.get("location"),
      json: (text === "" ? null : JSON.parse(text)) as Answer
    }
  }
  const start = async (flow: "review" | "short" = "review") =>
    (await call("POST /runs", "dana", { ...record, flow })).json.run
  const codeOf = async (...args: Parameters<typeof call>) => {
    const { status, json } = await call(...args)
    return [status, json.error.code]
  }
  return { ...app, call, start, codeOf }
}

describe("the addresses of runs", () => {
  it("start one with 201 and where it is, then read it", async () => {
    const { call } = calling()
    const { status, location, json } = await call("POST /runs", "dana", { ...record, title: "Homepage" })
    expect(status).toBe(201)
    expect(location).toBe(`/api/apps/workflows/runs/${json.run.id}`)
    const { run } = json
    expect((await call(`GET /runs/${run.id}`, "dana")).json).toEqual(json)
    expect((await call(`GET ${site}/runs/latest`, "dana")).json).toEqual(json)
    expect((await call(`GET ${site}/status`, "dana")).json).toEqual({
      approved: false,
      latest: { id: run.id, state: "running", version: null }
    })
    const history = await call(`GET /runs/${run.id}/history?limit=1`, "dana")
    expect(history).toMatchObject({ status: 200, json: { entries: [{ type: "step.opened" }] } })
    expect((await call("GET /runs/nope", "dana")).status).toBe(404)
  })

  it("list a record's runs, an organization's and the ones waiting on a check", async () => {
    const { call, start, codeOf } = calling()
    const run = await start()
    const latest = "GET /runs?subjectType=design&subjectId=acme-site&latest=true&limit=10"
    expect((await call(latest, "dana")).json.runs).toMatchObject([{ run: { id: run.id } }])
    expect((await call("GET /runs?open=false", "ada")).json.runs).toEqual([])
    expect((await call("GET /checks/brand/runs", "ada")).json.runs).toEqual([])
    await call(`PUT /steps/${run.step?.id}/responses/me`, "lea", { decision: "approve" })
    expect((await call("GET /checks/brand/runs", "ada")).json.runs).toMatchObject([{ run: { id: run.id } }])
    expect(await codeOf("GET /checks/brand/runs", "dana")).toEqual([403, "FORBIDDEN"])
    // A list of a check's runs is its own address, not a filter.
    expect(await codeOf("GET /runs?check=brand", "ada")).toEqual([400, "INVALID_INPUT"])
  })

  it("start many, and answer each in order with what `start` would have", async () => {
    const { call } = calling()
    const runs = [record, record, { ...record, flow: "paid", data: { cents: "lots" } }, { ...record, spot: "footer" }]
    const { status, json } = await call("POST /run-batches", "dana", { runs })
    expect(status).toBe(200)
    expect(json.results).toMatchObject([
      { ok: true, run: { spot: null } },
      { ok: false, error: { code: "CONFLICT" } },
      { ok: false, error: { code: "INVALID_INPUT", issues: [{ path: ["cents"] }] } },
      { ok: true, run: { spot: "footer" } }
    ])
    const records = [record, { ...record, subjectId: "globex-1" }]
    const { json: found } = await call("POST /status-queries", "dana", { records })
    expect(found).toMatchObject({ statuses: [{ approved: false, latest: { state: "running" } }, null] })
  })

  it("cancel one for good, whoever does it again", async () => {
    const { call, start, codeOf } = calling()
    const run = await start()
    const first = await call(`PUT /runs/${run.id}/cancellation`, "dana", { note: "Client left." })
    expect(first).toMatchObject({ status: 200, json: { run: { state: "cancelled" } } })
    const again = await call(`PUT /runs/${run.id}/cancellation`, "dana")
    expect(again).toMatchObject({ status: 200, json: { run: first.json.run } })
    const step = `/steps/${run.step?.id}`
    expect(await codeOf(`PUT ${step}/responses/me`, "lea", { decision: "approve" })).toEqual([409, "CLOSED"])
    expect(await codeOf(`POST ${step}/reminders`, "ada", {})).toEqual([409, "CLOSED"])
  })

  it("renew an approval with 201 and where the new run is, and extend the old one", async () => {
    const { call, start, codeOf } = calling()
    const run = await start("short")
    expect(await codeOf(`POST /runs/${run.id}/renewals`, "dana", {})).toEqual([409, "CONFLICT"])
    await call(`PUT /steps/${run.step?.id}/responses/me`, "lea", { decision: "approve" })
    expect(await codeOf(`PUT /runs/${run.id}/cancellation`, "dana", {})).toEqual([409, "CLOSED"])
    const validUntil = "2100-01-01T00:00:00.000Z"
    const extended = await call(`PATCH /runs/${run.id}`, "ada", { validUntil })
    expect(extended).toMatchObject({ status: 200, json: { run: { id: run.id, validUntil } } })
    const renewed = await call(`POST /runs/${run.id}/renewals`, "dana", {})
    expect(renewed.status).toBe(201)
    expect(renewed.json.run.id).not.toBe(run.id)
    expect(renewed.location).toBe(`/api/apps/workflows/runs/${renewed.json.run.id}`)
  })

  it.each([
    ["who it's for", { starter: { userId: "lea" } }],
    ["when its approval ends", { validUntil: "2030-01-01T00:00:00.000Z" }],
    ["a field nobody has", { colour: "red" }]
  ])("refuse a browser that says %s", async (_what, extra) => {
    const { call, codeOf } = calling()
    expect(await codeOf("POST /runs", "dana", { ...record, ...extra })).toEqual([400, "INVALID_INPUT"])
    expect((await call(`GET ${site}/runs/latest`, "dana")).json.run).toBeNull()
  })

  it.each(["GET /runs", "GET /checks/brand/runs", "GET /inbox", "GET /inbox-count", "GET /history", "GET /flows"])(
    "refuse a browser that names an organization at %s",
    async (address) => {
      const { codeOf } = calling()
      expect(await codeOf(`${address}?orgId=globex`, "ada")).toEqual([400, "INVALID_INPUT"])
    }
  )
})

describe("the addresses of steps", () => {
  it("keep one response for each person, which they can take back", async () => {
    const { call, start, codeOf } = calling()
    const run = await start()
    const mine = `/steps/${run.step?.id}/responses/me`
    const said = { decision: "approve", note: "Clear.", data: { page: 2 } }
    expect((await call("GET /inbox", "lea")).json.items).toMatchObject([{ run: { id: run.id } }])
    expect((await call("GET /inbox-count", "lea")).json).toEqual({ count: 1 })
    expect(await codeOf(`DELETE ${mine}`, "mia")).toEqual([403, "FORBIDDEN"])
    const first = await call(`PUT ${mine}`, "lea", said)
    expect(first).toMatchObject({ status: 200, json: { run: { step: { key: "brand" } } } })
    expect((await call(`PUT ${mine}`, "lea", said)).json).toEqual(first.json)
    expect(await codeOf(`PUT ${mine}`, "lea", { ...said, note: "Not clear." })).toEqual([409, "CLOSED"])
    expect(await codeOf(`DELETE ${mine}`, "lea")).toEqual([409, "CLOSED"])
  })

  it("take back a response at an open step, as often as they're asked", async () => {
    const { call, api, as, given } = calling()
    given.groups.legal = [{ userId: "lea" }, { userId: "lou" }]
    const both = {
      ...own,
      definition: { name: "Both", steps: [{ key: "both", requires: [{ group: "legal", count: 2 }] }] }
    }
    await api.createFlow(both as never, as("ada"))
    const { json } = await call("POST /runs", "dana", { ...record, flow: "own" })
    const mine = `/steps/${json.run.step?.id}/responses/me`
    expect((await call(`PUT ${mine}`, "lea", { decision: "reject" })).json.run.state).toBe("rejected")
    const again = (await call("POST /runs", "dana", { ...record, flow: "own" })).json.run
    const next = `/steps/${again.step?.id}/responses/me`
    expect((await call(`PUT ${next}`, "lea", { decision: "abstain" })).json.viewer.response?.decision).toBe("abstain")
    for (const _time of [1, 2]) {
      expect(await call(`DELETE ${next}`, "lea")).toMatchObject({ status: 200, json: { viewer: { response: null } } })
    }
  })

  it("take who the page showed from a header, and from nowhere else", async () => {
    const { call, codeOf, api, as, given } = calling()
    given.groups.legal = [{ name: "Sam Client", email: "sam@client.test" }]
    const { run } = await api.start(record, as("dana"))
    const opened = (link: Link) => ({ "x-links": JSON.stringify([link]) })
    const links = opened(linkFor("acme-site"))
    const { viewer } = (await call(`GET ${site}/runs/latest`, null, undefined, links)).json
    const mine = `PUT /steps/${run.step?.id}/responses/me`
    const said = { decision: "approve" }
    expect(await codeOf(mine, null, said, links)).toEqual([401, "UNAUTHENTICATED"])
    expect(await codeOf(mine, null, { ...said, author: viewer.author }, links)).toEqual([400, "INVALID_INPUT"])
    const kim = opened({ ...linkFor("acme-site"), person: { name: "Kim", id: "kim@client.test" } })
    const header = { "shown-author": JSON.stringify(viewer.author) }
    expect(await codeOf(mine, null, said, { ...kim, ...header })).toEqual([409, "CONFLICT"])
    const { status, json } = await call(mine, null, said, { ...links, ...header })
    expect([status, json.run.steps[0]?.state]).toEqual([200, "approved"])
  })

  it("approve many, each on its own", async () => {
    const { call, start } = calling()
    const run = await start()
    const shown = { "shown-author": JSON.stringify({ type: "user", userId: "lea" }) }
    const { status, json } = await call("POST /approval-batches", "lea", { stepIds: [run.step?.id, "nope"] }, shown)
    expect(status).toBe(200)
    expect(json.results).toMatchObject([
      { ok: true, run: { id: run.id } },
      { ok: false, error: { code: "NOT_FOUND" } }
    ])
  })

  it("ask someone else, remind them and decide for them, for an admin", async () => {
    const { call, start, codeOf } = calling()
    const step = `/steps/${(await start()).step?.id}`
    const to = { userId: "mia" }
    expect((await call(`POST ${step}/reassignments`, "ada", { from: { userId: "lea" }, to })).status).toBe(200)
    expect((await call(`POST ${step}/reminders`, "ada", {})).status).toBe(200)
    expect(await codeOf(`POST ${step}/reminders`, "ada", {})).toEqual([429, "RATE_LIMITED"])
    expect(await codeOf(`POST ${step}/overrides`, "dana", { decision: "approve" })).toEqual([403, "FORBIDDEN"])
    const { status, json } = await call(`POST ${step}/overrides`, "ada", { decision: "approve" })
    expect([status, json.run.step?.key]).toEqual([200, "brand"])
    expect((await call("GET /history?limit=1", "ada")).json.entries).toMatchObject([{ type: "step.opened" }])
  })
})

describe("the addresses of an organization's flows", () => {
  it("make one with 201 and where it is, then read, change and remove it", async () => {
    const { call, codeOf } = calling()
    const made = await call("POST /flows", "ada", own)
    expect([made.status, made.location]).toEqual([201, "/api/apps/workflows/flows/own"])
    expect(made.json.flow).toEqual({ ...own, name: "Own", enabled: true, version: 1, problems: [] })
    expect(await codeOf("POST /flows", "ada", own)).toEqual([409, "TAKEN"])
    expect((await call("GET /flows/own", "ada")).json).toEqual(made.json)
    expect((await call("GET /flows", "ada")).json.flows).toMatchObject([{ key: "own", version: 1 }])
    expect((await call("PATCH /flows/own", "ada", { enabled: true })).json).toEqual(made.json)
    const off = await call("PATCH /flows/own", "ada", { enabled: false, ifVersion: 1 })
    expect(off).toMatchObject({ status: 200, json: { flow: { enabled: false, version: 2 } } })
    expect(await codeOf("DELETE /flows/own?ifVersion=1", "ada")).toEqual([409, "CONFLICT"])
    expect(await call("DELETE /flows/own?ifVersion=2", "ada")).toMatchObject({ status: 204, json: null })
    expect(await codeOf("DELETE /flows/own", "ada")).toEqual([404, "NOT_FOUND"])
    expect(await codeOf("GET /flows/own", "ada")).toEqual([404, "NOT_FOUND"])
  })

  it("never give one a new key", async () => {
    const { call, codeOf } = calling()
    await call("POST /flows", "ada", own)
    expect(await codeOf("PATCH /flows/own", "ada", { key: "other" })).toEqual([400, "INVALID_INPUT"])
  })
})
