import { describe, expect, it } from "vite-plus/test"
import { options, setup } from "../test/app.js"

const onInvoice = { subjectType: "invoice", subjectId: "inv-1" } as const

describe("a feature that hears every event", () => {
  /** What it has heard since the last time. */
  const heardBy = (t: ReturnType<typeof setup>) =>
    t.heard.splice(0).map(({ type, orgId, isRestricted, data }) => {
      const { subjectId, reason } = data as { subjectId: string; reason?: string }
      return { type, orgId, isRestricted, subjectId, ...(reason === undefined ? {} : { reason }) }
    })

  it("hears which record a reaction is on", async () => {
    const t = setup()
    await t.api.react({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.unreact({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    expect(t.heard.map(({ subjects }) => subjects)).toEqual([[onInvoice], [onInvoice]])
  })

  it("hears which organization a reaction is in, unless the app says that the record is restricted", async () => {
    const t = setup()
    await t.api.react({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.unreact({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.react({ subjectType: "page", subjectId: "home", emoji: "👍" }, t.as("bob"))
    await t.api.react({ subjectType: "invoice", subjectId: "inv-salaries", emoji: "👎" }, t.as("bob"))
    expect(heardBy(t)).toEqual([
      { type: "reaction.added", orgId: "acme", isRestricted: false, subjectId: "inv-1" },
      { type: "reaction.removed", orgId: "acme", isRestricted: false, subjectId: "inv-1", reason: "unreacted" },
      { type: "reaction.added", orgId: null, isRestricted: false, subjectId: "home" },
      { type: "reaction.added", orgId: "acme", isRestricted: true, subjectId: "inv-salaries" }
    ])
  })

  it("hears that a reaction is restricted where only moderators see who reacted", async () => {
    const t = setup({
      reactorVisibility: "hidden",
      subjects: { ...options.subjects, page: { reactorVisibility: "public" } }
    })
    await t.api.react({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.unreact({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.react({ subjectType: "page", subjectId: "home", emoji: "👍" }, t.as("bob"))
    expect(heardBy(t)).toEqual([
      { type: "reaction.added", orgId: "acme", isRestricted: true, subjectId: "inv-1" },
      { type: "reaction.removed", orgId: "acme", isRestricted: true, subjectId: "inv-1", reason: "unreacted" },
      { type: "reaction.added", orgId: null, isRestricted: false, subjectId: "home" }
    ])
  })

  it("hears that what goes with a record or a person is restricted", async () => {
    const t = setup()
    await t.api.react({ ...onInvoice, emoji: "👍" }, t.as("bob"))
    await t.api.react({ subjectType: "invoice", subjectId: "inv-2", emoji: "👍" }, t.as("cy"))
    t.heard.length = 0
    await t.api.removeSubject(onInvoice)
    await t.api.removeUser({ userId: "cy" })
    expect(heardBy(t)).toEqual([
      { type: "reaction.removed", orgId: "acme", isRestricted: true, subjectId: "inv-1", reason: "subjectRemoved" },
      { type: "reaction.removed", orgId: "acme", isRestricted: true, subjectId: "inv-2", reason: "userRemoved" }
    ])
  })

  it("has an example of each", () => {
    const without = Object.entries(setup().feature.events).filter(([, event]) => event.getOrgId && !event.example)
    expect(without).toEqual([])
  })
})
