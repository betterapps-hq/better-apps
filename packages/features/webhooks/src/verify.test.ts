import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { createSecret, sign } from "./signature.js"
import { verifyWebhook, WebhookVerificationError } from "./verify.js"

// The example that Standard Webhooks publishes with its libraries.
const published = {
  secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: "1614265330",
  body: '{"test": 2432232314}',
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE="
}

const now = new Date(Number(published.timestamp) * 1000)

function request({
  id = published.id,
  timestamp = published.timestamp,
  body = published.body,
  signature = published.signature
}: { id?: string; timestamp?: string; body?: string | Uint8Array<ArrayBuffer>; signature?: string } = {}) {
  const headers = { "Webhook-Id": id, "Webhook-Timestamp": timestamp, "Webhook-Signature": signature }
  return new Request("https://receiver.example.com/", {
    method: "POST",
    body,
    headers: Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== ""))
  })
}

const stopAt = (date: Date) => vi.useFakeTimers({ now: date, toFake: ["Date"] })
const codeOf = async (work: Promise<unknown>) =>
  work.then(
    () => "accepted",
    (error: unknown) => (error instanceof WebhookVerificationError ? error.code : String(error))
  )

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("signing", () => {
  it("gives the signature that Standard Webhooks publishes", async () => {
    expect(await sign([published.secret], published)).toBe(published.signature)
  })

  it("gives one signature for each secret", async () => {
    const other = createSecret()
    const [first, second, ...rest] = (await sign([published.secret, other], published)).split(" ")
    expect(first).toBe(published.signature)
    expect(second).toBe(await sign([other], published))
    expect(rest).toEqual([])
  })

  it("makes secrets of 32 random bytes", () => {
    const secrets = Array.from({ length: 20 }, createSecret)
    expect(new Set(secrets).size).toBe(20)
    for (const secret of secrets) {
      expect(secret).toMatch(/^whsec_/)
      expect(atob(secret.slice("whsec_".length))).toHaveLength(32)
    }
  })
})

describe("verifyWebhook", () => {
  it("returns the event of a request that was signed with the secret", async () => {
    stopAt(now)
    expect(await verifyWebhook(request(), published.secret)).toEqual({ test: 2_432_232_314 })
  })

  it.each([
    ["another body", { body: '{"test": 2432232315}' }],
    ["another id", { id: "msg_other" }],
    ["another time", { timestamp: String(Number(published.timestamp) + 1) }],
    ["a signature of another version", { signature: published.signature.replace("v1", "v1a") }],
    ["half a signature", { signature: published.signature.slice(0, 20) }],
    ["a signature that isn't base64", { signature: "v1,***" }],
    ["an empty signature", { signature: "v1," }]
  ])("refuses %s", async (_what, changes) => {
    stopAt(now)
    expect(await codeOf(verifyWebhook(request(changes), published.secret))).toBe("WRONG_SIGNATURE")
  })

  it("refuses a longer signature that starts with the right one", async () => {
    stopAt(now)
    const bytes = atob(published.signature.slice(3))
    const signature = `v1,${btoa(`${bytes}\0`)}`
    expect(await codeOf(verifyWebhook(request({ signature }), published.secret))).toBe("WRONG_SIGNATURE")
  })

  it("refuses another secret", async () => {
    stopAt(now)
    expect(await codeOf(verifyWebhook(request(), createSecret()))).toBe("WRONG_SIGNATURE")
  })

  it.each([{ id: "" }, { timestamp: "" }, { signature: "" }])(
    "refuses a request without a header: %o",
    async (missing) => {
      stopAt(now)
      expect(await codeOf(verifyWebhook(request(missing), published.secret))).toBe("MISSING_HEADERS")
    }
  )

  it("refuses one that was signed too long ago, or is from the future", async () => {
    const check = async (seconds: number, options = {}) => {
      stopAt(new Date(now.getTime() + seconds * 1000))
      return codeOf(verifyWebhook(request(), published.secret, options))
    }
    expect(await check(300)).toBe("accepted")
    expect(await check(301)).toBe("TOO_OLD")
    expect(await check(-301)).toBe("TOO_OLD")
    expect(await check(3000, { toleranceSeconds: 3600 })).toBe("accepted")
    expect(await check(11, { toleranceSeconds: 10 })).toBe("TOO_OLD")
  })

  it("refuses a time that isn't a number, although it's signed", async () => {
    stopAt(now)
    const timestamp = "yesterday"
    const signature = await sign([published.secret], { ...published, timestamp })
    expect(await codeOf(verifyWebhook(request({ timestamp, signature }), published.secret))).toBe("TOO_OLD")
  })

  it("takes any of several secrets, and any of several signatures", async () => {
    stopAt(now)
    const other = createSecret()
    expect(await codeOf(verifyWebhook(request(), [other, published.secret]))).toBe("accepted")
    const signature = `${await sign([other], published)} ${published.signature}`
    expect(await codeOf(verifyWebhook(request({ signature }), published.secret))).toBe("accepted")
  })

  it("isn't confused by a setting that's still empty", async () => {
    stopAt(now)
    expect(await codeOf(verifyWebhook(request(), ["", published.secret]))).toBe("accepted")
    expect(await codeOf(verifyWebhook(request(), ["whsec_short", published.secret]))).toBe("accepted")
  })

  it.each([[""], ["whsec_"], ["whsec_c2hvcnQ="], ["not a secret"], [["", "whsec_"]], [[]]])(
    "says so when there's no secret at all: %o",
    async (secret) => {
      stopAt(now)
      expect(await codeOf(verifyWebhook(request(), secret))).toBe(
        "Error: None of these is a webhook secret. One starts with whsec_."
      )
    }
  )

  it("does no more work for a header full of signatures", async () => {
    stopAt(now)
    const hash = vi.spyOn(crypto.subtle, "sign")
    const signature = Array.from({ length: 500 }, () => `v1,${btoa(crypto.randomUUID())}`).join(" ")
    expect(await codeOf(verifyWebhook(request({ signature }), published.secret))).toBe("WRONG_SIGNATURE")
    expect(hash).toHaveBeenCalledTimes(1)
  })

  it("checks the bytes as they came, before it reads them", async () => {
    stopAt(now)
    // Not UTF-8, so reading it as text first would change it.
    const body = new Uint8Array([0x22, 0xff, 0x22])
    const signature = await sign([published.secret], { ...published, body })
    expect(await verifyWebhook(request({ body, signature }), published.secret)).toBe("\ufffd")
  })
})
