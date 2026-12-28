import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { encryptionKey } from "../test/app.js"
import { webhooks, type WebhooksOptions } from "./index.js"
import { stripe } from "./sources.js"

const start = (options: Partial<WebhooksOptions>) => webhooks({ encryptionKey, ...options })

describe("an app that starts with webhooks", () => {
  it("needs a key that nobody can guess", () => {
    expect(() => webhooks({} as WebhooksOptions)).toThrow("`encryptionKey` of at least 32 characters")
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
    expect(feature.options).toMatchObject({ sources: { stripe: { type: "stripe" } } })
    expect(Object.keys(feature.options)).toEqual(["metadata", "transform", "sources"])
    expect(JSON.stringify(feature)).not.toContain(encryptionKey)
    expect(JSON.stringify(feature)).not.toContain(secret)
  })
})
