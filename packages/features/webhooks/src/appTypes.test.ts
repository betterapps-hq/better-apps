import { comments } from "@better-apps/comments"
import { commentsHttp } from "@better-apps/comments/http"
import { testDatabase } from "@better-apps/testing/database"
import { testIdentity } from "@better-apps/testing/identity"
import { createBetterApps, defineEvent } from "better-apps"
import { createBetterAppsClient, type JsonValue } from "better-apps/client"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { testQueue } from "../test/queues"
import { webhooksHttp } from "./http"
import {
  webhooks,
  type ConnectableSourceName,
  type EventTypeExample,
  type NewWebhookSecret,
  type QueueTypeIn,
  type WebhookDestination,
  type WebhookEventOf,
  type WebhookEventType,
  type WebhooksEvents,
  type WebhooksFeature
} from "./index"
import { createWebhooksRepository, type DeliveriesFilter } from "./react"
import { github, shopify, stripe } from "./sources"
import { verifyWebhook } from "./verify"

const encryptionKey = "a key that's long enough to start with"
const threads = comments({ subjects: { invoice: { canComment: () => true } } })
const subjects = { invoice: { getOrgId: () => "acme", canView: () => true } }
type Invoice = { id: string; orgId: string; paidAt: Date }
const events = {
  "invoice.paid": defineEvent<{ invoice: Invoice }>({ getOrgId: ({ invoice }) => invoice.orgId }),
  "report.made": defineEvent<{ rows: number }>()
}
const base = { database: testDatabase(), identity: testIdentity([]), subjects, events }

const plain = createBetterApps({ ...base, features: [threads, webhooks({ encryptionKey })] })
const form = z.object({ formId: z.string(), version: z.number().default(1), tags: z.array(z.string()).optional() })
const typed = createBetterApps({
  ...base,
  database: testDatabase(),
  features: [
    threads,
    webhooks({
      encryptionKey,
      metadata: form,
      canReceive: ({ destination }) => {
        expectTypeOf(destination.metadata).toEqualTypeOf<z.output<typeof form> | null>()
        // @ts-expect-error The schema has no such name, and a typo would let everything through.
        return destination.metadata?.formID === undefined
      },
      transform: async ({ event }) => ({ kind: event.type, sentAt: new Date() })
    })
  ]
})

const queued = createBetterApps({
  ...base,
  database: testDatabase(),
  features: [
    webhooks({
      encryptionKey,
      queues: [testQueue({ getSetup: () => ({ account: "4242" }) })],
      canReceive: ({ destination }) => {
        expectTypeOf(destination.queue).toEqualTypeOf<{ type: "testQueue"; name: string } | null>()
        // @ts-expect-error A token is never shown.
        return destination.queue?.token === undefined
      }
    })
  ]
})

/** What a sender's own library says that it sends. */
type StripeEvent =
  | { id: string; type: "invoice.paid"; data: { object: { customer: string } } }
  | { id: string; type: "ping" }
const withSources = webhooks({
  encryptionKey,
  sources: {
    code: github({
      secret: "s",
      handle: ({ event }) => {
        expectTypeOf(event.payload).toEqualTypeOf<unknown>()
        expectTypeOf(event.orgId).toEqualTypeOf<string | null>()
      }
    }),
    shops: shopify({
      secret: "s",
      events: ["orders/create", "app/uninstalled"],
      forward: true,
      getOrgId: () => null
    }),
    billing: stripe<StripeEvent>({
      secret: ["new", "old"],
      events: ["invoice.paid"],
      forward: true,
      getOrgId: ({ event }) => (event.payload.type === "invoice.paid" ? event.payload.data.object.customer : null)
    }),
    plans: stripe<StripeEvent>({
      secret: "s",
      handle: ({ event }) => void expectTypeOf(event.payload).toEqualTypeOf<StripeEvent>()
    }),
    /** What customers connect. */
    stores: shopify({ connections: true, events: ["orders/paid"], forward: true }),
    accounts: stripe<StripeEvent>({
      connections: true,
      maxPerHour: 100,
      handle: ({ event }) => void expectTypeOf(event.payload).toEqualTypeOf<StripeEvent>()
    })
  }
})
const sourced = createBetterApps({ ...base, database: testDatabase(), features: [withSources] })

describe("the types of an app", () => {
  it("know each event a receiver can get, with dates as text", () => {
    type Event = WebhookEventOf<typeof plain>
    type Paid = Extract<Event, { type: "invoice.paid" }>
    expectTypeOf<Paid["data"]>().toEqualTypeOf<{ invoice: { id: string; orgId: string; paidAt: string } }>()
    expectTypeOf<Extract<Event, { type: "comment.created" }>["data"]["comment"]["createdAt"]>().toEqualTypeOf<string>()
    expectTypeOf<Paid["isTest"]>().toEqualTypeOf<boolean>()
    // Somebody can try an address out without choosing an event.
    expectTypeOf<Extract<Event, { type: "webhook.test" }>["data"]>().toEqualTypeOf<Record<string, never>>()
    // What stays inside the app isn't one of them, and neither are webhooks' own.
    expectTypeOf<Extract<Event, { type: "report.made" }>>().toBeNever()
    expectTypeOf<Extract<Event, { type: "destination.paused" }>>().toBeNever()
  })

  it("know the names that a destination can choose", () => {
    const names = ["comment.created", "invoice.paid", "*"] satisfies WebhookEventType<typeof plain>[]
    expect(names).toHaveLength(3)
    // @ts-expect-error There's no such event.
    const wrong: WebhookEventType<typeof plain> = "comment.create"
    // @ts-expect-error It stays inside the app.
    const inside: WebhookEventType<typeof plain> = "report.made"
    // @ts-expect-error Webhooks doesn't send its own events.
    const own: WebhookEventType<typeof plain> = "delivery.failed"
    // @ts-expect-error A test is sent when somebody asks for it.
    const test: WebhookEventType<typeof plain> = "webhook.test"
    expect([wrong, inside, own, test]).toHaveLength(4)
  })

  it("know which log to read", () => {
    type Filter = DeliveriesFilter<typeof plain>
    const record = { subjectType: "invoice", subjectId: "i1" }
    const right = [
      record,
      { destinationId: "d1" },
      { ...record, destinationId: "d1", status: ["failed"], limit: 5 }
    ] satisfies Filter[]
    expect(right).toHaveLength(3)
    // @ts-expect-error It's of a destination, or of a record.
    const all: Filter = { status: ["failed"] }
    // @ts-expect-error A record has a type too.
    const half: Filter = { subjectId: "i1" }
    expect([all, half]).toHaveLength(2)
  })

  it("know what a transform sends", () => {
    type Sent = Extract<WebhookEventOf<typeof typed>, { type: "invoice.paid" }>["data"]
    expectTypeOf<Sent>().toEqualTypeOf<{ kind: string; sentAt: string }>()
  })

  it("know the event that verifyWebhook returns", () => {
    const receive = async (request: Request) => {
      const event = await verifyWebhook<WebhookEventOf<typeof plain>>(request, "whsec_")
      return event.type === "invoice.paid" ? event.data.invoice.paidAt : null
    }
    expectTypeOf(receive).returns.resolves.toEqualTypeOf<string | null>()
    const any = async (request: Request) => (await verifyWebhook(request, "whsec_")).data
    expectTypeOf(any).returns.resolves.toEqualTypeOf<unknown>()
  })

  it("know the app's own data by its schema", () => {
    type Api = typeof typed.api.webhooks
    type Created = Awaited<ReturnType<Api["create"]>>
    expectTypeOf<Created["destination"]["metadata"]>().toEqualTypeOf<z.output<typeof form> | null>()
    expectTypeOf<Parameters<Api["create"]>[0]["metadata"]>().toEqualTypeOf<z.input<typeof form>>()
    type Filter = NonNullable<NonNullable<Parameters<Api["list"]>[0]>["metadata"]>
    expectTypeOf<Filter["formId"]>().toEqualTypeOf<string | readonly string[] | undefined>()
    expectTypeOf<keyof Filter>().toEqualTypeOf<"formId" | "version">()

    const wrong = [
      // @ts-expect-error It needs its metadata.
      async () => typed.api.webhooks.create({ url: "", events: [] }),
      // @ts-expect-error The schema has no such name.
      async () => typed.api.webhooks.list({ metadata: { formID: "1" } }),
      // @ts-expect-error A destination needs events.
      async () => plain.api.webhooks.create({ url: "" }),
      // @ts-expect-error This app keeps none.
      async () => plain.api.webhooks.create({ url: "", events: [], metadata: { formId: "1" } }),
      // @ts-expect-error There are no queues.
      async () => plain.api.webhooks.create({ url: "", events: [], queue: {} }),
      // @ts-expect-error There's no such status.
      async () => plain.api.webhooks.update({ destinationId: "", status: "sent" }),
      // @ts-expect-error Only a managed app can supply the missing key.
      () => createBetterApps({ ...base, features: [webhooks()] })
    ]
    expect(wrong).toHaveLength(7)
    expectTypeOf<Awaited<ReturnType<typeof plain.api.webhooks.get>>["destination"]["metadata"]>().toEqualTypeOf<null>()
  })

  it("know the kinds of queue that the app offers", () => {
    type Api = typeof queued.api.webhooks
    type Created = Awaited<ReturnType<Api["create"]>>
    type Queue = { type: "testQueue"; name: string }
    expectTypeOf<Created["destination"]["url"]>().toEqualTypeOf<string | null>()
    expectTypeOf<Created["destination"]["queue"]>().toEqualTypeOf<Queue | null>()
    expectTypeOf<Created["secret"]>().toEqualTypeOf<NewWebhookSecret | null>()
    // One of the two is always there.
    const whereTo = ({ destination }: Created): string => destination.url ?? destination.queue.name
    expectTypeOf(whereTo).returns.toEqualTypeOf<string>()

    const queue = { type: "testQueue", name: "orders", token: "" } as const
    const right = [
      async () => queued.api.webhooks.create({ queue, events: [] }),
      async () => queued.api.webhooks.create({ url: "", events: [] }),
      async () => queued.api.webhooks.update({ destinationId: "", queue }),
      // What was shown can be sent back.
      async ({ destination }: Created) =>
        queued.api.webhooks.update({ destinationId: "", queue: destination.queue ?? undefined })
    ]
    const wrong = [
      // @ts-expect-error It's one or the other.
      async () => queued.api.webhooks.create({ url: "", queue, events: [] }),
      // @ts-expect-error It needs one of them.
      async () => queued.api.webhooks.create({ events: [] }),
      // @ts-expect-error The app doesn't offer this kind.
      async () => queued.api.webhooks.create({ queue: { type: "other", name: "", token: "" }, events: [] }),
      // @ts-expect-error It needs its token.
      async () => queued.api.webhooks.create({ queue: { type: "testQueue", name: "" }, events: [] }),
      // @ts-expect-error A token is never shown.
      ({ destination }: Created) => destination.queue?.token
    ]
    expect([right.length, wrong.length]).toEqual([4, 5])
    // Each kind has what its own setup says, and nothing more when it has none.
    type Kinds = Awaited<ReturnType<Api["listQueueTypes"]>>["queueTypes"][number]
    expectTypeOf<Kinds>().toEqualTypeOf<{ type: "testQueue"; account: string }>()
    const withoutSetup = testQueue()
    expectTypeOf<QueueTypeIn<readonly [typeof withoutSetup]>>().toEqualTypeOf<{ type: "testQueue" }>()
    // @ts-expect-error The app doesn't offer this kind.
    const other = async () => queued.api.webhooks.getQueueType({ type: "other" })
    expect([withoutSetup, other]).toHaveLength(2)
    // An app without queues always has an address and a secret.
    type Plain = Awaited<ReturnType<typeof plain.api.webhooks.create>>
    expectTypeOf<Plain["destination"]["url"]>().toEqualTypeOf<string>()
    expectTypeOf<Plain["destination"]["queue"]>().toEqualTypeOf<null>()
    expectTypeOf<Plain["secret"]>().toEqualTypeOf<NewWebhookSecret>()

    const hooks = createWebhooksRepository<typeof queued>().views
    const usePage = () => {
      const { create, update, destinations } = hooks.useWebhookDestinations()
      expectTypeOf(destinations[0]!.queue).toEqualTypeOf<Queue | null>()
      const { queueTypes } = hooks.useWebhookQueueTypes()
      expectTypeOf(queueTypes[0]!).toEqualTypeOf<{ type: "testQueue"; account: string }>()
      return [
        async () => (await create({ queue, events: ["*"] }))?.secret?.value,
        async () => update({ id: "" }, { queue }),
        // @ts-expect-error It's one or the other.
        async () => create({ url: "", queue, events: ["*"] }),
        // @ts-expect-error It needs its token.
        async () => create({ queue: { type: "testQueue", name: "" }, events: ["*"] })
      ]
    }
    const plainHooks = createWebhooksRepository<typeof plain>().views
    const usePlain = () => {
      const { create, destinations } = plainHooks.useWebhookDestinations()
      expectTypeOf(destinations[0]!.url).toEqualTypeOf<string>()
      return [
        async () => (await create({ url: "", events: ["*"] }))?.secret.value,
        // @ts-expect-error There are no queues.
        async () => create({ queue, events: ["*"] })
      ]
    }
    expect([usePage, usePlain]).toHaveLength(2)
  })

  it("are in the hooks too", () => {
    const hooks = createWebhooksRepository<typeof plain>().views
    // These are only compiled.
    const usePage = () => {
      const { create, update, destinations } = hooks.useWebhookDestinations({ status: ["paused"] })
      const { sendTest } = hooks.useWebhookDestination("")
      const { deliveries } = hooks.useWebhookDeliveries({ destinationId: "", from: new Date() })
      const { delivery } = hooks.useWebhookDelivery("")
      const { eventType } = hooks.useWebhookEventType("invoice.paid")
      const { eventTypes } = hooks.useWebhookEventTypes()
      expectTypeOf(destinations[0]!.events).toEqualTypeOf<WebhookEventType<typeof plain>[]>()
      expectTypeOf(destinations[0]!.metadata).toEqualTypeOf<null>()
      expectTypeOf(destinations[0]!.createdAt).toEqualTypeOf<string>()
      expectTypeOf(eventTypes[0]!.type).toEqualTypeOf<Exclude<WebhookEventType<typeof plain>, "*">>()
      expectTypeOf(eventType!.type).toEqualTypeOf<"invoice.paid">()
      expectTypeOf(eventType!.example!.invoice.paidAt).toEqualTypeOf<string>()
      if (delivery?.payload.type === "comment.created") {
        expectTypeOf(delivery.payload.data.comment.id).toEqualTypeOf<string>()
      }
      return [
        async () => create({ url: "", events: ["comment.created", "invoice.paid"] }),
        async () => create({ url: "", events: eventTypes.map(({ type }) => type) }),
        async () => update({ id: "" }, { events: ["*"] }),
        async () => sendTest({ type: "invoice.paid" }),
        () => deliveries[0]!.event.type === "webhook.test",
        // @ts-expect-error There's no such event.
        async () => create({ url: "", events: ["comment.create"] }),
        // @ts-expect-error It stays inside the app.
        async () => create({ url: "", events: ["report.made"] }),
        // @ts-expect-error A test is sent when somebody asks for it.
        async () => update({ id: "" }, { events: ["webhook.test"] }),
        // @ts-expect-error It needs some events.
        async () => create({ url: "" }),
        // @ts-expect-error This app keeps nothing of its own with a destination.
        async () => create({ url: "", events: ["*"], metadata: { formId: "" } }),
        // @ts-expect-error Only server code can say whose it is.
        async () => create({ url: "", events: ["*"], orgId: "acme" }),
        // @ts-expect-error There's no such status.
        async () => update({ id: "" }, { status: "sent" }),
        // @ts-expect-error There's no such event.
        async () => sendTest({ type: "invoice.lost" }),
        // @ts-expect-error There's no such event.
        () => deliveries[0]!.event.type === "invoice.lost",
        // @ts-expect-error There's no such status.
        () => hooks.useWebhookDeliveries({ destinationId: "", status: ["sent"] }),
        // @ts-expect-error A list is of a destination or a record.
        () => hooks.useWebhookDeliveries({}),
        // @ts-expect-error A record has an id too.
        () => hooks.useWebhookDeliveries({ subjectType: "form" }),
        // @ts-expect-error There's no such event.
        () => hooks.useWebhookEventType("comment.create")
      ]
    }
    const formHooks = createWebhooksRepository<typeof typed>().views
    const useForms = () => {
      const { create, destinations } = formHooks.useWebhookDestinations({ metadata: { formId: "" } })
      const { delivery } = formHooks.useWebhookDelivery("")
      expectTypeOf(destinations[0]!.metadata!.version).toEqualTypeOf<number>()
      expectTypeOf(delivery!.payload.data).toEqualTypeOf<Record<string, never> | { kind: string; sentAt: string }>()
      return [
        async () => create({ url: "", events: ["*"], metadata: { formId: "" } }),
        // @ts-expect-error The schema needs a form.
        async () => create({ url: "", events: ["*"] }),
        // @ts-expect-error The schema has no such name.
        () => formHooks.useWebhookDestinations({ metadata: { formID: "" } })
      ]
    }
    // Code that doesn't know the app takes any name.
    const useAny = () => {
      const { create } = createWebhooksRepository().views.useWebhookDestinations()
      return async () => create({ url: "", events: ["anything"], metadata: { any: 1 } })
    }
    expect([usePage, useForms, useAny]).toHaveLength(3)
  })

  it("know the names of its sources", () => {
    type Api = typeof sourced.api.webhooks
    type Own = "code" | "shops" | "billing" | "plans"
    type Name = Own | "stores" | "accounts"
    expectTypeOf<Parameters<Api["listSourceEvents"]>[0]["source"]>().toEqualTypeOf<Name>()
    expectTypeOf<Parameters<Api["receive"]>[0]["source"]>().toEqualTypeOf<Own | undefined>()
    expectTypeOf<Parameters<Api["createConnection"]>[0]["source"]>().toEqualTypeOf<"stores" | "accounts">()
    expectTypeOf<ConnectableSourceName<typeof sourced>>().toEqualTypeOf<"stores" | "accounts">()
    expectTypeOf<ConnectableSourceName<typeof plain>>().toBeNever()
    expectTypeOf<Awaited<ReturnType<Api["listSources"]>>["sources"][number]["name"]>().toEqualTypeOf<Name>()
    const hooks = createWebhooksRepository<typeof sourced>().views
    const usePage = () => {
      const { sources } = hooks.useWebhookSources()
      const { receivedEvents, handleAgain } = hooks.useReceivedEvents({ source: "code", status: ["failed"] })
      const { receivedEvent } = hooks.useReceivedEvent("")
      const { connections, create } = hooks.useWebhookConnections()
      const { addSecret, connection } = hooks.useWebhookConnection("")
      expectTypeOf(connections[0]!.source).toEqualTypeOf<"stores" | "accounts">()
      expectTypeOf(connection!.lastReceivedAt).toEqualTypeOf<string | null>()
      const [source] = sources
      if (source!.hasConnections) {
        expectTypeOf(source.name).toEqualTypeOf<"stores" | "accounts">()
        expectTypeOf(source.path).toEqualTypeOf<null>()
      } else {
        expectTypeOf(source!.name).toEqualTypeOf<Own>()
        expectTypeOf(source!.path).toEqualTypeOf<string>()
      }
      expectTypeOf(sources[0]!.name).toEqualTypeOf<Name>()
      expectTypeOf(receivedEvents[0]!.source).toEqualTypeOf<Name>()
      expectTypeOf(receivedEvents[0]!.createdAt).toEqualTypeOf<string>()
      expectTypeOf(receivedEvent!.payload).toEqualTypeOf<JsonValue>()
      return [
        async () => handleAgain(receivedEvents[0]!),
        async () => create({ source: "stores", description: "Oslo" }),
        async () => addSecret({ secret: "s", keepPreviousHours: 0 }),
        async () => addSecret(),
        () => hooks.useReceivedEvents({ connectionId: "", status: ["pending"] }),
        // @ts-expect-error Only the app itself uses that one.
        async () => create({ source: "code" }),
        // @ts-expect-error Only server code can say whose it is.
        async () => create({ source: "stores", orgId: "acme" }),
        // @ts-expect-error A log is of one or the other.
        () => hooks.useReceivedEvents({ source: "code", connectionId: "" }),
        // @ts-expect-error Customers connect that one, so the call needs a connection.
        async () => sourced.api.webhooks.receive({ source: "stores", id: "1", type: "t", payload: {} }),
        // @ts-expect-error This app has nothing to connect.
        async () => plain.api.webhooks.createConnection({ source: "stores" }),
        // @ts-expect-error There's no such source.
        () => hooks.useReceivedEvents({ source: "stripe" }),
        // @ts-expect-error A list is of one source.
        () => hooks.useReceivedEvents({}),
        // @ts-expect-error There's no such status.
        () => hooks.useReceivedEvents({ source: "code", status: ["delivered"] }),
        // @ts-expect-error A list doesn't have what was sent.
        () => receivedEvents[0]!.payload,
        // @ts-expect-error There's no such source.
        async () => sourced.api.webhooks.getSource({ source: "stripe" }),
        // @ts-expect-error This app has no sources.
        async () => plain.api.webhooks.getSource({ source: "stripe" })
      ]
    }
    // Code that doesn't know the app takes any name.
    const useAny = () => createWebhooksRepository().views.useReceivedEvents({ source: "anything" })
    expect([usePage, useAny]).toHaveLength(2)
  })

  it("know what its sources hand on, and nothing of what they don't", () => {
    type Chosen = Exclude<WebhookEventType<typeof sourced>, "invoice.paid" | "*">
    expectTypeOf<Exclude<Chosen, `billing.${string}`>>().toEqualTypeOf<
      "shops.orders.create" | "shops.app.uninstalled" | "stores.orders.paid"
    >()
    expectTypeOf<Extract<Chosen, `code.${string}`>>().toBeNever()
    type Billed = Extract<WebhookEventOf<typeof sourced>, { type: `billing.${string}` }>
    expectTypeOf<Billed["data"]>().toEqualTypeOf<StripeEvent>()
    type Ordered = Extract<WebhookEventOf<typeof sourced>, { type: "shops.orders.create" }>
    expectTypeOf<Ordered["data"]>().toEqualTypeOf<JsonValue>()
    // They aren't the feature's own events, so nothing in the app waits for one that never comes.
    expectTypeOf<keyof typeof withSources.events>().toEqualTypeOf<keyof WebhooksEvents>()
  })

  it("refuse a source that can't work", () => {
    const handle = () => undefined
    const wrong = [
      // @ts-expect-error Anybody could sign for it.
      () => stripe({ handle }),
      // @ts-expect-error It may not be there, and nobody would notice.
      () => stripe({ secret: process.env.STRIPE_SECRET, handle }),
      // @ts-expect-error That's no secret at all.
      () => stripe<StripeEvent>({ secret: [], handle }),
      // @ts-expect-error There's no such option.
      () => stripe({ secret: "s", handler: handle }),
      // @ts-expect-error It takes nothing.
      () => github({ secret: "s", events: [], handle }),
      // @ts-expect-error Each connection has a secret of its own.
      () => github({ secret: "s", connections: true, handle }),
      // @ts-expect-error A connection says whose it is.
      () => stripe<StripeEvent>({ connections: true, getOrgId: () => null, handle }),
      // @ts-expect-error Only connections have a limit.
      () => stripe<StripeEvent>({ secret: "s", maxPerHour: 5, handle })
    ]
    expect(wrong).toHaveLength(8)
  })

  it("fit a client, which has none of the calls that are for the server", () => {
    const client = createBetterAppsClient<typeof typed>({ http: { comments: commentsHttp, webhooks: webhooksHttp } })
    type Listed = Awaited<ReturnType<typeof client.webhooks.list>>["destinations"][number]
    expectTypeOf<Listed["createdAt"]>().toEqualTypeOf<string>()
    expectTypeOf<Listed["metadata"]>().toEqualTypeOf<{
      formId: string
      version: number
      tags?: string[] | undefined
    } | null>()
    type Logged = Awaited<ReturnType<typeof client.webhooks.getDelivery>>["delivery"]
    expectTypeOf<Logged["event"]["timestamp"]>().toEqualTypeOf<string>()
    expectTypeOf<Logged["payload"]["isTest"]>().toEqualTypeOf<boolean>()
    expectTypeOf(client.webhooks).not.toHaveProperty("removeOrganization")
    expectTypeOf(client.webhooks).not.toHaveProperty("receive")
    // @ts-expect-error A client needs the addresses of webhooks.
    const wrong = () => createBetterAppsClient<typeof typed>({ http: { comments: commentsHttp } })
    expect(wrong).toBeTypeOf("function")
  })

  it("are plain for code that doesn't know the app", () => {
    type Api = WebhooksFeature
    const features = [
      webhooks({ encryptionKey }) as WebhooksFeature,
      webhooks({ encryptionKey, transform: () => 1 }) as WebhooksFeature,
      webhooks({ encryptionKey, sources: { code: github({ secret: "s", handle: () => 1 }) } }) as WebhooksFeature
    ]
    expect(features).toHaveLength(3)
    expectTypeOf<Api["id"]>().toEqualTypeOf<"webhooks">()
    expectTypeOf<WebhookDestination["metadata"]>().toEqualTypeOf<Record<string, unknown> | null>()
    expectTypeOf<EventTypeExample["example"]>().toEqualTypeOf<unknown>()
  })
})
