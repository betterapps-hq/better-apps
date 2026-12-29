import { describe, expect, it } from "vite-plus/test"
import { setup } from "../test/app.js"

describe("a feature that hears every event", () => {
  it("hears which organization a domain is of", async () => {
    const { api, as, heard } = setup()
    const { domain } = await api.add({ kind: "subdomain", label: "acme" }, as("ada"))
    await api.add({ kind: "custom", hostname: "links.globex.com" }, as("gus"))
    await api.remove({ domainId: domain.id }, as("ada"))
    expect(heard.map(({ type, orgId, isRestricted }) => ({ type, orgId, isRestricted }))).toEqual([
      { type: "domain.added", orgId: "acme", isRestricted: false },
      { type: "domain.primary.changed", orgId: "acme", isRestricted: false },
      { type: "domain.added", orgId: "globex", isRestricted: false },
      { type: "domain.removed", orgId: "acme", isRestricted: false },
      // Nothing is left to be the primary one, and it's still Acme's news.
      { type: "domain.primary.changed", orgId: "acme", isRestricted: false }
    ])
    expect(heard.at(-1)?.data).toEqual({ orgId: "acme", domain: null })
    const about = [{ subjectType: "domains.domain", subjectId: domain.id }]
    expect(heard.filter(({ orgId }) => orgId === "acme").map(({ subjects }) => subjects)).toEqual([
      about,
      about,
      about,
      []
    ])
  })

  it("has an example of each", () => {
    const without = Object.entries(setup().feature.events).filter(([, event]) => event.getOrgId && !event.example)
    expect(without).toEqual([])
  })
})
