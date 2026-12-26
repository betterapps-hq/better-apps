import { defineAnchor, elementAnchor } from "@better-apps/anchors"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { linkFor, refusal, sam, setup, stepOf } from "../test/app.js"
import type { Flow } from "./index.js"

const design = { subjectType: "design", subjectId: "acme-site" } as const
const record = { ...design, flow: "sign-off", spot: "frame:hero" } as const
const signOff = {
  name: "Sign-off",
  steps: [
    { key: "client", requires: [{ chosen: "client" }] },
    { key: "legal", requires: [{ group: "legal" }] }
  ]
} as const satisfies Flow
const approvers = { client: [sam] }
const hero = { kind: "element", value: { selector: "[data-frame='hero']" } } as const

const app = () => setup({ "sign-off": signOff }, { anchors: [elementAnchor()] })

describe("a run's pin", () => {
  it("is read with the run, by everyone who sees the run", async () => {
    const { api, as, from } = app()
    const { run } = await api.start({ ...record, version: "v1", anchor: hero, approvers }, as("dana"))
    expect(run).toMatchObject({ spot: "frame:hero", anchor: { ...hero, version: "v1" } })
    expect((await api.getLatest(record, from(linkFor("acme-site")))).run).toMatchObject({ anchor: hero })
  })

  it("can say what it was made on, and is empty without one", async () => {
    const { api, as } = app()
    const made = { ...hero, version: "v0" }
    const first = await api.start({ ...record, version: "v1", anchor: made, approvers }, as("dana"))
    expect(first.run.anchor).toEqual(made)
    const second = await api.start({ ...record, spot: "frame:footer", version: "v1", approvers }, as("dana"))
    expect(second.run.anchor).toBeNull()
  })

  it.each([
    ["a kind the app doesn't have", { kind: "line", value: 4 }],
    ["a value its kind refuses", { kind: "element", value: { selector: "a[href]" } }]
  ])("refuses %s", async (_what, anchor) => {
    const { api, as } = app()
    const start = api.start({ ...record, anchor, approvers } as never, as("dana"))
    expect(await refusal(start)).toMatchObject({ code: "INVALID_INPUT" })
    expect((await api.getLatest(record, as("dana"))).run).toBeNull()
  })

  it("is at most 4 KB", async () => {
    const line = defineAnchor({ kind: "line", schema: z.object({ text: z.string() }) })
    const { api, as } = setup({ "sign-off": signOff }, { anchors: [line] })
    const anchor = { kind: "line", value: { text: "x".repeat(5000) } }
    expect(await refusal(api.start({ ...record, anchor, approvers }, as("dana")))).toEqual({
      code: "INVALID_INPUT",
      message: "An anchor must be at most 4 KB."
    })
  })

  it("is refused when JSON can't hold it", async () => {
    const line = defineAnchor({ kind: "line", schema: z.object({ number: z.coerce.bigint() }) })
    const { api, as } = setup({ "sign-off": signOff }, { anchors: [line] })
    const anchor = { kind: "line", value: { number: 4n } }
    expect(await refusal(api.start({ ...record, anchor, approvers }, as("dana")))).toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it("comes along when an approval is renewed", async () => {
    const { api, as } = app()
    const started = await api.start({ ...record, version: "v1", anchor: hero, approvers }, as("dana"))
    const next = await api.respond(
      { decision: "approve", stepId: stepOf(started) },
      { author: { type: "external", name: sam.name, id: sam.email } }
    )
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(next) }, as("lea"))
    expect((await api.renew({ runId: run.id }, as("dana"))).run.anchor).toEqual({ ...hero, version: "v1" })
  })

  it("must be a kind that's set up once", () => {
    expect(() => setup({ "sign-off": signOff }, { anchors: [elementAnchor(), elementAnchor()] })).toThrow("twice")
  })
})

describe("moveSpot", () => {
  async function pinned() {
    const given = app()
    const { run } = await given.api.start({ ...record, version: "v1", anchor: hero, approvers }, given.as("dana"))
    return { ...given, id: run.id, run }
  }

  it("moves a pin and nothing else", async () => {
    const { api, id, run } = await pinned()
    const before = await api.history({ runId: id })
    const header = { kind: "element", value: { selector: "#header" } } as const
    const moved = await api.moveSpot({ runId: id, anchor: header, anchorVersion: "v2" })
    expect(moved).toEqual({ ...(await api.get({ runId: id })).run, anchor: { ...header, version: "v2" } })
    expect(moved).toMatchObject({
      version: "v1",
      state: "running",
      step: { id: run.step?.id }
    })
    expect(await api.history({ runId: id })).toEqual(before)
  })

  it("says a pin is still right for a new version, or takes it away", async () => {
    const { api, id } = await pinned()
    expect((await api.moveSpot({ runId: id, anchorVersion: "v2" })).anchor).toEqual({ ...hero, version: "v2" })
    expect((await api.moveSpot({ runId: id, anchor: null })).anchor).toBeNull()
    expect(await refusal(api.moveSpot({ runId: id, anchorVersion: "v3" }))).toMatchObject({ code: "INVALID_INPUT" })
    expect(await refusal(api.moveSpot({ runId: id }))).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("isn't undone by a response that was on its way", async () => {
    let interrupt = async (): Promise<unknown> => null
    const { api, as } = setup(
      { "sign-off": signOff },
      {
        anchors: [elementAnchor()],
        groups: {
          legal: async () => {
            await interrupt()
            return [{ userId: "lea" }]
          }
        }
      }
    )
    const started = await api.start({ ...record, version: "v1", anchor: hero, approvers }, as("dana"))
    interrupt = async () => api.moveSpot({ runId: started.run.id, anchorVersion: "v2" })
    const author = { type: "external", name: sam.name, id: sam.email } as const
    const { run } = await api.respond({ decision: "approve", stepId: stepOf(started) }, { author })
    expect(run).toMatchObject({ step: { key: "legal" }, anchor: { version: "v2" } })
  })

  it("is only for the app's server, and for a run that exists", async () => {
    const { api, id, send, identity } = await pinned()
    expect((await send("POST /moveSpot", { runId: id, anchor: null }, identity.headers("ada"))).status).toBe(404)
    // The one address that changes a run doesn't take a pin.
    expect((await send(`PATCH /runs/${id}`, { anchor: null }, identity.headers("ada"))).status).toBe(400)
    expect(await refusal(api.moveSpot({ runId: "nope", anchor: null }))).toMatchObject({ code: "NOT_FOUND" })
  })
})
