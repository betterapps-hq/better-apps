import { describe, expect, it } from "vite-plus/test"
import { add, minutes, receiver, setup, start, stopTheClock, travel } from "../test/app.js"
import { verifyWebhook } from "./verify.js"

stopTheClock()

describe("an event that somebody chose", () => {
  it("is sent right away, signed, with what the spec says", async () => {
    const t = setup()
    const { secret } = await add(t)
    const invoice = await t.pay()

    expect(t.receivers.requests).toHaveLength(1)
    const [request] = t.receivers.requests
    expect(request).toMatchObject({ url: receiver, timeoutMs: 15_000, maxAnswerBytes: 1024 })
    const [event] = await t.eventRows()
    expect(request!.body).toBe(
      JSON.stringify({
        id: event!.id,
        type: "invoice.paid",
        timestamp: start,
        orgId: "acme",
        author: null,
        isTest: false,
        data: { invoice }
      })
    )
    expect(request!.headers).toEqual({
      "Content-Type": "application/json",
      "User-Agent": "BetterApps-Webhooks",
      "Webhook-Id": event!.id,
      "Webhook-Timestamp": String(start.getTime() / 1000),
      "Webhook-Signature": expect.stringMatching(/^v1,[A-Za-z0-9+/]{43}=$/)
    })
    const { url, headers, body } = request!
    const verified = await verifyWebhook(new Request(url, { method: "POST", headers, body }), secret.value)
    expect(verified.id).toBe(event!.id)

    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 1, nextAttemptTime: null }])
    expect(await t.attemptRows()).toMatchObject([{ statusCode: 200, error: null, responseBody: null }])
    expect(t.errors).toEqual([])
  })

  it("is tried again later, with the same id and a new signature", async () => {
    const t = setup()
    await add(t)
    t.receivers.set(receiver, 503)
    await t.pay()
    expect(await t.deliveryRows()).toMatchObject([{ status: "pending", attemptCount: 1 }])

    t.receivers.set(receiver, 200)
    travel(minutes(1))
    await t.run()
    const [first, second] = t.receivers.requests
    expect(second!.body).toBe(first!.body)
    expect(second!.headers["Webhook-Id"]).toBe(first!.headers["Webhook-Id"])
    expect(second!.headers["Webhook-Signature"]).not.toBe(first!.headers["Webhook-Signature"])
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", attemptCount: 2 }])
    expect(t.errors).toEqual([])
  })
})
