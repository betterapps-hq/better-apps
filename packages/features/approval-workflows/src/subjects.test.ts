import { describe, expect, it } from "vite-plus/test"
import { linkFor, sam, setup, visit } from "../test/app.js"
import { workflowSubjectTypes, type Flow } from "./index.js"

const review = { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow

describe("a run as a subject", () => {
  it("can be seen by whoever sees its data, and not by the people it asks", async () => {
    const { app, api, as, given, identity } = setup({ review })
    given.groups.legal = [sam, { userId: "cleo" }]
    const start = async (subjectType: "design" | "page") => {
      const { run } = await api.start({ subjectType, subjectId: "acme-site", flow: "review" }, as("dana"))
      return { subjectType: workflowSubjectTypes.run, subjectId: run?.id ?? "" }
    }
    const [design, page] = [await start("design"), await start("page")]
    const { subjects } = app
    const sees = async (userId: Parameters<typeof as>[0]) =>
      Promise.all([design, page].map(async (ref) => subjects.canView(identity.actor(userId), ref)))
    expect(await sees("max")).toEqual([true, true])
    expect(await sees("gus")).toEqual([false, false])
    expect(await sees("cleo")).toEqual([false, false])
    const request = visit([linkFor("acme-site")], identity.headers("cleo"))
    expect(await subjects.canView(identity.actor("cleo"), design, { request })).toBe(false)
    expect(await subjects.canView(null, page)).toBe(false)
    expect(await subjects.getOrgIds([design, { ...design, subjectId: "missing" }])).toEqual(["acme", null])
    expect(await subjects.canView(identity.actor("ada"), { ...design, subjectId: "missing" })).toBe(false)
  })
})

describe("whether a run is restricted", () => {
  it("is what the app says of its record, and yes for one that's gone", async () => {
    const { app, api, as } = setup({ review })
    const isRestricted = async (subjectId: string) => {
      const { run } = await api.start({ subjectType: "design", subjectId, flow: "review" }, as("dana"))
      return app.subjects.isRestricted({ subjectType: workflowSubjectTypes.run, subjectId: run.id })
    }
    expect([await isRestricted("acme-site"), await isRestricted("acme-secret")]).toEqual([false, true])
    expect(await app.subjects.isRestricted({ subjectType: workflowSubjectTypes.run, subjectId: "missing" })).toBe(true)
  })
})

describe("what being asked shares", () => {
  it("still lets people in by their account when addresses can't be read", async () => {
    const { app, api, as, given, identity, errors } = setup({ review })
    given.groups.legal = [{ userId: "cleo" }, sam]
    await api.start({ subjectType: "design", subjectId: "acme-site", flow: "review" }, as("dana"))
    identity.getUsers = async () => {
      throw new Error("The provider is down.")
    }
    const request = visit([], identity.headers("cleo"))
    const site = { subjectType: "design", subjectId: "acme-site" }
    expect(await app.subjects.canView(identity.actor("cleo"), site, { request })).toBe(true)
    expect(errors).toMatchObject([{ message: "The provider is down." }])
  })

  it("shares nothing on a kind of record workflows don't know", async () => {
    const { app, identity } = setup({ review }, { subjects: { page: { flows: ["review"] } } })
    const request = visit([], identity.headers("cleo"))
    const site = { subjectType: "design", subjectId: "acme-site" }
    expect((await app.subjects.getVisitor(site, { actor: identity.actor("cleo"), request })).shares).toEqual([])
  })
})
