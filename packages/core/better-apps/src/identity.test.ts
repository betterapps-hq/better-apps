import { describe, expect, it } from "vite-plus/test"
import { BetterAppsError, isInOwningOrg, isOrgAdmin, localIdentity, lookupProfiles } from "./index.js"

const request = new Request("https://app.test/")

describe("localIdentity", () => {
  it("acts as one local user, outside any organization", async () => {
    const identity = localIdentity()
    expect(await identity.getActor(request)).toEqual({ userId: "local", orgId: null, roles: [] })
    expect(await identity.getUsers?.(["local", "someone"])).toEqual([
      { id: "local", name: "Local user", email: undefined, image: undefined }
    ])
  })

  it("takes the user's id, name and roles", async () => {
    const identity = localIdentity({ id: "me", name: "Ada", email: "ada@example.com", roles: ["admin"] })
    expect(await identity.getActor(request)).toEqual({ userId: "me", orgId: null, roles: ["admin"] })
    expect(await identity.getActorsFor(["me", "other"], null)).toEqual([
      { userId: "me", orgId: null, roles: ["admin"] }
    ])
  })

  it("has no members in an organization", async () => {
    const identity = localIdentity()
    expect(await identity.getActorsFor(["local"], "acme")).toEqual([])
    expect(await identity.searchUsers?.("local", { orgId: "acme" })).toEqual([])
  })

  it("finds the user by name or email", async () => {
    const identity = localIdentity({ name: "Ada Lovelace", email: "ada@example.com" })
    expect(await identity.searchUsers?.("  LOVE ", { orgId: null })).toHaveLength(1)
    expect(await identity.searchUsers?.("example.com", { orgId: null })).toHaveLength(1)
    expect(await identity.searchUsers?.("grace", { orgId: null })).toEqual([])
  })
})

describe("rules about someone's organization", () => {
  it("count owners and admins as the people who manage it", () => {
    expect([["owner"], ["member", "admin"], ["member"], []].map((roles) => isOrgAdmin({ roles }))).toEqual([
      true,
      true,
      false,
      false
    ])
  })

  it("say whether someone is acting in the one that owns a record, which nobody has to for a record without one", () => {
    expect(isInOwningOrg({ orgId: "acme" }, "acme")).toBe(true)
    expect(isInOwningOrg({ orgId: "globex" }, "acme")).toBe(false)
    expect(isInOwningOrg({ orgId: null }, "acme")).toBe(false)
    expect(isInOwningOrg({ orgId: "acme" }, null)).toBe(true)
  })
})

describe("localIdentity's listMembers", () => {
  it("lists the user for a role they have, outside any organization", async () => {
    const identity = localIdentity({ id: "me", roles: ["admin"] })
    expect(await identity.listMembers?.({ orgId: null, role: "admin", limit: 10 })).toEqual({
      userIds: ["me"],
      hasMore: false
    })
    expect(await identity.listMembers?.({ orgId: null, role: "admin", limit: 0 })).toEqual({
      userIds: [],
      hasMore: true
    })
  })

  it.each([
    ["a role they don't have", { orgId: null, role: "board", limit: 10 }],
    ["an organization", { orgId: "acme", role: "admin", limit: 10 }]
  ])("lists nobody for %s", async (_, options) => {
    const identity = localIdentity({ roles: ["admin"] })
    expect(await identity.listMembers?.(options)).toEqual({ userIds: [], hasMore: false })
  })
})

describe("lookupProfiles", () => {
  it("answers names and pictures by id, and nothing else about a user", async () => {
    const identity = localIdentity({ id: "me", name: "Alex Kim", email: "alex@example.com", image: "/alex.png" })
    expect(await lookupProfiles(identity, ["me", "", "gone", "me"])).toEqual({
      me: { id: "me", name: "Alex Kim", image: "/alex.png" }
    })
    expect(await lookupProfiles({ ...identity, getUsers: undefined }, ["me"])).toEqual({})
  })

  it("looks up at most 90 users at once, and nobody without ids", async () => {
    const asked: number[] = []
    const identity = {
      ...localIdentity(),
      getUsers: async (ids: readonly string[]) => {
        asked.push(ids.length)
        return ids.map((id) => ({ id, name: id }))
      }
    }
    const ids = Array.from({ length: 200 }, (_, index) => `user-${index}`)
    expect(Object.keys(await lookupProfiles(identity, ids))).toEqual(ids)
    expect(await lookupProfiles(identity, [])).toEqual({})
    expect(asked).toEqual([90, 90, 20])
  })
})

describe("BetterAppsError", () => {
  it("uses the code as the message and keeps issue paths as plain keys", () => {
    const error = new BetterAppsError("INVALID_INPUT", undefined, {
      issues: [{ message: "Required" }, { message: "Too long", path: [{ key: "items" }, 2, Symbol.for("note")] }]
    })
    expect(error.message).toBe("INVALID_INPUT")
    expect(error.issues).toEqual([{ message: "Required" }, { message: "Too long", path: ["items", 2, "Symbol(note)"] }])
  })

  it("keeps the reason a feature gives an issue", () => {
    const error = new BetterAppsError("TAKEN", undefined, {
      issues: [{ message: "Someone has this room then.", path: ["hall"], reason: "taken" }]
    })
    expect(error.issues).toEqual([{ message: "Someone has this room then.", path: ["hall"], reason: "taken" }])
  })

  it("defaults to 400 for codes it doesn't know, even ones named like object members", () => {
    expect(new BetterAppsError("PAYMENT_REQUIRED").status).toBe(400)
    expect(new BetterAppsError("constructor").status).toBe(400)
    expect(new BetterAppsError("toString", undefined, { status: 402 }).status).toBe(402)
  })
})
