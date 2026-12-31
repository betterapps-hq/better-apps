import { recordTelemetry } from "@better-apps/testing/telemetry"
import { describe, expect, it } from "vite-plus/test"
import { add, minutes, receiver, setup, stopTheClock, travel } from "../test/app.js"
import { messagesOf, queueUrl, testQueue } from "../test/queues.js"
import { QueueSetupError } from "./index.js"

stopTheClock()

const token = "a token that nobody may see"

function record() {
  const { telemetry, spans } = recordTelemetry()
  const sends = () =>
    spans.filter(({ name }) => name === "webhooks.send").map(({ attributes, isFailed }) => ({ attributes, isFailed }))
  return { telemetry, spans, sends }
}

function open() {
  const recorded = record()
  return { ...recorded, t: setup({}, { telemetry: recorded.telemetry }) }
}

/** An app with a queue that takes several events in a call. */
async function openQueue(changes: Parameters<typeof testQueue>[0] = {}) {
  const recorded = record()
  const t = setup({ queues: [testQueue(changes)] }, { telemetry: recorded.telemetry })
  const { destination } = await t.api.create(
    { queue: { type: "testQueue", name: "bookings", token }, events: ["*"] },
    t.as("alex")
  )
  return { ...recorded, t, destination }
}

const toUrl = { "better_apps.feature": "webhooks", "better_apps.destination_type": "url" }
const toQueue = { "better_apps.feature": "webhooks", "better_apps.destination_type": "testQueue" }

describe("each request to an address", () => {
  it("is recorded with the status it got, right away and from the scheduled job", async () => {
    const { t, sends } = open()
    await add(t)
    t.receivers.set(receiver, 503)
    await t.pay()
    t.receivers.set(receiver, 202)
    travel(minutes(1))
    await t.run()
    expect(sends()).toEqual([
      { attributes: { ...toUrl, "http.response.status_code": 503, "error.type": "503" }, isFailed: true },
      { attributes: { ...toUrl, "http.response.status_code": 202 }, isFailed: false }
    ])
  })

  it("is recorded with why there was no answer", async () => {
    const { t, sends } = open()
    await add(t)
    t.receivers.set(receiver, "timeout")
    await t.pay()
    expect(sends()).toEqual([{ attributes: { ...toUrl, "error.type": "TIMEOUT" }, isFailed: true }])
  })

  it("is recorded when somebody asks for it: a test, and sending something again", async () => {
    const { t, sends } = open()
    const { destination } = await add(t)
    const { delivery } = await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    await t.api.resend({ deliveryId: delivery.id }, t.as("alex"))
    expect(sends()).toEqual([
      { attributes: { ...toUrl, "http.response.status_code": 200 }, isFailed: false },
      { attributes: { ...toUrl, "http.response.status_code": 200 }, isFailed: false }
    ])
  })

  it("isn't recorded when none was made", async () => {
    const { t, sends } = open()
    await add(t)
    await t.db.deleteMany({ model: "webhooks.secret", where: [] })
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(sends()).toEqual([])
  })
})

describe("each call to a queue", () => {
  it("is recorded once for all of its events", async () => {
    const { t, sends } = await openQueue()
    for (const id of ["one", "two", "three"]) {
      await t.app.emit("invoice.paid", { invoice: { id, orgId: "acme", paidAt: new Date() } })
    }
    travel(minutes(1))
    await t.run()
    expect(t.receivers.requests.map((request) => messagesOf(request).length)).toEqual([3])
    expect(sends()).toEqual([{ attributes: { ...toQueue, "http.response.status_code": 200 }, isFailed: false }])
  })

  it("has failed when the queue refused one of them", async () => {
    const { t, sends } = await openQueue({
      send: async (messages) =>
        messages.map((_, index) => ({ statusCode: index === 1 ? 413 : 200, body: "", retryAfter: null }))
    })
    for (const id of ["one", "two", "three"]) {
      await t.app.emit("invoice.paid", { invoice: { id, orgId: "acme", paidAt: new Date() } })
    }
    travel(minutes(1))
    await t.run()
    expect(sends()).toEqual([
      { attributes: { ...toQueue, "http.response.status_code": 413, "error.type": "413" }, isFailed: true }
    ])
  })

  it("has the error of an app that isn't set up to send there", async () => {
    const { t, sends, destination } = await openQueue({
      send: async () => {
        throw new QueueSetupError(`The key of ${token} is missing.`)
      }
    })
    await t.api.sendTest({ destinationId: destination.id }, t.as("alex")).catch(() => undefined)
    expect(sends()).toEqual([{ attributes: { ...toQueue, "error.type": "QueueSetupError" }, isFailed: true }])
  })
})

describe("what's recorded", () => {
  it("never says where something went, what was in it or who it was for", async () => {
    const { t, spans, destination } = await openQueue()
    const { secret } = await t.api.create({ url: receiver, events: ["*"] }, t.as("alex"))
    t.receivers.set(receiver, () => ({ statusCode: 500, body: "No room for Kim Vale." }))
    t.receivers.set(queueUrl("bookings"), "unreachable")
    const { id } = await t.pay({ id: "invoice-of-kim" })
    travel(minutes(5))
    await t.run()
    expect(spans.filter(({ isFailed }) => isFailed).length).toBeGreaterThan(1)
    const everything = JSON.stringify(spans)
    for (const secrets of [
      id,
      "acme",
      "alex",
      "Kim",
      "4242",
      token,
      secret!.value,
      destination.id,
      receiver,
      new URL(receiver).hostname,
      "queues.example.com",
      "bookings"
    ]) {
      expect(everything).not.toContain(secrets)
    }
  })
})
