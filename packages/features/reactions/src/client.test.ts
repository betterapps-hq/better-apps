import type { BetterAppsEvent } from "better-apps"
import { BetterAppsClientError } from "better-apps/client"
import { describe, expect, it, vi } from "vite-plus/test"
import { browser } from "../test/browser"
import { createReactionsClient, reactionKey, subjectKey, type ClientReactionChange } from "./client"

const inv1 = { subjectType: "invoice", subjectId: "inv-1" } as const
const key1 = subjectKey("invoice", "inv-1")
/** Waits until a check passes, however slow the computer is, short of the test's own timeout. */
const until = (check: () => void) => vi.waitFor(check, { interval: 5, timeout: 20_000 })

describe("reactions client", () => {
  it("does not send a reaction when showing the optimistic change resets the viewer", async () => {
    const { reactions, requests } = browser()
    const stop = reactions.store.subscribe(() => {
      stop()
      reactions.reset()
    })
    await expect(reactions.react({ ...inv1, emoji: "👍" })).rejects.toMatchObject({ code: "ABORTED" })
    expect(requests).toEqual([])
  })

  it.each([401, 403, 503])("keeps previously loaded records only for temporary failures (%i)", async (status) => {
    const { client, api, as } = browser()
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const reactions = createReactionsClient({ ...client, $call: call })
    await reactions.load("invoice", ["inv-1"])
    const records = () => reactions.store.getSnapshot().subjects[key1]?.reactions
    expect(records()).toHaveLength(1)
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status })
    call.mockRejectedValueOnce(error)
    await expect(reactions.load("invoice", ["inv-1"])).rejects.toBe(error)
    expect(records()).toHaveLength(status === 503 ? 1 : 0)
  })

  it("clears reactor identities when the record is refused", async () => {
    const { client, api, as } = browser()
    const target = { ...inv1, emoji: "👍" }
    await api.react(target, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const reactions = createReactionsClient({ ...client, $call: call })
    await reactions.loadReactors(target)
    const key = reactionKey("invoice", "inv-1", target.emoji)
    expect(reactions.store.getSnapshot().reactors[key]?.userIds).toEqual(["ada"])
    const error = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockRejectedValueOnce(error)
    await expect(reactions.load("invoice", ["inv-1"])).rejects.toBe(error)
    expect(reactions.store.getSnapshot().reactors[key]?.userIds).toEqual([])
    expect(reactions.store.getSnapshot().users).toEqual({})
  })

  it.each(["reactors", "summaries"])(
    "clears private data and stops reactor list retries when %s return 401",
    async (source) => {
      const { client, api, as } = browser()
      const target = { ...inv1, emoji: "👍" }
      await api.react(target, as("ada"))
      const call = vi.fn<typeof client.$call>(client.$call)
      const reactions = createReactionsClient({ ...client, $call: call })
      await reactions.load("invoice", ["inv-1"])
      await reactions.loadReactors(target)
      await reactions.loadReactors({ ...inv1, emoji: "🎉" })
      expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toHaveLength(1)
      const error = new BetterAppsClientError("UNAUTHENTICATED", "", { status: 401 })
      call.mockRejectedValueOnce(error)
      await expect(
        source === "reactors" ? reactions.loadReactors(target) : reactions.load("invoice", ["inv-1"])
      ).rejects.toBe(error)
      const state = reactions.store.getSnapshot()
      expect(state.users).toEqual({})
      for (const emoji of ["👍", "🎉"]) {
        expect(state.reactors[reactionKey("invoice", "inv-1", emoji)]).toEqual({
          state: "error",
          error,
          userIds: [],
          cursor: null,
          stale: false
        })
      }
      expect(state.subjects[key1]).toEqual(
        source === "reactors" ? undefined : { state: "error", error, reactions: [], pending: [] }
      )
    }
  )

  it.each([1, 2])("rejects only callers that need page %i when it fails", async (failed) => {
    const { client } = browser()
    const error = new BetterAppsClientError("HTTP_ERROR", "", { status: 503 })
    let page = 0
    const reactions = createReactionsClient({
      ...client,
      async $call(...args) {
        if (args[1] === "listReactions" && ++page === failed) {
          throw error
        }
        return client.$call(...args)
      }
    })
    const ids = Array.from({ length: 50 }, (_, i) => `inv-${i + 1}`)
    const first = reactions.load("invoice", ids)
    const last = reactions.load("invoice", ["inv-51"])
    const both = reactions.load("invoice", ["inv-1", "inv-51"])
    const [ok, unavailable] = failed === 1 ? [last, first] : [first, last]
    await Promise.all([
      expect(ok).resolves.toBeUndefined(),
      expect(unavailable).rejects.toBe(error),
      expect(both).rejects.toBe(error)
    ])
  })

  it("keeps successful pages of a split request when another page is forbidden", async () => {
    const { client, api, as } = browser()
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    const call = vi.fn<typeof client.$call>(client.$call)
    const reactions = createReactionsClient({ ...client, $call: call })
    await reactions.load("invoice", ["inv-1"])
    const denied = new BetterAppsClientError("FORBIDDEN", "", { status: 403 })
    call.mockImplementationOnce(client.$call).mockRejectedValueOnce(denied)
    await expect(reactions.load("invoice", ["inv-1", ...Array.from({ length: 50 }, (_, i) => String(i))])).rejects.toBe(
      denied
    )
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toHaveLength(1)
  })

  it("loads records asked for in the same tick in one call", async () => {
    const { api, as, reactions, requests } = browser()
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    const loading = Promise.all([
      reactions.load("invoice", ["inv-1"]),
      reactions.load("invoice", ["inv-2", "inv-1"]),
      reactions.load("invoice", [])
    ])
    expect(reactions.store.getSnapshot().subjects[key1]?.state).toBe("loading")
    await loading
    // The first load of a subject type also learns its settings.
    expect(requests.sort()).toEqual(["getSettings", "listReactions"])
    expect(reactions.store.getSnapshot().subjects[key1]).toEqual({
      reactions: [{ emoji: "👍", count: 1, reacted: false }],
      state: "ready",
      error: null,
      pending: []
    })
    expect(reactions.store.getSnapshot().subjects[subjectKey("invoice", "inv-2")]?.reactions).toEqual([])
  })

  it("splits loads over 50 records into calls", async () => {
    const { reactions, requests } = browser()
    await reactions.load(
      "invoice",
      Array.from({ length: 60 }, (_, index) => `inv-${index}`)
    )
    expect(requests.filter((name) => name === "listReactions")).toHaveLength(2)
  })

  it("marks a failed load", async () => {
    const { reactions } = browser("bob")
    await expect(reactions.load("ticket" as "invoice", ["t-1"])).rejects.toMatchObject({ code: "INVALID_INPUT" })
    expect(reactions.store.getSnapshot().subjects[subjectKey("ticket", "t-1")]?.state).toBe("error")
  })

  it("toggles a reaction at once, and confirms it", async () => {
    const { api, reactions } = browser()
    await reactions.load("invoice", ["inv-1"])
    const adding = reactions.toggle({ ...inv1, emoji: "👍" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    expect(reactions.store.getSnapshot().subjects[key1]?.pending).toEqual(["👍"])
    await expect(adding).resolves.toMatchObject({ added: true })
    expect(reactions.store.getSnapshot().subjects[key1]?.pending).toEqual([])
    await reactions.toggle({ ...inv1, emoji: "👍" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([])
    expect((await api.listReactions({ subjectType: "invoice", subjectIds: ["inv-1"] })).reactions).toEqual({
      "inv-1": []
    })
  })

  it("ends where the last of several quick toggles left it", async () => {
    const { api, reactions } = browser()
    await reactions.load("invoice", ["inv-1"])
    const target = { ...inv1, emoji: "👍" }
    await Promise.all([reactions.toggle(target), reactions.toggle(target), reactions.toggle(target)])
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    expect((await api.listReactions({ subjectType: "invoice", subjectIds: ["inv-1"] })).reactions).toEqual({
      "inv-1": [{ emoji: "👍", count: 1, reacted: false }]
    })
  })

  it("swaps the viewer's reaction when each person has one", async () => {
    const { api, reactions } = browser("bob", { maxPerUser: 1 })
    await reactions.load("invoice", ["inv-1"])
    await reactions.loadReactors({ ...inv1, emoji: "👍" })
    await Promise.all([reactions.toggle({ ...inv1, emoji: "👍" }), reactions.toggle({ ...inv1, emoji: "🎉" })])
    const state = reactions.store.getSnapshot()
    expect(state.subjects[key1]?.reactions).toEqual([{ emoji: "🎉", count: 1, reacted: true }])
    expect(state.reactors[reactionKey("invoice", "inv-1", "👍")]?.userIds ?? []).toEqual([])
    expect(state.subjects[key1]?.pending).toEqual([])
    expect((await api.listReactions({ subjectType: "invoice", subjectIds: ["inv-1"] })).reactions).toEqual({
      "inv-1": [{ emoji: "🎉", count: 1, reacted: false }]
    })
  })

  it("clears the viewer's other reaction when another tab already swapped it, and each person has one", async () => {
    const { api, as, reactions } = browser("bob", { maxPerUser: 1 })
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    await reactions.load("invoice", ["inv-1"])
    // The load also asks for the settings, which say each person has one.
    await until(() => expect(reactions.store.getSnapshot().settings[key1]).toMatchObject({ maxPerUser: 1 }))
    // Another tab swaps it, and this one, still showing 👍, picks 🎉 too.
    await api.react({ ...inv1, emoji: "🎉" }, as("bob"))
    await reactions.react({ ...inv1, emoji: "🎉" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "🎉", count: 1, reacted: true }])
  })

  it("rolls back a refused reaction", async () => {
    const { reactions } = browser()
    const locked = { subjectType: "invoice", subjectId: "inv-locked" } as const
    await reactions.load("invoice", ["inv-locked"])
    await expect(reactions.react({ ...locked, emoji: "👍" })).rejects.toMatchObject({ code: "FORBIDDEN" })
    expect(reactions.store.getSnapshot().subjects[subjectKey("invoice", "inv-locked")]).toMatchObject({
      reactions: [],
      pending: []
    })
  })

  it("counts a reaction the server already had, such as from another tab, once", async () => {
    const { api, as, reactions, requests } = browser()
    await reactions.load("invoice", ["inv-1"])
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    await expect(reactions.react({ ...inv1, emoji: "👍" })).resolves.toMatchObject({ added: false })
    expect(requests.filter((name) => name !== "getSettings")).toEqual(["listReactions", "react"])
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
  })

  it("counts a swap once when its live events arrive before the answer", async () => {
    const { reactions } = browser("bob", { maxPerUser: 1 })
    await reactions.load("invoice", ["inv-1"])
    await reactions.react({ ...inv1, emoji: "👍" })
    const swapping = reactions.react({ ...inv1, emoji: "🎉" })
    // The events reach the browser over a live connection, which can beat the HTTP answer.
    const mine = { ...inv1, userId: "bob", mine: true } as const
    reactions.applyEvent({ ...mine, id: "e1", type: "reaction.removed", emoji: "👍" })
    reactions.applyEvent({ ...mine, id: "e2", type: "reaction.added", emoji: "🎉" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "🎉", count: 1, reacted: true }])
    await swapping
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "🎉", count: 1, reacted: true }])
  })

  it("keeps a write going through a reload, and rolls back only that write when refused", async () => {
    const { hold, reactions } = browser()
    const locked = { subjectType: "invoice", subjectId: "inv-locked" } as const
    const key = subjectKey("invoice", "inv-locked")
    await reactions.load("invoice", ["inv-locked"])
    const release = hold("react")
    const refused = reactions.react({ ...locked, emoji: "👍" })
    refused.catch(() => undefined)
    await reactions.load("invoice", ["inv-locked"])
    release()
    expect(reactions.store.getSnapshot().subjects[key]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    await expect(refused).rejects.toMatchObject({ code: "FORBIDDEN" })
    expect(reactions.store.getSnapshot().subjects[key]?.reactions).toEqual([])
  })

  it("lets moderators remove someone's reaction, and loads the record again", async () => {
    const { api, as, reactions, requests } = browser("ada", {
      subjects: { invoice: { canModerate: ({ actor }) => actor.roles.includes("admin") }, page: {} }
    })
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    await reactions.load("invoice", ["inv-1"])
    await reactions.loadReactors({ ...inv1, emoji: "👍" })
    await expect(reactions.removeReactions({ ...inv1, emoji: "👍", userId: "bob" })).resolves.toEqual({ removed: 1 })
    expect(requests.slice(-2)).toEqual(["removeReaction", "listReactions"])
    const state = reactions.store.getSnapshot()
    expect(state.subjects[key1]?.reactions).toEqual([])
    expect(state.reactors[reactionKey("invoice", "inv-1", "👍")]?.stale).toBe(true)
  })

  it("asks for just the reactions to remove, and counts one that's gone already as none", async () => {
    const { api, as, reactions, requests } = browser("ada", {
      subjects: { invoice: { canModerate: ({ actor }) => actor.roles.includes("admin") }, page: {} }
    })
    for (const userId of ["bob", "cy"] as const) {
      await api.react({ ...inv1, emoji: "👍" }, as(userId))
      await api.react({ ...inv1, emoji: "🎉" }, as(userId))
    }
    const removing = async (filter: { emoji?: string; userId?: string }) => {
      const before = requests.length
      const { removed } = await reactions.removeReactions({ ...inv1, ...filter })
      return { removed, call: requests[before] }
    }
    expect(await removing({ emoji: "👍", userId: "bob" })).toEqual({ removed: 1, call: "removeReaction" })
    expect(await removing({ emoji: "👍", userId: "bob" })).toEqual({ removed: 0, call: "removeReaction" })
    expect(await removing({ emoji: "👍" })).toEqual({ removed: 1, call: "removeEmojiReactions" })
    expect(await removing({ userId: "bob" })).toEqual({ removed: 1, call: "removeUserReactions" })
    expect(await removing({})).toEqual({ removed: 1, call: "removeReactions" })
    // Every filter says so when the record is one the moderator can't see.
    const hidden = { subjectType: "invoice", subjectId: "inv-globex" } as const
    for (const filter of [{ emoji: "👍", userId: "gus" }, { emoji: "👍" }, { userId: "gus" }, {}]) {
      await expect(reactions.removeReactions({ ...hidden, ...filter })).rejects.toMatchObject({ code: "NOT_FOUND" })
    }
    const other = browser("bob", { subjects: { invoice: {}, page: {} } })
    await expect(other.reactions.removeReactions({ ...inv1, emoji: "👍", userId: "cy" })).rejects.toMatchObject({
      code: "FORBIDDEN"
    })
  })

  it("splits records whose ids would make a long address", async () => {
    const { addresses, reactions } = browser("bob")
    const ids = Array.from({ length: 40 }, (_, index) => `${"é".repeat(60)}${index}`)
    await reactions.load("page", ids)
    const loads = addresses.filter((address) => address.startsWith("GET /api/apps/reactions?"))
    expect(loads.length).toBeGreaterThan(1)
    expect(Math.max(...loads.map((address) => address.length))).toBeLessThan(8000)
    expect(Object.values(reactions.store.getSnapshot().subjects)).toHaveLength(40)
  })

  it("stops removing reactions at a reset, without loading anything as the next person", async () => {
    const { answered, api, as, holdAnswer, reactions, requests } = browser("ada", {
      subjects: { invoice: { canModerate: ({ actor }) => actor.roles.includes("admin") }, page: {} }
    })
    await api.react({ ...inv1, emoji: "👍" }, as("bob"))
    await reactions.load("invoice", ["inv-1"])
    const release = holdAnswer("removeReactions")
    const removing = reactions.removeReactions(inv1)
    await until(() => expect(answered).toContain("removeReactions"))
    reactions.reset()
    const calls = requests.length
    release()
    await expect(removing).rejects.toMatchObject({ code: "ABORTED" })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(requests).toHaveLength(calls)
    expect(reactions.store.getSnapshot().subjects).toEqual({})
  })

  it("shows a swap at once when each person has one, and stores one spelling of each emoji", async () => {
    const { hold, reactions } = browser("bob", { maxPerUser: 1 })
    await reactions.load("invoice", ["inv-1"])
    await reactions.loadSettings(inv1)
    await reactions.react({ ...inv1, emoji: "❤" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "❤️", count: 1, reacted: true }])
    const release = hold("react")
    const swapping = reactions.toggle({ ...inv1, emoji: "👍" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    release()
    await swapping
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    expect(reactions.store.getSnapshot().settings[key1]).toMatchObject({ maxPerUser: 1, emojis: null })
  })

  it("keeps a load's answer that's older than the viewer's changes made meanwhile, making them again on top", async () => {
    const { answered, holdAnswer, reactions, requests } = browser()
    await reactions.load("invoice", ["inv-1"])
    const release = holdAnswer("listReactions")
    const loading = reactions.load("invoice", ["inv-1"])
    // The load reaches the server before the changes, and its answer arrives after.
    await until(() => expect(answered.filter((name) => name === "listReactions")).toHaveLength(2))
    await reactions.react({ ...inv1, emoji: "👍" })
    await reactions.react({ ...inv1, emoji: "🎉" })
    const loads = requests.filter((name) => name === "listReactions").length
    release()
    await loading
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([
      { emoji: "👍", count: 1, reacted: true },
      { emoji: "🎉", count: 1, reacted: true }
    ])
    // The viewer's own changes don't make it load again.
    expect(requests.filter((name) => name === "listReactions")).toHaveLength(loads)
  })

  it("loads again rather than keep a load's answer that someone else's change came during", async () => {
    const { api, as, events, hold, identity, reactions, requests } = browser()
    const target = { ...inv1, emoji: "👍" }
    await reactions.load("invoice", ["inv-1"])
    // The load goes out first, but the server reads after both reactions, so its answer is newer than Ada's event.
    const release = hold("listReactions")
    const loading = reactions.load("invoice", ["inv-1"])
    await until(() => expect(requests.filter((name) => name === "listReactions")).toHaveLength(2))
    await api.react(target, as("ada"))
    await api.react(target, as("cy"))
    const event = await api.toClientEvent({
      event: events("reaction.added").at(-2) as BetterAppsEvent,
      viewer: identity.actor("bob")
    })
    if (!event) {
      throw new Error("No event was shown.")
    }
    reactions.applyEvent(event)
    release()
    await loading
    await until(() =>
      expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([
        { emoji: "👍", count: 2, reacted: false }
      ])
    )
  })

  it("keeps a toggle made before a record's first load answered", async () => {
    const { answered, holdAnswer, reactions } = browser()
    const release = holdAnswer("listReactions")
    const loading = reactions.load("invoice", ["inv-1"])
    await until(() => expect(answered).toContain("listReactions"))
    await reactions.react({ ...inv1, emoji: "👍" })
    release()
    await loading
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: true }])
  })

  it("loads a record again when many of its reactions changed at once", async () => {
    const { api, as, reactions, requests } = browser()
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    await reactions.load("invoice", ["inv-1"])
    await reactions.loadReactors({ ...inv1, emoji: "👍" })
    await api.removeReactions(inv1)
    const loads = requests.filter((name) => name === "listReactions").length
    reactions.applyEvent({ id: "cleared", type: "subject.changed", ...inv1 })
    expect(reactions.store.getSnapshot().reactors[reactionKey("invoice", "inv-1", "👍")]?.stale).toBe(true)
    await reactions.load("invoice", ["inv-1"])
    expect(requests.filter((name) => name === "listReactions").length).toBeGreaterThan(loads)
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([])
    reactions.applyEvent({ id: "elsewhere", type: "subject.changed", subjectType: "invoice", subjectId: "inv-2" })
    expect(reactions.store.getSnapshot().subjects[subjectKey("invoice", "inv-2")]).toBeUndefined()
  })

  it("shows a new chip where the record's list puts it, and keys reactors by one spelling", async () => {
    const { api, as, reactions } = browser("bob", { emojis: ["🎉", "❤️", "👍"] })
    await api.react({ ...inv1, emoji: "❤" }, as("ada"))
    await reactions.load("invoice", ["inv-1"])
    await reactions.loadSettings(inv1)
    await reactions.react({ ...inv1, emoji: "👍" })
    await reactions.react({ ...inv1, emoji: "🎉" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions.map((reaction) => reaction.emoji)).toEqual([
      "🎉",
      "❤️",
      "👍"
    ])
    await reactions.loadReactors({ ...inv1, emoji: "❤" })
    expect(reactions.store.getSnapshot().reactors[reactionKey("invoice", "inv-1", "❤️")]?.userIds).toEqual(["ada"])
  })

  it("loads a record again when someone else's events arrive out of order", async () => {
    const { api, as, events, identity, reactions, requests } = browser()
    const target = { ...inv1, emoji: "👍" }
    await reactions.load("invoice", ["inv-1"])
    await api.react(target, as("ada"))
    await api.unreact(target, as("ada"))
    const shown = async (type: "reaction.added" | "reaction.removed") => {
      const event = await api.toClientEvent({
        event: events(type).at(-1) as BetterAppsEvent,
        viewer: identity.actor("bob")
      })
      if (!event) {
        throw new Error("No event was shown.")
      }
      return event
    }
    const added = await shown("reaction.added")
    const removed = await shown("reaction.removed")
    const loads = requests.filter((name) => name === "listReactions").length
    // The removal arrives before the add it undoes.
    reactions.applyEvent(removed)
    reactions.applyEvent(added)
    await until(() => expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([]))
    expect(requests.filter((name) => name === "listReactions").length).toBeGreaterThan(loads)
  })

  it("loads again rather than make someone else's count and the viewer's own change to one emoji again", async () => {
    const { api, as, events, hold, identity, reactions, requests } = browser()
    const target = { ...inv1, emoji: "👍" }
    await reactions.load("invoice", ["inv-1"])
    // The load goes out first, but the server reads after both changes, so its answer already has them.
    const release = hold("listReactions")
    const loading = reactions.load("invoice", ["inv-1"])
    await until(() => expect(requests.filter((name) => name === "listReactions")).toHaveLength(2))
    await api.react(target, as("ada"))
    const event = await api.toClientEvent({
      event: events("reaction.added").at(-1) as BetterAppsEvent,
      viewer: identity.actor("bob")
    })
    if (!event) {
      throw new Error("No event was shown.")
    }
    reactions.applyEvent(event)
    await reactions.react(target)
    release()
    await loading
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 2, reacted: true }])
  })

  it("loads a record again when a late event for the viewer's own reaction disagrees", async () => {
    const { api, events, identity, reactions, requests } = browser()
    const target = { ...inv1, emoji: "👍" }
    await reactions.load("invoice", ["inv-1"])
    await reactions.react(target)
    await reactions.unreact(target)
    // The event for the reaction since taken back arrives last.
    const event = await api.toClientEvent({
      event: events("reaction.added").at(-1) as BetterAppsEvent,
      viewer: identity.actor("bob")
    })
    if (!event) {
      throw new Error("No event was shown.")
    }
    const loads = requests.filter((name) => name === "listReactions").length
    reactions.applyEvent(event)
    await until(() => expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([]))
    // Long enough for another load to go out, if it wrongly asked for one.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(requests.filter((name) => name === "listReactions")).toHaveLength(loads + 1)
  })

  it("loads who reacted page by page", async () => {
    const { api, as, reactions } = browser("cy", {}, { reactorsPerPage: 1 })
    const target = { ...inv1, emoji: "👍" }
    await api.react(target, as("ada"))
    await api.react(target, as("bob"))
    const key = reactionKey("invoice", "inv-1", "👍")
    await reactions.loadReactors(target)
    expect(reactions.store.getSnapshot().reactors[key]).toMatchObject({ userIds: ["ada"], state: "ready" })
    expect(reactions.store.getSnapshot().reactors[key]?.cursor).not.toBeNull()
    await reactions.loadMoreReactors(target)
    expect(reactions.store.getSnapshot().reactors[key]?.userIds).toEqual(["ada", "bob"])
    expect(reactions.store.getSnapshot().users.bob?.name).toBe("Bob Babbage")
  })

  it("marks a record's lists of who reacted stale after any change to its reactions, so they load fresh", async () => {
    const { api, as, events, identity, reactions } = browser("bob", { maxPerUser: 1 })
    const target = { ...inv1, emoji: "👍" }
    await api.react(target, as("ada"))
    await reactions.load("invoice", ["inv-1"])
    const thumbs = reactionKey("invoice", "inv-1", "👍")
    const party = reactionKey("invoice", "inv-1", "🎉")
    const lists = () => reactions.store.getSnapshot().reactors
    const loadBoth = async () => {
      await reactions.loadReactors(target)
      await reactions.loadReactors({ ...inv1, emoji: "🎉" })
    }
    // The viewer's own write marks every list on the record stale, including other emoji's, and they keep showing.
    await loadBoth()
    await reactions.react(target)
    expect([lists()[thumbs]?.stale, lists()[party]?.stale]).toEqual([true, true])
    expect(lists()[thumbs]?.userIds).toEqual(["ada"])
    await loadBoth()
    expect(lists()[thumbs]?.userIds).toEqual(["ada", "bob"])
    // A swap made in another tab shows once the lists load again.
    await api.react({ ...inv1, emoji: "🎉" }, as("bob"))
    await reactions.react({ ...inv1, emoji: "🎉" })
    await loadBoth()
    expect([lists()[thumbs]?.userIds, lists()[party]?.userIds]).toEqual([["ada"], ["bob"]])
    // So does a live event, even a late one for a reaction since taken back.
    await api.react(target, as("cy"))
    const event = await api.toClientEvent({
      event: events("reaction.added").at(-1) as BetterAppsEvent,
      viewer: identity.actor("bob")
    })
    if (!event) {
      throw new Error("No event was shown.")
    }
    await api.unreact(target, as("cy"))
    reactions.applyEvent(event)
    expect(lists()[thumbs]?.stale).toBe(true)
    await loadBoth()
    expect(lists()[thumbs]?.userIds).toEqual(["ada"])
    // Records that didn't change keep theirs.
    await reactions.loadReactors({ subjectType: "invoice", subjectId: "inv-2", emoji: "👍" })
    reactions.applyEvent({ id: "elsewhere", type: "subject.changed", ...inv1 })
    expect(lists()[reactionKey("invoice", "inv-2", "👍")]?.stale).toBe(false)
  })

  it("keeps a list stale, without adding a page that was on its way during a change", async () => {
    const { answered, api, as, events, holdAnswer, identity, reactions, requests } = browser(
      "cy",
      {},
      { reactorsPerPage: 1 }
    )
    const target = { ...inv1, emoji: "👍" }
    for (const [index, userId] of (["ada", "bob", "cy"] as const).entries()) {
      await api.react(target, { ...as(userId), createdAt: new Date(2026, 0, 1, 0, index) })
    }
    const key = reactionKey("invoice", "inv-1", "👍")
    await reactions.loadReactors(target)
    // The next page is read before Bob takes his reaction back, and arrives after.
    const release = holdAnswer("listReactors")
    const more = reactions.loadMoreReactors(target)
    await until(() => expect(answered.filter((name) => name === "listReactors")).toHaveLength(2))
    await api.unreact(target, as("bob"))
    const event = await api.toClientEvent({
      event: events("reaction.removed").at(-1) as BetterAppsEvent,
      viewer: identity.actor("cy")
    })
    if (!event) {
      throw new Error("No event was shown.")
    }
    reactions.applyEvent(event)
    release()
    await more
    expect(reactions.store.getSnapshot().reactors[key]).toMatchObject({ userIds: ["ada"], stale: true })
    // Loading again starts from the first page.
    await reactions.loadReactors(target)
    await reactions.loadMoreReactors(target)
    expect(reactions.store.getSnapshot().reactors[key]?.userIds).toEqual(["ada", "cy"])
    expect(requests.filter((name) => name === "listReactors")).toHaveLength(4)
  })

  it("marks reactors that failed to load", async () => {
    const { reactions } = browser("gus")
    const target = { ...inv1, emoji: "👍" }
    await expect(reactions.loadReactors(target)).rejects.toMatchObject({ code: "NOT_FOUND" })
    expect(reactions.store.getSnapshot().reactors[reactionKey("invoice", "inv-1", "👍")]?.state).toBe("error")
  })

  it("applies live events once, and loads a record again after someone else's change", async () => {
    const { api, as, events, identity, reactions, requests } = browser()
    await reactions.load("invoice", ["inv-1"])
    await api.react({ ...inv1, emoji: "👍" }, as("ada"))
    const event = (await api.toClientEvent({
      event: events("reaction.added")[0] as BetterAppsEvent,
      viewer: identity.actor("bob")
    })) as ClientReactionChange | null
    if (!event) {
      throw new Error("No event was shown.")
    }
    const before = requests.length
    reactions.applyEvent(event)
    reactions.applyEvent(event)
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: false }])
    // The event's count matches what the store now shows, so the record needs no load.
    expect(requests).toHaveLength(before)
    // The same change reported twice, such as by two removals that raced, counts once the record loads again.
    reactions.applyEvent({ ...event, id: "again" })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 2, reacted: false }])
    await reactions.load("invoice", ["inv-1"])
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: false }])

    // The viewer's own changes are set, not counted, and need no load.
    await reactions.react({ ...inv1, emoji: "👍" })
    const loads = requests.filter((name) => name === "listReactions").length
    reactions.applyEvent({ ...event, id: "mine", userId: "bob", mine: true })
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 2, reacted: true }])
    expect(requests.filter((name) => name === "listReactions")).toHaveLength(loads)
    reactions.applyEvent({ ...event, id: "elsewhere", subjectId: "inv-2" })
    expect(reactions.store.getSnapshot().subjects[subjectKey("invoice", "inv-2")]).toBeUndefined()
  })

  it("dehydrates loaded records for a server render, and hydrates them", async () => {
    const server = browser()
    await server.api.react({ ...inv1, emoji: "👍" }, server.as("ada"))
    await server.reactions.load("invoice", ["inv-1"])
    await server.reactions.loadReactors({ ...inv1, emoji: "👍" })
    server.reactions.load("invoice", ["inv-2"]).catch(() => undefined)
    const snapshot = server.reactions.dehydrate()
    expect(Object.keys(snapshot.subjects)).toEqual([key1])
    const { reactions } = browser()
    reactions.hydrate(snapshot)
    expect(reactions.store.getSnapshot().subjects[key1]?.reactions).toEqual([{ emoji: "👍", count: 1, reacted: false }])
    expect(reactions.store.getSnapshot().users.ada?.name).toBe("Ada Lovelace")
  })

  it("empties on reset, and drops answers meant for the previous person", async () => {
    const { reactions } = browser()
    const resets: number[] = []
    const stop = reactions.onReset(() => resets.push(1))
    await reactions.load("invoice", ["inv-1"])
    const writing = reactions.react({ ...inv1, emoji: "👍" })
    reactions.reset()
    await expect(writing).rejects.toMatchObject({ code: "ABORTED" })
    expect(reactions.store.getSnapshot()).toEqual({ subjects: {}, reactors: {}, users: {}, settings: {} })
    stop()
    reactions.reset()
    expect(resets).toEqual([1])
  })

  it("never sends a load asked for just before a reset", async () => {
    const { reactions, requests } = browser()
    const loading = reactions.load("invoice", ["inv-1"])
    reactions.reset()
    await expect(loading).rejects.toMatchObject({ code: "ABORTED" })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(requests).not.toContain("listReactions")
    expect(reactions.store.getSnapshot().subjects).toEqual({})
  })
})
