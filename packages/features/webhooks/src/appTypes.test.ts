import { comments } from "@better-apps/comments"
import { commentsHttp } from "@better-apps/comments/http"
import { testDatabase, testIdentity } from "@better-apps/testing"
import { createBetterApps, defineEvent } from "better-apps"
import { createBetterAppsClient } from "better-apps/client"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { webhooksHttp } from "./http.js"
import {
  webhooks,
  type EventTypeExample,
  type WebhookDestination,
  type WebhookEventOf,
  type WebhookEventType,
  type WebhooksFeature
} from "./index.js"
import { createWebhookHooks } from "./react.js"
import { verifyWebhook } from "./verify.js"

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
      // @ts-expect-error It needs a key.
      () => webhooks({})
    ]
    expect(wrong).toHaveLength(7)
    expectTypeOf<Awaited<ReturnType<typeof plain.api.webhooks.get>>["destination"]["metadata"]>().toEqualTypeOf<null>()
  })

  it("are in the hooks too", () => {
    const hooks = createWebhookHooks<typeof plain>()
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
        // @ts-expect-error A list is of one destination.
        () => hooks.useWebhookDeliveries({}),
        // @ts-expect-error There's no such event.
        () => hooks.useWebhookEventType("comment.create")
      ]
    }
    const formHooks = createWebhookHooks<typeof typed>()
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
      const { create } = createWebhookHooks().useWebhookDestinations()
      return async () => create({ url: "", events: ["anything"], metadata: { any: 1 } })
    }
    expect([usePage, useForms, useAny]).toHaveLength(3)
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
    // @ts-expect-error A client needs the addresses of webhooks.
    const wrong = () => createBetterAppsClient<typeof typed>({ http: { comments: commentsHttp } })
    expect(wrong).toBeTypeOf("function")
  })

  it("are plain for code that doesn't know the app", () => {
    type Api = WebhooksFeature
    const features = [
      webhooks({ encryptionKey }) as WebhooksFeature,
      webhooks({ encryptionKey, transform: () => 1 }) as WebhooksFeature
    ]
    expect(features).toHaveLength(2)
    expectTypeOf<Api["id"]>().toEqualTypeOf<"webhooks">()
    expectTypeOf<WebhookDestination["metadata"]>().toEqualTypeOf<Record<string, unknown> | null>()
    expectTypeOf<EventTypeExample["example"]>().toEqualTypeOf<unknown>()
  })
})
