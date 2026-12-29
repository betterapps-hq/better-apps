import { commentSubjectTypes, comments } from "@better-apps/comments"
import { reactions } from "@better-apps/reactions"
import { defineFeature, type BetterAppsApi, type OrgEvent } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { add, minutes, receiver, setup, stopTheClock, travel, type TestApp } from "../test/app.js"

stopTheClock()

const other = "https://hooks.example.com/other"
const typesTo = ({ receivers }: Pick<TestApp, "receivers">, url: string) =>
  receivers.to(url).map(({ event }) => event.type)

describe("an event that nobody chose", () => {
  it("isn't saved, and takes one small query", async () => {
    const queries: string[] = []
    const t = setup(
      {},
      { onQuery: (method, [query]) => void queries.push(`${method} ${(query as { model?: string }).model ?? ""}`) }
    )
    await t.pay()
    expect(queries).toEqual(["findMany webhookDestination"])
    await add(t, { events: ["invoice.sent"] })
    await add(t, { userId: "gus" })
    queries.length = 0
    await t.pay()
    expect(queries).toEqual(["findMany webhookDestination"])
    expect(await t.eventRows()).toEqual([])
    expect(await t.db.count({ model: "betterAppsEvent" })).toBe(0)
  })
})

describe("who gets an event", () => {
  it("is whoever chose it, or all of them, in the organization it's about", async () => {
    const t = setup()
    await add(t, { url: "https://a.example.com/", events: ["invoice.paid"] })
    await add(t, { url: "https://b.example.com/", events: ["*"] })
    await add(t, { url: "https://c.example.com/", events: ["invoice.sent"] })
    await add(t, { url: "https://d.example.com/", userId: "gus" })
    await add(t, { url: "https://e.example.com/", userId: "sol" })
    await t.api.create({ url: "https://f.example.com/", events: ["*"], allOrgs: true })
    const receivedBy = async (orgId: string | null) => {
      t.receivers.requests.length = 0
      await t.pay({ orgId })
      return t.receivers.requests.map(({ url }) => new URL(url).hostname[0]).sort()
    }
    expect(await receivedBy("acme")).toEqual(["a", "b", "f"])
    expect(await receivedBy("globex")).toEqual(["d", "f"])
    expect(await receivedBy("initech")).toEqual(["f"])
    expect(await receivedBy(null)).toEqual(["e", "f"])
    // Each event is saved once, whoever gets it.
    expect(await t.eventRows()).toHaveLength(4)
    expect(await t.deliveryRows()).toHaveLength(8)
  })

  it("is nobody when only some people may see it, and nobody hears of silent changes", async () => {
    const t = setup()
    await add(t)
    await t.pay({ isPrivate: true })
    await t.app.emit(
      "invoice.paid",
      { invoice: { id: "1", orgId: "acme", paidAt: new Date() } },
      { silent: true, waitUntil: t.waitUntil }
    )
    await t.app.emit("report.made", { rows: 1 }, { waitUntil: t.waitUntil })
    await t.settle()
    await t.run()
    expect(t.receivers.requests).toEqual([])
    expect(await t.eventRows()).toEqual([])
  })

  it("is nobody for a silent change that another feature does want", async () => {
    const heard: string[] = []
    const audit = defineFeature({
      id: "audit",
      onAny: {
        wants: async (events) => events.map(() => true),
        handle: async ({ type, silent }) => void heard.push(`${type} ${silent}`)
      }
    })
    const t = setup({}, { features: [audit] })
    await add(t)
    const invoice = { id: "1", orgId: "acme", paidAt: new Date() }
    await t.app.emit("invoice.paid", { invoice }, { silent: true, waitUntil: t.waitUntil })
    await t.settle()
    await t.run()
    expect(heard).toEqual(["invoice.paid true"])
    expect(t.receivers.requests).toEqual([])
  })

  it("keeps what's in a thread for staff inside, with its comments and their reactions", async () => {
    const threads = comments({
      subjects: {
        invoice: { canComment: () => true, visibility: { staff: ({ actor }) => actor.roles.includes("owner") } }
      }
    })
    const emojis = reactions({ subjects: { invoice: {}, [commentSubjectTypes.comment]: {} }, emojis: ["👍"] })
    const t = setup(
      {},
      {
        subjects: { invoice: { getOrgId: () => "acme", canView: ({ actor }) => actor?.orgId === "acme" } },
        features: [threads, emojis]
      }
    )
    await add(t)
    const { comments: commentsApi, reactions: reactionsApi } = t.app.api as unknown as BetterAppsApi<
      readonly [typeof threads, typeof emojis]
    >
    const alex = { ...t.as("alex"), waitUntil: t.waitUntil }
    const write = async (visibility: "default" | "staff") => {
      const { comment } = await commentsApi.createThread(
        { subjectType: "invoice", subjectId: "invoice_1", visibility, comment: { body: `For ${visibility}` } },
        alex
      )
      await reactionsApi.react({ subjectType: commentSubjectTypes.comment, subjectId: comment.id, emoji: "👍" }, alex)
      await t.settle()
    }
    await write("staff")
    await t.run()
    expect(t.receivers.requests).toEqual([])
    expect(await t.eventRows()).toEqual([])
    await write("default")
    expect(typesTo(t, receiver).sort()).toEqual(["comment.created", "reaction.added", "thread.created"])
    expect(t.receivers.requests.map(({ body }) => body).join("")).not.toContain("For staff")
    expect(t.errors).toEqual([])
  })
})

describe("an event that core hands over again", () => {
  it("is sent once, also when the first time stopped halfway", async () => {
    let isBroken = false
    let madeCount = 0
    const t = setup(
      {
        transform: ({ event }) => {
          madeCount += 1
          return event.data
        }
      },
      {
        // Stops right after the event is saved, before anything is sent or a run knows of it.
        onQuery: (method, args) => {
          if (isBroken && method === "batch" && JSON.stringify(args).includes('"nextSendTime"')) {
            throw new Error("The server stopped.")
          }
        }
      }
    )
    await add(t)
    isBroken = true
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 1 }])
    isBroken = false
    await t.runFor(minutes(5))
    expect(await t.eventRows()).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered" }])
    expect(typesTo(t, receiver)).toEqual(["invoice.paid"])
    // The app isn't asked again for what's saved.
    expect(madeCount).toBe(1)
  })

  it("is sent once when two servers handle it at the same moment", async () => {
    const t = setup()
    await add(t)
    const event: OrgEvent & { isRestricted: boolean } = {
      id: "event_1",
      feature: "app",
      type: "invoice.paid",
      data: { invoice: { id: "invoice_1" } },
      orgId: "acme",
      subjects: [],
      actor: null,
      author: null,
      silent: false,
      createdAt: new Date(),
      isRestricted: false
    }
    const handle = async () =>
      t.feature.onAny!.handle(event, {
        db: t.db,
        subjects: t.app.subjects,
        emit: () => undefined,
        reportError: (error: unknown) => void t.errors.push(error),
        waitUntil: t.waitUntil
      } as never)
    await Promise.all([handle(), handle(), handle()])
    await t.settle()
    await handle()
    await t.settle()
    await t.runFor(minutes(5))
    expect(t.receivers.requests).toHaveLength(1)
    expect(await t.eventRows()).toHaveLength(1)
    expect(await t.deliveryRows()).toHaveLength(1)
  })

  it("isn't lost when the app's own rule fails for a while", async () => {
    let isBroken = true
    const check = () => {
      if (isBroken) {
        throw new Error("The app's own database is away.")
      }
    }
    const t = setup({
      canReceive: () => {
        check()
        return true
      },
      transform: ({ event }) => ({ kind: event.type })
    })
    await add(t)
    await t.pay()
    expect(t.errors).toHaveLength(1)
    expect(await t.eventRows()).toEqual([])
    isBroken = false
    await t.runFor(minutes(2))
    expect(t.receivers.requests.map(({ event }) => event.data)).toEqual([{ kind: "invoice.paid" }])
  })
})

describe("what the app sends instead of an event's own data", () => {
  it("is made once for each event, from what may leave the app", async () => {
    const seen: unknown[] = []
    const t = setup({
      transform: async ({ event }) => {
        seen.push(event)
        return { sentAt: new Date(), ids: [event.orgId], nothing: undefined }
      }
    })
    await add(t)
    await add(t, { url: other })
    await t.pay({ id: "invoice_1" })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ type: "invoice.paid", orgId: "acme", data: { invoice: { id: "invoice_1" } } })
    expect(JSON.stringify(seen)).not.toContain("4242")
    expect(Object.keys(seen[0] as object)).not.toContain("isRestricted")
    const sent = { sentAt: new Date().toISOString(), ids: ["acme"] }
    expect(t.receivers.requests.map(({ event }) => event.data)).toEqual([sent, sent])
  })

  it("can be nothing", async () => {
    const t = setup({ transform: () => undefined })
    await add(t)
    await t.pay()
    expect(t.receivers.requests.map(({ event }) => event.data)).toEqual([null])
  })
})

describe("a destination that's off", () => {
  it("gets what happened while it was paused, once it's on again", async () => {
    const t = setup()
    const { destination } = await add(t)
    const set = async (status: "enabled" | "paused" | "disabled") =>
      t.api.update({ destinationId: destination.id, status }, t.as("alex"))
    await set("paused")
    await t.pay({ id: "invoice_1" })
    await t.runFor(minutes(30), minutes(10))
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    await set("enabled")
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("gets nothing of while it was disabled, and gives up on what waited", async () => {
    const t = setup()
    const { destination } = await add(t)
    const set = async (status: "enabled" | "paused" | "disabled") =>
      t.api.update({ destinationId: destination.id, status }, t.as("alex"))
    t.receivers.set(receiver, 500)
    await t.pay({ id: "invoice_1" })
    await set("disabled")
    await t.pay({ id: "invoice_2" })
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([{ status: "failed", nextAttemptTime: null }])
    expect(await t.destinationRows()).toMatchObject([{ status: "disabled", statusReason: null, nextSendTime: null }])
    expect(t.events("delivery.failed")).toEqual([])
    t.receivers.set(receiver, 200)
    await set("enabled")
    travel(minutes(1))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
    await t.pay({ id: "invoice_3" })
    expect(t.receivers.requests).toHaveLength(2)
  })
})

describe("a destination that somebody changes while an event is saved", () => {
  const moved = "https://new.example.com/"
  const moments = [
    ["before", "batch", "webhookDelivery"],
    ["after", "findMany", "webhookSecret"]
  ] as const

  const setupWith = (method: string, model: string) => {
    let change: (() => Promise<unknown>) | undefined
    const t = setup(
      {},
      {
        onQuery: async (asked, args) => {
          const first = asked === method && JSON.stringify(args).includes(model) ? change : undefined
          if (first) {
            change = undefined
            await first()
          }
        }
      }
    )
    return { t, during: (next: () => Promise<unknown>) => (change = next), isDone: () => change === undefined }
  }

  it.each(moments)("gets nothing once it's paused, right %s that", async (_moment, method, model) => {
    const { t, during, isDone } = setupWith(method, model)
    const destinationId = (await add(t)).destination.id
    during(async () => t.api.update({ destinationId, status: "paused" }, t.as("alex")))
    await t.pay()
    expect(isDone()).toBe(true)
    expect(t.receivers.requests).toEqual([])
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 0 }])
    await t.api.update({ destinationId, status: "enabled" }, t.as("alex"))
    await t.run()
    expect(t.receivers.requests).toHaveLength(1)
  })

  it.each(moments)("gets it at its new address, and only there, right %s that", async (_moment, method, model) => {
    const { t, during, isDone } = setupWith(method, model)
    const destinationId = (await add(t)).destination.id
    during(async () => t.api.update({ destinationId, url: moved }, t.as("alex")))
    await t.pay()
    expect(isDone()).toBe(true)
    expect(t.receivers.requests).toEqual([])
    await t.runFor(minutes(2))
    expect(t.receivers.requests).toMatchObject([{ url: moved }])
  })
})

describe("a server that can't work after its answer", () => {
  it("leaves sending to the scheduled job", async () => {
    const t = setup()
    await add(t)
    await t.app.emit("invoice.paid", { invoice: { id: "invoice_1", orgId: "acme", paidAt: new Date() } })
    expect(t.receivers.requests).toEqual([])
    await t.app.deliverEvents()
    expect(t.receivers.requests).toHaveLength(1)
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 1 }])
  })
})
