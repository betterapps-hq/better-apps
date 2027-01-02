// @vitest-environment happy-dom
// The hooks in a page that talks to a real app.
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import { StrictMode, type ReactNode } from "react"
import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { add, receiver, setup, stopTheClock, travel, type TestApp } from "../test/app"
import { browser } from "../test/browser"
import { testQueue } from "../test/queues"
import { createLatch } from "../test/receivers"
import { fromShopify, fromStripe, shopifySecret, stripeEvent, stripeSecret } from "../test/senders"
import { createWebhooksRepository } from "./react"
import { github, shopify, stripe } from "./sources"

stopTheClock()

const hooks = createWebhooksRepository<TestApp["app"]>().views

// Some databases that the tests run on take longer than the second that this library waits.
configure({ asyncUtilTimeout: 10_000 })

type Shown = { result: { current: { state: string; isRefreshing: boolean } } }

/** Waits until nothing newer is on its way. */
const settled = async ({ result }: Shown) =>
  waitFor(() => {
    expect(result.current.state).not.toBe("loading")
    expect(result.current.isRefreshing).toBe(false)
  })

function page<Test extends Parameters<typeof browser>[0]>(test: Test, userId: string | null = "alex") {
  const server = browser(test, userId)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <BetterAppsProvider client={server.client}>{children}</BetterAppsProvider>
    </StrictMode>
  )
  /** Shows a hook until it has loaded. */
  const show = async <Result extends Shown["result"]["current"], Props = undefined>(
    hook: (props: Props) => Result,
    initialProps?: NoInfer<Props>
  ) => {
    const view = renderHook(hook, { wrapper, ...(initialProps === undefined ? {} : { initialProps }) })
    await settled(view)
    return view
  }
  return { ...server, show }
}

describe("useWebhookDestinations", () => {
  it("adds, changes and removes them, and shows each change at once", async () => {
    const t = setup()
    const { show, asked, webhooks } = page(t)
    const view = await show(() => hooks.useWebhookDestinations())
    const { result } = view
    // Strict mode shows everything twice, and it's still asked for once.
    expect(asked()).toEqual(["GET /destinations"])
    expect(result.current).toMatchObject({ state: "ready", destinations: [], canManage: true, hasMore: false })

    const made = await act(async () => result.current.create({ url: receiver, events: ["invoice.paid"] }))
    expect(made?.secret.value).toMatch(/^whsec_/)
    // The page that shows it is the only place that has it.
    expect(JSON.stringify(webhooks.entries())).not.toContain("whsec_")
    await settled(view)
    expect(result.current.destinations).toEqual([made?.destination])

    const [destination] = result.current.destinations
    const paused = await act(async () => result.current.update(destination!, { status: "paused" }))
    expect(paused).toMatchObject({ id: destination!.id, status: "paused" })
    expect(result.current.destinations).toEqual([paused])
    await settled(view)

    expect(await act(async () => result.current.remove(destination!))).toBe(true)
    expect(result.current.destinations).toEqual([])
    // Someone else can have been first.
    expect(await act(async () => result.current.remove(destination!))).toBe(true)
    expect(result.current.writeError).toBeNull()
  })

  it("ignores a late creation error after a successful destination update", async () => {
    const test = setup()
    const { destination } = await add(test)
    const { show, hold } = page(test)
    const { result } = await show(() => hooks.useWebhookDestinations())
    const release = hold("POST /destinations")
    await act(async () => {
      const first = result.current.create({ url: "http://example.com", events: ["*"] })
      const updated = await result.current.update(destination, { status: "paused" })
      release()
      expect(updated).toMatchObject({ status: "paused" })
      expect(await first).toBeNull()
    })
    expect(result.current.writeError).toBeNull()
  })

  it("says why something was refused, until the next change", async () => {
    const t = setup()
    const { show, asked } = page(t)
    const view = await show(() => hooks.useWebhookDestinations())
    const { result } = view
    asked()
    const create = async (url: string) => act(async () => result.current.create({ url, events: ["*"] }))
    expect(await create("http://example.com")).toBeNull()
    expect(result.current.writeError).toMatchObject({ code: "INVALID_INPUT" })
    // What's on screen can't be why, so it isn't loaded again.
    expect(asked()).toEqual(["POST /destinations"])
    expect(await create(receiver)).not.toBeNull()
    expect(result.current.writeError).toBeNull()
  })

  it("tells someone who can't manage them that they can't, and that isn't an error", async () => {
    const t = setup()
    const { show } = page(t, "bob")
    const { result } = await show(() => hooks.useWebhookDestinations())
    expect(result.current).toMatchObject({ state: "ready", error: null, canManage: false, destinations: [] })
    const signedOut = page(t, null)
    const { result: other } = await signedOut.show(() => hooks.useWebhookDestinations())
    expect(other.current).toMatchObject({ state: "error", error: { code: "UNAUTHENTICATED" }, canManage: null })
  })

  it("shows those with some value in the app's own data, and waits while it's given nothing", async () => {
    const t = setup({ metadata: z.object({ formId: z.string() }) })
    const formHooks = createWebhooksRepository<(typeof t)["app"]>().views
    for (const formId of ["one", "two"]) {
      await t.api.create({ url: receiver, events: ["*"], metadata: { formId } }, t.as("alex"))
    }
    const { show, asked } = page(t)
    const view = await show<ReturnType<typeof formHooks.useWebhookDestinations>, { formId: string } | null>(
      (metadata) => formHooks.useWebhookDestinations(metadata && { metadata }),
      { formId: "one" }
    )
    expect(view.result.current.destinations.map(({ metadata }) => metadata?.formId)).toEqual(["one"])
    view.rerender({ formId: "two" })
    expect(view.result.current).toMatchObject({ state: "loading", destinations: [] })
    await settled(view)
    expect(view.result.current.destinations.map(({ metadata }) => metadata?.formId)).toEqual(["two"])
    asked()
    view.rerender(null)
    expect(view.result.current).toMatchObject({ state: "idle", destinations: [], canManage: null })
    expect(asked()).toEqual([])
  })

  it("keeps a cached form empty after the same user loses management access", async () => {
    let allowed = true
    const t = setup({ metadata: z.object({ formId: z.string() }), canManage: () => allowed })
    const formHooks = createWebhooksRepository<(typeof t)["app"]>().views
    for (const formId of ["one", "two"]) {
      await t.api.create({ url: receiver, events: ["*"], metadata: { formId } }, t.as("alex"))
    }
    const { show, hold } = page(t)
    const view = await show((formId: string) => formHooks.useWebhookDestinations({ metadata: { formId } }), "one")
    expect(view.result.current.destinations).toHaveLength(1)
    view.rerender("two")
    await settled(view)
    allowed = false
    await act(() => view.result.current.refresh())
    expect(view.result.current).toMatchObject({ canManage: false, destinations: [] })

    const release = hold("GET /destinations")
    try {
      view.rerender("one")
      expect(view.result.current).toMatchObject({ state: "loading", canManage: null, destinations: [] })
    } finally {
      release()
      await settled(view)
    }
    expect(view.result.current).toMatchObject({ canManage: false, destinations: [] })
    allowed = true
    await act(() => view.result.current.refresh())
    expect(view.result.current.canManage).toBe(true)
    expect(view.result.current.destinations).toHaveLength(1)
  })

  it("is empty at once when someone else signs in, who hears nothing of the one before", async () => {
    const t = setup()
    await add(t)
    const { show, session, webhooks, hold } = page(t)
    const view = await show(() => hooks.useWebhookDestinations())
    const [destination] = view.result.current.destinations
    const release = hold("PATCH /destinations/:id")
    let answer: Promise<unknown> = Promise.resolve()
    act(() => void (answer = view.result.current.update(destination!, { status: "paused" })))
    expect(view.result.current.isPending(destination!.id)).toBe(true)
    session.userId = "bob"
    act(() => webhooks.reset())
    expect(view.result.current).toMatchObject({ state: "loading", destinations: [], canManage: null })
    release()
    await act(async () => expect(await answer).toBeNull())
    await settled(view)
    expect(view.result.current).toMatchObject({ canManage: false, destinations: [], writeError: null })
    expect(view.result.current.isPending(destination!.id)).toBe(false)
  })
})

describe("isPending in a list", () => {
  it("is true while one is added, changed or removed, and says which one", async () => {
    const t = setup()
    await add(t)
    await add(t)
    const { show, hold } = page(t)
    const view = await show(() => hooks.useWebhookDestinations())
    const { result } = view
    const [one, other] = result.current.destinations
    const during = async (route: string, change: () => Promise<unknown>) => {
      const release = hold(route)
      let answer: Promise<unknown> = Promise.resolve()
      act(() => void (answer = change()))
      const { isPending } = result.current
      const pending = [isPending(), isPending(one!.id), isPending(other!.id)]
      release()
      await act(async () => answer)
      await settled(view)
      expect(result.current.isPending()).toBe(false)
      return pending
    }
    const create = async () => result.current.create({ url: receiver, events: ["*"] })
    expect(await during("POST /destinations", create)).toEqual([true, false, false])
    expect(result.current.destinations).toHaveLength(3)
    const pause = async () => result.current.update(one!, { status: "paused" })
    expect(await during("PATCH /destinations/:id", pause)).toEqual([true, true, false])
    expect(await during("DELETE /destinations/:id", async () => result.current.remove(one!))).toEqual([
      true,
      true,
      false
    ])
  })
})

describe("useWebhookDestination", () => {
  it("ignores late destination and secret results after an edit page loses queue access", async () => {
    let allowed = true
    const t = setup({ canManage: () => allowed })
    const { destination } = await add(t)
    const { show, hold } = page(t)
    const detail = await show(() => hooks.useWebhookDestination(destination.id))
    const releaseDestination = hold("GET /destinations/:id")
    const releaseSecrets = hold("GET /destinations/:id/secrets")
    let pending!: Promise<void>
    act(() => {
      pending = detail.result.current.refresh()
    })
    await waitFor(() => expect(detail.result.current.isRefreshing).toBe(true))
    allowed = false
    const queues = await show(() => hooks.useWebhookQueueTypes())
    expect(queues.result.current.error).toMatchObject({ code: "FORBIDDEN" })
    await act(async () => {
      releaseDestination()
      releaseSecrets()
      await pending
    })
    expect(detail.result.current).toMatchObject({ destination: null, secrets: [], error: { code: "NOT_FOUND" } })
  })

  it("preserves a missing destination when a later queue lookup denies access", async () => {
    let allowed = true
    const t = setup({ canManage: () => allowed })
    const { destination } = await add(t)
    allowed = false
    const { show } = page(t)
    const detail = await show(() => hooks.useWebhookDestination(destination.id))
    expect(detail.result.current.error).toMatchObject({ code: "NOT_FOUND" })
    const queues = await show(() => hooks.useWebhookQueueTypes())
    expect(queues.result.current.error).toMatchObject({ code: "FORBIDDEN" })
    expect(detail.result.current.error).toMatchObject({ code: "NOT_FOUND" })
  })

  it("keeps the destination hidden as not found when the edit page also loads queue types", async () => {
    let allowed = true
    const t = setup({ canManage: () => allowed })
    const { destination } = await add(t)
    const { show } = page(t)
    const detail = await show(() => hooks.useWebhookDestination(destination.id))
    expect(detail.result.current.destination?.id).toBe(destination.id)
    allowed = false
    const queues = await show(() => hooks.useWebhookQueueTypes())
    expect(queues.result.current.error).toMatchObject({ code: "FORBIDDEN" })
    expect(detail.result.current).toMatchObject({
      destination: null,
      secrets: [],
      error: { code: "NOT_FOUND", status: 404 }
    })
  })

  it("replaces its secrets, and removes an earlier one", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { show } = page(t)
    const view = await show(() => hooks.useWebhookDestination(destination.id))
    const { result } = view
    expect(result.current.destination).toMatchObject({ id: destination.id, url: receiver })
    expect(result.current.secrets).toMatchObject([{ expiresAt: null }])
    const [first] = result.current.secrets
    const made = await act(async () => result.current.rotateSecret({ keepPreviousHours: 1 }))
    expect(made?.value).toMatch(/^whsec_/)
    await settled(view)
    expect(result.current.secrets).toHaveLength(2)
    expect(await act(async () => result.current.removeSecret(first!))).toBe(true)
    expect(result.current.secrets.map(({ id }) => id)).toEqual([made?.id])
    await settled(view)
    // The newest is what requests are signed with.
    expect(await act(async () => result.current.removeSecret(made!))).toBe(false)
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
  })

  it("sends a test once for a double click, and the log beside it has it", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { show, hold, asked } = page(t)
    const view = await show(() => {
      const one = hooks.useWebhookDestination(destination.id)
      const log = hooks.useWebhookDeliveries({ destinationId: destination.id })
      return { ...one, log, isRefreshing: one.isRefreshing || log.isRefreshing || log.state === "loading" }
    })
    const { result } = view
    asked()
    const release = hold("POST /destinations/:id/deliveries")
    let answers: Promise<unknown[]> = Promise.resolve([])
    act(() => void (answers = Promise.all([result.current.sendTest(), result.current.sendTest()])))
    expect(result.current.isPending()).toBe(true)
    release()
    const [once, twice] = await act(async () => answers)
    expect(twice).toEqual(once)
    expect(result.current.isPending()).toBe(false)
    expect(once).toMatchObject({ delivery: { event: { type: "webhook.test" } }, attempt: { statusCode: 200 } })
    expect(asked().filter((request) => request.startsWith("POST"))).toHaveLength(1)
    await settled(view)
    expect(result.current.log.deliveries).toEqual([(once as { delivery: unknown }).delivery])
    await act(async () => result.current.sendTest({ type: "invoice.paid" }))
    expect(t.receivers.requests.at(-1)?.event).toMatchObject({ type: "invoice.paid", isTest: true })
  })

  it("keeps what's there when loading again fails, and says why", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { show, dropped } = page(t)
    const view = await show(() => hooks.useWebhookDestination(destination.id))
    // One of its two answers is enough.
    dropped.count = 1
    await act(async () => view.result.current.refresh())
    expect(view.result.current).toMatchObject({
      state: "error",
      error: { code: "NETWORK_ERROR" },
      destination: { id: destination.id }
    })
    await act(async () => view.result.current.refresh())
    expect(view.result.current).toMatchObject({ state: "ready", error: null })
    // What's gone isn't shown any more.
    await t.api.remove({ destinationId: destination.id }, t.as("alex"))
    await act(async () => view.result.current.refresh())
    expect(view.result.current).toMatchObject({ state: "error", error: { code: "NOT_FOUND" }, destination: null })
  })

  it("shows nothing until both it and its secrets are there, and says when either fails", async () => {
    const t = setup()
    const { destination } = await add(t)
    const { show, hold, webhooks } = page(t)
    const release = hold("GET /destinations/:id/secrets")
    const seen = new Set<string>()
    const shown = show(() => {
      const one = hooks.useWebhookDestination(destination.id)
      seen.add(`${one.state}, ${one.secrets.length} secrets`)
      return one
    })
    const states = () => {
      const reads = webhooks.entries()
      return Object.values(reads).map(({ state }) => state)
    }
    await waitFor(() => expect(states()).toEqual(["ready", "loading"]))
    release()
    await shown
    expect([...seen]).toEqual(["loading, 0 secrets", "ready, 1 secrets"])
  })

  it("forgets why something was refused once it's about another one", async () => {
    const t = setup()
    const { destination } = await add(t)
    const other = await add(t)
    const { show } = page(t)
    const view = await show(hooks.useWebhookDestination, destination.id as string | null)
    expect(await act(async () => view.result.current.update({ url: "nowhere" }))).toBeNull()
    expect(view.result.current.writeError).toMatchObject({ code: "INVALID_INPUT" })
    view.rerender(other.destination.id)
    expect(view.result.current.writeError).toBeNull()
  })

  it("waits until someone picks one", async () => {
    const t = setup()
    const { show, asked } = page(t)
    const { result } = await show(() => hooks.useWebhookDestination(null))
    expect(result.current).toMatchObject({ state: "idle", destination: null, secrets: [] })
    expect(asked()).toEqual([])
  })
})

describe("the log", () => {
  it("comes a page at a time, and keeps its length when it's loaded again", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    const [event] = await t.eventRows()
    const [delivery] = await t.deliveryRows()
    const ids = Array.from({ length: 119 }, () => ({ event: crypto.randomUUID(), delivery: crypto.randomUUID() }))
    await t.db.createMany({ model: "webhooks.event", data: ids.map((made) => ({ ...event, id: made.event })) })
    await t.db.createMany({
      model: "webhooks.delivery",
      data: ids.map((made) => ({ ...delivery, id: made.delivery, eventId: made.event }))
    })
    const { show, asked } = page(t)
    const view = await show(() => hooks.useWebhookDeliveries({ destinationId: destination.id }))
    const { result } = view
    expect(result.current).toMatchObject({ hasMore: true })
    expect(result.current.deliveries).toHaveLength(20)
    for (let more = 0; more < 5; more += 1) {
      await act(async () => result.current.loadMore())
    }
    expect(new Set(result.current.deliveries.map(({ id }) => id)).size).toBe(120)
    expect(result.current.hasMore).toBe(false)
    await act(async () => result.current.loadMore())
    expect(asked()).toHaveLength(6)
    await act(async () => result.current.refresh())
    expect(result.current.deliveries).toHaveLength(120)
    // As few pages as it can.
    expect(asked()).toHaveLength(2)
  })

  it("has as many on a page as it's asked for", async () => {
    const t = setup()
    const { destination } = await add(t)
    for (let sent = 0; sent < 3; sent += 1) {
      await t.pay()
    }
    const { show, asked } = page(t)
    const { result } = await show(() => hooks.useWebhookDeliveries({ destinationId: destination.id, limit: 1 }))
    expect(result.current).toMatchObject({ deliveries: [{ status: "delivered" }], hasMore: true })
    await act(async () => result.current.loadMore())
    expect(result.current.deliveries).toHaveLength(2)
    expect(asked()).toHaveLength(2)
    await act(async () => result.current.refresh())
    expect(result.current.deliveries).toHaveLength(2)
    expect(asked()).toHaveLength(1)
  })

  it("is of a record at every destination, of one destination, or of a record there", async () => {
    const t = setup({ retryDelays: [] })
    const { destination } = await add(t)
    await add(t, { url: "https://other.example.com/hooks" })
    await t.pay({ customerId: "south" })
    t.receivers.set(receiver, 500)
    await t.pay({ customerId: "north" })
    const { show, asked } = page(t)
    const record = { subjectType: "customer", subjectId: "north" }
    const { id: destinationId } = destination
    const ofRecord = await show(() => hooks.useWebhookDeliveries(record))
    expect(asked()).toEqual(["GET /deliveries"])
    expect(ofRecord.result.current.deliveries).toHaveLength(2)
    expect(ofRecord.result.current.deliveries[0]!.event.subjects).toContainEqual(record)

    const both = await show(() => hooks.useWebhookDeliveries({ ...record, destinationId, status: ["failed"] }))
    expect(asked()).toEqual(["GET /destinations/:id/deliveries"])
    const [failed] = both.result.current.deliveries
    expect(both.result.current.deliveries).toMatchObject([{ destinationId, status: "failed", attemptCount: 1 }])
    const all = await show(() => hooks.useWebhookDeliveries({ destinationId }))
    expect(all.result.current.deliveries).toHaveLength(2)

    // What's sent again from one of them is right in the others.
    t.receivers.set(receiver, 200)
    await act(async () => both.result.current.resend(failed!))
    await settled(ofRecord)
    await settled(both)
    const statuses = ofRecord.result.current.deliveries.map(({ status, attemptCount }) => [status, attemptCount])
    expect(statuses.sort()).toEqual([
      ["delivered", 1],
      ["delivered", 2]
    ])
    expect(both.result.current.deliveries).toEqual([])
    const { result: idle } = await show(() => hooks.useWebhookDeliveries(null))
    expect(idle.current).toMatchObject({ state: "idle", deliveries: [] })
  })

  it("sends one again, and says which one is on its way", async () => {
    const t = setup({ retryDelays: [] })
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    travel(1000)
    await t.pay()
    const { show, hold } = page(t)
    const view = await show(() =>
      hooks.useWebhookDeliveries({ destinationId: destination.id, status: ["failed"], from: new Date(0) })
    )
    const { result } = view
    const [newer, older] = result.current.deliveries
    t.receivers.set(receiver, 200)
    const release = hold("POST /deliveries/:id/attempts")
    let answer: ReturnType<typeof result.current.resend> = Promise.resolve(null)
    act(() => void (answer = result.current.resend(older!)))
    expect([older, newer].map((one) => result.current.isPending(one!.id))).toEqual([true, false])
    expect(result.current.isPending()).toBe(true)
    release()
    const sent = await act(async () => answer)
    expect(sent).toMatchObject({ delivery: { id: older!.id, status: "delivered" }, attempt: { isManual: true } })
    expect(result.current.isPending()).toBe(false)
    await settled(view)
    // It isn't one that failed any more.
    expect(result.current.deliveries.map(({ id }) => id)).toEqual([newer!.id])
  })

  it("shows one delivery with what was sent and every attempt", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay({ id: "invoice_7" })
    const { deliveries } = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    const { show } = page(t)
    const view = await show(() => hooks.useWebhookDelivery(deliveries[0]!.id))
    const { result } = view
    expect(result.current.delivery?.payload).toMatchObject({ data: { invoice: { id: "invoice_7" } } })
    expect(result.current).toMatchObject({ attempts: [{ statusCode: 500 }], hasMore: false })
    t.receivers.set(receiver, 200)
    travel(1000)
    await act(async () => result.current.resend())
    // The answer to sending has no payload, and the page still shows it.
    expect(result.current.delivery).toMatchObject({ status: "delivered", payload: { type: "invoice.paid" } })
    await settled(view)
    expect(result.current.attempts).toMatchObject([{ statusCode: 200, isManual: true }, { statusCode: 500 }])
  })
})

describe("the events to choose from", () => {
  it("are listed, each with an example when it's asked for", async () => {
    const t = setup()
    const { show } = page(t)
    const { result } = await show(() => hooks.useWebhookEventTypes())
    expect(result.current.eventTypes).toContainEqual({ feature: "app", type: "invoice.paid", hasExample: true })
    const one = await show(() => hooks.useWebhookEventType("invoice.paid"))
    expect(one.result.current.eventType).toMatchObject({ type: "invoice.paid", example: { invoice: {} } })
    const nothing = await show(() => hooks.useWebhookEventType(null))
    expect(nothing.result.current).toMatchObject({ state: "idle", eventType: null })
  })
})

describe("the kinds of queue to choose from", () => {
  it("are listed, each with what lets the app in", async () => {
    const t = setup({ queues: [testQueue({ getSetup: ({ orgId }) => ({ account: `for ${orgId}` }) })] })
    const { show } = page(t)
    const { result } = await show(() => hooks.useWebhookQueueTypes())
    expect(result.current.queueTypes).toEqual([{ type: "testQueue", account: "for acme" }])
  })
})

describe("what comes in", () => {
  /** An app with a source, whose code fails until it's fixed. */
  function billing() {
    let work: () => Promise<void> | void = () => {
      throw new Error("The plans are locked")
    }
    const t = setup({ sources: { stripe: stripe({ secret: stripeSecret, handle: async () => work() }) } })
    const send = async (id: string) => {
      await t.post("stripe", fromStripe({ body: stripeEvent(id) }))
      await t.settle()
      travel(1000)
    }
    return { t, send, fix: (next: () => Promise<void> | void = () => undefined) => (work = next) }
  }
  const sourceHooks = createWebhooksRepository<ReturnType<typeof billing>["t"]["app"]>().views

  it("has its sources for the app's own people, and none for a customer's admin", async () => {
    const { t } = billing()
    const { result } = await page(t, "sam").show(() => sourceHooks.useWebhookSources())
    expect(result.current.sources).toEqual([
      {
        name: "stripe",
        type: "stripe",
        events: ["*"],
        secretFrom: "sender",
        hasConnections: false,
        path: "/api/apps/webhooks/sources/stripe/received-events"
      }
    ])
    const { result: other } = await page(t).show(() => sourceHooks.useWebhookSources())
    expect(other.current).toMatchObject({ state: "ready", sources: [], error: null })
  })

  it("is handled again from its log, and says which one is on its way and how it went", async () => {
    const { t, send, fix } = billing()
    await send("evt_1")
    await send("evt_2")
    const { show } = page(t, "sam")
    const view = await show(() => sourceHooks.useReceivedEvents({ source: "stripe" }))
    const { result } = view
    expect(result.current.receivedEvents.map(({ externalId, error }) => [externalId, error])).toEqual([
      ["evt_2", "The plans are locked"],
      ["evt_1", "The plans are locked"]
    ])
    const [newest, oldest] = result.current.receivedEvents
    const failed = await act(async () => result.current.handleAgain(oldest!))
    expect(failed).toMatchObject({ status: "pending", error: "The plans are locked" })
    expect(result.current.writeError).toBeNull()

    const latch = createLatch()
    fix(async () => latch.opened)
    let going: Promise<unknown> = Promise.resolve()
    act(() => {
      going = result.current.handleAgain(newest!)
    })
    await waitFor(() => expect(result.current.isPending(newest!.id)).toBe(true))
    expect(result.current.isPending(oldest!.id)).toBe(false)
    latch.open()
    await act(async () => going)
    await settled(view)
    expect(result.current.isPending()).toBe(false)
    expect(result.current.receivedEvents.map(({ status }) => status)).toEqual(["handled", "pending"])
  })

  it("comes a page at a time", async () => {
    const { t, send, fix } = billing()
    fix()
    for (let index = 0; index < 21; index += 1) {
      await send(`evt_${index}`)
    }
    const view = await page(t, "sam").show(() => sourceHooks.useReceivedEvents({ source: "stripe" }))
    expect(view.result.current.receivedEvents).toHaveLength(20)
    await act(async () => view.result.current.loadMore())
    expect(view.result.current.receivedEvents).toHaveLength(21)
    expect(view.result.current.hasMore).toBe(false)
  })

  it("shows one with what was sent, and keeps that when it's handled again", async () => {
    const { t, send, fix } = billing()
    await send("evt_1")
    const [{ id } = { id: "" }] = await t.receivedRows()
    const view = await page(t, "sam").show(() => sourceHooks.useReceivedEvent(id))
    const payload = { id: "evt_1", type: "invoice.paid", data: { object: { amount: 120 } } }
    expect(view.result.current.receivedEvent).toMatchObject({ status: "pending", payload })
    fix()
    const handled = await act(async () => view.result.current.handleAgain())
    expect(handled).toMatchObject({ status: "handled" })
    await settled(view)
    expect(view.result.current.receivedEvent).toMatchObject({ status: "handled", error: null, payload })

    const { result: idle } = await page(t, "sam").show(() => sourceHooks.useReceivedEvent(null))
    expect(idle.current).toMatchObject({ state: "idle", receivedEvent: null })
  })
})

describe("customers' own systems", () => {
  /** An app whose customers connect their shops and their code. */
  function connecting() {
    const handle = () => undefined
    const t = setup({
      sources: { shops: shopify({ connections: true, handle }), code: github({ connections: true, handle }) }
    })
    return t
  }
  const connectionHooks = createWebhooksRepository<ReturnType<typeof connecting>["app"]>().views

  it("hides the source catalog when the only permission that allowed it is revoked", async () => {
    let allowed = true
    const t = setup({
      sources: { code: github({ connections: true, handle: () => undefined }) },
      canManage: () => allowed
    })
    const { show } = page(t)
    const catalog = await show(() => connectionHooks.useWebhookSources())
    expect(catalog.result.current.sources).toHaveLength(1)
    allowed = false
    const connections = await show(() => connectionHooks.useWebhookConnections())
    expect(connections.result.current.canManage).toBe(false)
    expect(catalog.result.current).toMatchObject({ sources: [], error: { code: "FORBIDDEN" } })
  })

  it("keeps cached connections hidden when the page size changes after access is denied", async () => {
    let allowed = true
    const t = setup({
      sources: { code: github({ connections: true, handle: () => undefined }) },
      canManage: () => allowed
    })
    await t.api.createConnection({ source: "code" }, t.as("alex"))
    const { show, hold } = page(t)
    const view = await show((limit: number) => connectionHooks.useWebhookConnections({ limit }), 1)
    expect(view.result.current.connections).toHaveLength(1)
    view.rerender(2)
    await settled(view)
    allowed = false
    await act(() => view.result.current.refresh())
    expect(view.result.current.canManage).toBe(false)
    const release = hold("GET /connections")
    try {
      view.rerender(1)
      expect(view.result.current).toMatchObject({ state: "loading", canManage: null, connections: [] })
    } finally {
      release()
      await settled(view)
    }
    expect(view.result.current).toMatchObject({ canManage: false, connections: [] })
  })

  it("are connected, changed and removed, and a page shows each change at once", async () => {
    const t = connecting()
    const { show, webhooks, asked } = page(t)
    const { result: sources } = await show(() => connectionHooks.useWebhookSources())
    expect(sources.current.sources.map(({ name, secretFrom }) => [name, secretFrom])).toEqual([
      ["shops", "sender"],
      ["code", "app"]
    ])
    const view = await show(() => connectionHooks.useWebhookConnections())
    const { result } = view
    expect(asked()).toEqual(["GET /sources", "GET /connections"])
    expect(result.current).toMatchObject({ state: "ready", connections: [], canManage: true, hasMore: false })

    const made = await act(async () => result.current.create({ source: "code" }))
    expect(made?.secret?.value).toMatch(/^whsec_/)
    expect(JSON.stringify(webhooks.entries())).not.toContain("whsec_")
    await settled(view)
    expect(result.current.connections).toEqual([made?.connection])

    const [connection] = result.current.connections
    const changed = await act(async () => result.current.update(connection!, { description: "Our code" }))
    expect(changed).toMatchObject({ id: connection!.id, description: "Our code" })
    expect(result.current.connections).toEqual([changed])
    await settled(view)

    expect(await act(async () => result.current.remove(connection!))).toBe(true)
    expect(result.current.connections).toEqual([])
    // Someone else can have been first.
    expect(await act(async () => result.current.remove(connection!))).toBe(true)
    await settled(view)
  })

  it("say what a new one was refused for, and who can't manage them", async () => {
    const t = connecting()
    const view = await page(t).show(() => connectionHooks.useWebhookConnections())
    const { result } = view
    expect(await act(async () => result.current.create({ source: "shops", secret: " " }))).toBeNull()
    expect(result.current.writeError).toMatchObject({ issues: [{ message: "Paste the secret.", path: ["secret"] }] })
    expect(result.current.isPending()).toBe(false)

    const { result: other } = await page(t, "bob").show(() => connectionHooks.useWebhookConnections())
    expect(other.current).toMatchObject({ state: "ready", canManage: false, connections: [], error: null })
  })

  it("say that one is being changed", async () => {
    const t = connecting()
    await t.api.createConnection({ source: "shops" }, t.as("alex"))
    const { show, hold } = page(t)
    const { result: list } = await show(() => connectionHooks.useWebhookConnections())
    const [connection] = list.current.connections
    const release = hold("PATCH /connections/:id")
    let answer: Promise<unknown> = Promise.resolve()
    act(() => void (answer = list.current.update(connection!, { description: "Our shop" })))
    expect([list.current.isPending(), list.current.isPending(connection!.id)]).toEqual([true, true])
    release()
    await act(async () => answer)
    expect(list.current.isPending()).toBe(false)
  })

  it("show one with its secrets and what came in, and nothing before there's an id", async () => {
    const t = connecting()
    const { connection: made } = await t.api.createConnection({ source: "shops" }, t.as("alex"))
    const { show } = page(t)
    const view = await show(() => connectionHooks.useWebhookConnection(made.id))
    const { result } = view
    expect(result.current).toMatchObject({ connection: { id: made.id, hasSecret: false }, secrets: [] })

    const first = await act(async () => result.current.addSecret({ secret: shopifySecret }))
    expect(first).toMatchObject({ connectionId: made.id, value: shopifySecret })
    await settled(view)
    expect(result.current).toMatchObject({ connection: { hasSecret: true }, secrets: [{ expiresAt: null }] })
    // A shop shows its secret, so there's nothing to make here.
    expect(await act(async () => result.current.addSecret())).toBeNull()
    expect(result.current.writeError?.message).toBe("Paste the secret that the sender shows.")
    await act(async () => result.current.addSecret({ secret: "shpss_2" }))
    await settled(view)
    const [, earlier] = result.current.secrets
    expect(await act(async () => result.current.removeSecret(earlier!))).toBe(true)
    expect(result.current.secrets).toHaveLength(1)
    await settled(view)
    const changed = await act(async () => result.current.update({ description: "Oslo" }))
    expect(changed).toMatchObject({ description: "Oslo" })

    await t.postTo(made.path, fromShopify({ secret: "shpss_2" }))
    await t.settle()
    const log = await show(() => connectionHooks.useReceivedEvents({ connectionId: made.id }))
    expect(log.result.current.receivedEvents).toMatchObject([{ connectionId: made.id, status: "handled" }])
    const again = await act(async () => log.result.current.handleAgain(log.result.current.receivedEvents[0]!))
    expect(again).toMatchObject({ status: "handled" })
    await settled(log)
    expect(await act(async () => result.current.remove())).toBe(true)

    const { result: idle } = await show(() => connectionHooks.useWebhookConnection(null))
    expect(idle.current).toMatchObject({ state: "idle", connection: null, secrets: [] })
    const { result: idleLog } = await show(() => connectionHooks.useReceivedEvents(null))
    expect(idleLog.current).toMatchObject({ state: "idle", receivedEvents: [] })
  })
})
