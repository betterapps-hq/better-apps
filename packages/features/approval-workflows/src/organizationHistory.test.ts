import { describe, expect, it } from "vite-plus/test"
import { day, flows, hour, refusal, setup, stepOf, stopTheClock } from "../test/app.js"
import type { Flow, OrganizationHistoryPage } from "./index.js"

stopTheClock()

const design = { subjectType: "design", flow: "review" } as const
const review = { name: "Review", steps: [{ key: "legal", requires: [{ group: "legal" }] }] } as const satisfies Flow
const seen = ({ entries }: OrganizationHistoryPage) => entries.map(({ run, type }) => `${run.subjectId} ${type}`)

/** Two of acme's runs a day apart, and one of globex's. */
async function twoDays() {
  const app = setup({ review })
  const { api, as, after } = app
  const first = await api.start({ ...design, subjectId: "acme-site", title: "Site" }, as("dana"))
  await api.start({ ...design, subjectId: "globex-site" }, as("gus"))
  await after(day)
  await api.start({ ...design, subjectId: "acme-shop" }, as("dana"))
  await api.respond({ decision: "approve", stepId: stepOf(first), note: "Clear." }, as("lea"))
  return app
}

describe("organizationHistory", () => {
  it("has everything that happened to an organization's runs, the latest first", async () => {
    const { api, as } = await twoDays()
    const page = await api.organizationHistory(undefined, as("ada"))
    expect(seen(page).slice(-2)).toEqual(["acme-site step.opened", "acme-site run.started"])
    expect(seen(page).filter((entry) => entry.startsWith("acme-shop"))).toEqual([
      "acme-shop step.opened",
      "acme-shop run.started"
    ])
    expect(seen(page)).toHaveLength(7)
    expect(page.cursor).toBeNull()
    expect(page.entries.find(({ type }) => type === "response.recorded")).toMatchObject({
      person: { userId: "lea" },
      response: { note: "Clear." },
      run: { subjectId: "acme-site", flow: "review", name: "Review", title: "Site" }
    })
  })

  it("takes times, from the first and up to the second", async () => {
    const { api, as } = await twoDays()
    const start = new Date(Date.now() - day * 1000)
    const between = async (from: Date | undefined, to: Date | undefined) =>
      seen(await api.organizationHistory({ from, to }, as("ada"))).length
    expect(await between(new Date(), undefined)).toBe(5)
    expect(await between(undefined, new Date())).toBe(2)
    expect(await between(start, new Date(start.getTime() + 1))).toBe(2)
    expect(await between(new Date(start.getTime() + hour * 1000), new Date())).toBe(0)
  })

  it("takes them over HTTP as ISO text with an offset, and nothing else", async () => {
    const { send, identity } = await twoDays()
    const read = async (from: string) =>
      send(`GET /history?${new URLSearchParams({ from })}`, undefined, identity.headers("ada"))
    for (const from of ["2026-03-03T09:00:00.000Z", "2026-03-03T10:00:00+01:00"]) {
      const response = await read(from)
      expect(((await response.json()) as OrganizationHistoryPage).entries).toHaveLength(5)
    }
    for (const from of ["2026-03-03", "2026-03-03T09:00:00", "1772528400000", "yesterday"]) {
      const response = await read(from)
      expect([response.status, await response.json()]).toMatchObject([400, { error: { code: "INVALID_INPUT" } }])
    }
  })

  it("comes in pages that leave nothing out, whatever shares a time", async () => {
    const { api, as } = await twoDays()
    const all = await api.organizationHistory(undefined, as("ada"))
    const ids: string[] = []
    let cursor: string | null | undefined
    do {
      const page = await api.organizationHistory({ limit: 2, cursor: cursor ?? undefined }, as("ada"))
      ids.push(...page.entries.map(({ id }) => id))
      cursor = page.cursor
    } while (cursor !== null)
    expect(ids).toEqual(all.entries.map(({ id }) => id))
    const broken = api.organizationHistory({ cursor: "nothing" }, as("ada"))
    expect(await refusal(broken)).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("is for that organization's admins, and server code that names it", async () => {
    const { api, as } = await twoDays()
    expect(await refusal(api.organizationHistory(undefined, as("dana")))).toMatchObject({ code: "FORBIDDEN" })
    // Only server code can name one.
    for (const orgId of ["acme", "globex"]) {
      const named = api.organizationHistory({ orgId }, as("gus"))
      expect(await refusal(named)).toMatchObject({ code: "INVALID_INPUT" })
    }
    expect(await refusal(api.organizationHistory(undefined, { actor: null }))).toMatchObject({
      code: "UNAUTHENTICATED"
    })
    expect(await refusal(api.organizationHistory())).toMatchObject({ code: "INVALID_INPUT" })
    expect(seen(await api.organizationHistory({ orgId: "globex" }))).toEqual([
      "globex-site step.opened",
      "globex-site run.started"
    ])
  })

  it("leaves out who voted in a closed vote, in full pages", async () => {
    const vote = { subjectType: "application", subjectId: "hoa-fence", flow: "structure-application" } as const
    const { api, as } = setup(flows)
    const started = await api.start(vote, as("amy"))
    const next = await api.respond({ decision: "approve", stepId: stepOf(started) }, as("stan"))
    for (const voter of ["cal", "cam", "cat"] as const) {
      await api.respond({ decision: "approve", stepId: stepOf(next) }, as(voter))
    }
    const first = await api.organizationHistory({ limit: 2 }, as("stan"))
    expect(first.entries).toHaveLength(2)
    const rest = await api.organizationHistory({ limit: 50, cursor: first.cursor ?? "" }, as("stan"))
    const said = JSON.stringify([first, rest])
    expect(said).toContain('"stan"')
    expect(said).not.toMatch(/"(cal|cam|cat)"/)
  })
})
