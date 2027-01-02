import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { encryptionKey } from "../test/app"
import { webhooks, type WebhooksOptions } from "./index"
import { stripe, type SourceOptions } from "./sources"

/** What a service of the app's own takes. */
type OwnOptions = Extract<SourceOptions, { secret: unknown }>

const start = (options: Partial<WebhooksOptions>) => webhooks({ encryptionKey, ...options })

describe("an app that starts with webhooks", () => {
  it("needs a key that nobody can guess", () => {
    expect(() => webhooks({ encryptionKey: "" })).toThrow("`encryptionKey` of at least 32 characters")
    expect(() =>
      webhooks().bind(
        {
          binding: () => undefined,
          plan: () => {
            throw new Error("unexpected plan")
          },
          name: "Test",
          databases: { defaultEngine: "unused", engines: {} }
        },
        "test"
      )
    ).toThrow("Set the webhook encryption key")
    expect(() => start({ encryptionKey: "secret" })).toThrow("`encryptionKey` of at least 32 characters")
    expect(() => start({ encryptionKey: [encryptionKey, "secret"] })).toThrow(
      "`encryptionKey` of at least 32 characters"
    )
  })

  it.each([
    ["timeoutSeconds", 0],
    ["timeoutSeconds", 1.5],
    ["timeoutSeconds", 301],
    ["retentionDays", 0],
    ["maxPerOrg", 0],
    ["maxPerOrg", Number.NaN],
    ["maxConcurrentSends", 0],
    ["pauseAfterDays", 0],
    ["pauseAfterDays", -1],
    ["pauseAfterDays", Number.NaN],
    ["retryDelays", [30, -1]],
    ["retryDelays", [Number.NaN]]
  ] as const)("can't have %s: %o", (name, value) => {
    expect(() => start({ [name]: value })).toThrow(`The webhooks option \`${name}\``)
  })

  it("can't delete events while they still wait", () => {
    const tooShort = "`retentionDays` has to be longer"
    expect(() => start({ retentionDays: 2 })).toThrow(tooShort)
    expect(() => start({ retentionDays: 3, pauseAfterDays: 4, retryDelays: [30] })).toThrow(tooShort)
    expect(() => start({ retentionDays: 1, pauseAfterDays: 1 })).toThrow(tooShort)
    // A wait can be up to a tenth longer than it says.
    expect(() => start({ retentionDays: 1, pauseAfterDays: false, retryDelays: [86_400] })).toThrow(tooShort)
    start({ retentionDays: 2, pauseAfterDays: false, retryDelays: [86_400] })
    start({ retentionDays: 1, pauseAfterDays: 1, retryDelays: [30] })
    start({ retentionDays: 1, pauseAfterDays: false, retryDelays: [] })
    start({ retentionDays: 4 })
  })

  it("doesn't show its key or a source's secret to other code", () => {
    const secret = "whsec_only_the_server_knows"
    const feature = webhooks({
      encryptionKey,
      metadata: z.object({}),
      sources: { stripe: stripe({ secret, handle: () => undefined }) }
    })
    expect(feature.options).toMatchObject({ sources: { stripe: { type: "stripe", hasConnections: false } } })
    expect(Object.keys(feature.options)).toEqual(["metadata", "transform", "sources"])
    expect(JSON.stringify(feature)).not.toContain(encryptionKey)
    expect(JSON.stringify(feature)).not.toContain(secret)
  })
})

describe("an app that starts with sources", () => {
  const handle = () => undefined
  const withSource = (options: Partial<OwnOptions>, name = "billing") =>
    start({ sources: { [name]: stripe({ secret: "whsec_1", ...options }) } })
  const forwarded = { forward: true, events: ["invoice.paid"], getOrgId: () => null } as const

  it.each([
    ["does nothing with what it gets", {}, "needs `handle` or `forward`"],
    ["takes nothing", { handle, events: [] as never }, "has an empty list of `events`"],
    ["hands on everything", { ...forwarded, events: undefined }, "needs `events`"],
    ["hands on to nobody knows whom", { ...forwarded, getOrgId: undefined }, "needs `getOrgId`"],
    ["takes nothing that has a size", { handle, maxBodySize: 0 }, "has a `maxBodySize`"]
  ] satisfies [string, Partial<OwnOptions>, string][])("can't have one that %s", (_, options, message) => {
    expect(() => withSource(options)).toThrow(`The webhooks source "billing" ${message}`)
  })

  it.each([
    ["has a secret itself", { secret: "whsec_1" }, "has `connections`"],
    ["says whose everything is", { getOrgId: () => null }, "has `connections`"],
    ["takes nothing", { maxPerHour: 0 }, "has a `maxPerHour`"],
    ["takes half of something", { maxPerHour: 1.5 }, "has a `maxPerHour`"],
    ["hands on everything", { forward: true }, "needs `events`"]
  ])("can't have one that customers connect and that %s", (_, options, message) => {
    // JavaScript has no compiler that says so first.
    const wrong = { connections: true, handle, ...options } as { connections: true; handle: typeof handle }
    expect(() => start({ sources: { billing: stripe(wrong) } })).toThrow(`The webhooks source "billing" ${message}`)
  })

  it("can't have one whose name doesn't fit in an address", () => {
    for (const name of ["", "my-shop", "my shop", "2checkout", "a/b", "größe"]) {
      expect(() => withSource({ handle }, name)).toThrow("needs a name of letters and digits")
    }
    withSource({ handle }, "shop2")
  })

  it("can't hand on something that looks like webhooks' own", () => {
    for (const name of ["webhook", "destination", "connection", "delivery", "secret", "receivedEvent"]) {
      expect(() => withSource(forwarded, name)).toThrow("needs another name to have `forward`")
      withSource({ handle }, name)
    }
  })

  it("keeps what comes in for longer than its tries take", () => {
    const sources = { billing: stripe({ secret: "whsec_1", handle }) }
    const short = { retentionDays: 3, retryDelays: [30], pauseAfterDays: 1 }
    expect(() => start({ ...short, sources })).toThrow("`retentionDays` is at least 4 with `sources`")
    start({ ...short, retentionDays: 4, sources })
    start(short)
  })

  it("can't have a path that isn't one", () => {
    for (const path of ["", "/", "/api//webhooks", "/api/:id", "https://app.test/api"]) {
      expect(() => start({ path })).toThrow("The webhooks option `path`")
    }
  })
})
