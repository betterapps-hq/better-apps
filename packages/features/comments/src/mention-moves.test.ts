import { mentionModel, mentions, mentionToken, type Mention } from "@better-apps/mentions"
import { createTestApp } from "@better-apps/testing"
import type { EventHandler } from "better-apps"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { commentMentions, comments } from "./index.js"

const onPlan = { subjectType: "document", subjectId: "plan" } as const

/**
 * An app with comments and mentions on one document, which its organization can see. `failNext` makes mentions fail on
 * the next event of a type, so it only handles that event once it's retried, after whatever happens meanwhile.
 */
function setup() {
  const documents = new Map<string, string | null>([["plan", "acme"]])
  const failing = new Set<string>()
  const failOnce =
    (handle: EventHandler): EventHandler =>
    (event, context) => {
      if (failing.delete(event.type)) {
        throw new Error(`The first delivery of ${event.type} fails.`)
      }
      return handle(event, context)
    }
  const mentioned = mentions({ sources: [commentMentions] })
  const handlers = Object.entries(mentioned.on.comments ?? {}).map(
    ([type, handle]) => [type, failOnce(handle)] as const
  )
  const { app, identity } = createTestApp({
    subjects: {
      document: {
        getOrgId: ({ subjectId }) => documents.get(subjectId) ?? null,
        canView: ({ actor, subjectId }) => actor.orgId === documents.get(subjectId)
      }
    },
    features: [
      comments({ subjects: { document: { canComment: () => true } } }),
      { ...mentioned, on: { comments: Object.fromEntries(handlers) } }
    ],
    users: [
      { id: "ada", name: "Ada Lovelace", orgId: "acme" },
      { id: "bob", name: "Bob Babbage", orgId: "acme" }
    ],
    onError: () => undefined
  })
  const bobIn = (orgId: string | null) => ({ actor: { ...identity.actor("bob"), orgId } })
  return {
    api: app.api.comments,
    bobIn,
    failNext: (type: "comment.mentioned" | "thread.moved") => void failing.add(type),
    mentionBob: () =>
      app.api.comments.createThread(
        { ...onPlan, comment: { body: `Hi ${mentionToken("bob")}` } },
        {
          actor: identity.actor("ada")
        }
      ),
    /** Moves the document, then its comments, as an app does. */
    move: async (toOrgId: string | null) => {
      documents.set("plan", toOrgId)
      await app.api.comments.moveSubject({ ...onPlan, toOrgId })
    },
    /** Delivers what failed earlier, once it's due again. */
    retry: async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(Date.now() + 60_000)
      return app.deliverEvents()
    },
    mentionsIn: async (orgId: string | null) =>
      (await app.api.mentions.listMentions(undefined, bobIn(orgId))).mentions.map((mention) => mention.subjectId),
    storedOrgs: async () => (await app.db.findMany<Mention>({ model: mentionModel })).map((mention) => mention.orgId)
  }
}

describe("commentMentions, when a thread moves to another organization", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("lists the mention in the organization the thread is in now", async () => {
    const { api, bobIn, mentionBob, mentionsIn, move } = setup()
    const { thread, comment } = await mentionBob()
    expect(await mentionsIn("acme")).toEqual([comment.id])
    await move("globex")
    expect((await api.getThread({ threadId: thread.id }, bobIn("globex"))).thread.id).toBe(thread.id)
    expect(await mentionsIn("globex")).toEqual([comment.id])
    expect(await mentionsIn("acme")).toEqual([])
  })

  it("follows a move to no organization and back", async () => {
    const { mentionBob, mentionsIn, move, storedOrgs } = setup()
    const { comment } = await mentionBob()
    await move(null)
    expect(await storedOrgs()).toEqual([""])
    await move("acme")
    expect(await mentionsIn("acme")).toEqual([comment.id])
  })

  it("keeps the latest move when an earlier one is retried after it", async () => {
    const { failNext, mentionBob, mentionsIn, move, retry } = setup()
    const { comment } = await mentionBob()
    failNext("thread.moved")
    await move("globex")
    await move("initech")
    expect(await mentionsIn("initech")).toEqual([comment.id])
    expect(await retry()).toEqual({ delivered: 1, failed: 0 })
    expect(await mentionsIn("initech")).toEqual([comment.id])
    expect(await mentionsIn("globex")).toEqual([])
  })

  it("adds a mention whose event is retried after the move to the new organization", async () => {
    const { failNext, mentionBob, mentionsIn, move, retry } = setup()
    failNext("comment.mentioned")
    const { comment } = await mentionBob()
    await move("globex")
    expect(await mentionsIn("globex")).toEqual([])
    expect(await retry()).toEqual({ delivered: 1, failed: 0 })
    expect(await mentionsIn("globex")).toEqual([comment.id])
  })
})
