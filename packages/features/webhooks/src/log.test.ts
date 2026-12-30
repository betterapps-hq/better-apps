import { describe, expect, it, vi } from "vite-plus/test"
import {
  add,
  encryptionKey,
  hours,
  minutes,
  receiver,
  setup,
  start,
  stopTheClock,
  travel,
  type TestApp,
  type UserId
} from "../test/app.js"
import { codeOf, refusal } from "../test/errors.js"
import { createLatch } from "../test/receivers.js"
import { verifyWebhook } from "./verify.js"

stopTheClock()

const unknownId = "0b8f6d0e-3c1a-4a57-8d0e-6a1c5b7f2e90"

/** The newest delivery to a destination. */
async function newest(t: Pick<TestApp, "as"> & { api: Pick<TestApp["api"], "listDeliveries"> }, destinationId: string) {
  const { deliveries } = await t.api.listDeliveries({ destinationId, limit: 1 }, t.as("alex"))
  return deliveries[0]!
}
const only = async (t: TestApp) => (await t.destinationRows())[0]!

describe("listDeliveries", () => {
  it("gives each delivery once, a page at a time, the newest or the oldest first", async () => {
    const t = setup()
    const { destination } = await add(t)
    for (let index = 0; index < 10; index += 1) {
      // Three at a time share a moment, so only their ids tell them apart.
      travel(index % 3 === 0 ? 1000 : 0)
      await t.pay()
    }
    const ids = (await t.deliveryRows()).map(({ id }) => id)
    for (const direction of [undefined, "asc"] as const) {
      const seen: { id: string; createdAt: Date }[] = []
      let cursor: string | undefined
      do {
        const input = { destinationId: destination.id, direction, limit: 4, cursor }
        const page = await t.api.listDeliveries(input, t.as("alex"))
        expect(page.deliveries.length).toBeLessThanOrEqual(4)
        seen.push(...page.deliveries)
        cursor = page.cursor ?? undefined
      } while (cursor !== undefined)
      expect(seen.map(({ id }) => id).sort()).toEqual([...ids].sort())
      const times = seen.map(({ createdAt }) => createdAt.getTime())
      expect(times).toEqual([...times].sort((one, other) => (direction === "asc" ? one - other : other - one)))
    }
    const wrong = t.api.listDeliveries({ destinationId: destination.id, cursor: "nonsense" }, t.as("alex"))
    expect(await refusal(wrong)).toMatchObject({ code: "INVALID_INPUT", paths: [["cursor"]] })
  })

  it("gives a page of 100, which is more than D1 takes as separate values", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    const [event] = await t.eventRows()
    const [delivery] = await t.deliveryRows()
    const [attempt] = await t.attemptRows()
    const made = Array.from({ length: 100 }, () => ({ event: crypto.randomUUID(), delivery: crypto.randomUUID() }))
    await t.db.createMany({ model: "webhooks.event", data: made.map((ids) => ({ ...event, id: ids.event })) })
    await t.db.createMany({
      model: "webhooks.delivery",
      data: made.map((ids) => ({ ...delivery, id: ids.delivery, eventId: ids.event }))
    })
    await t.db.createMany({
      model: "webhooks.attempt",
      data: made.map((ids) => ({ ...attempt, id: crypto.randomUUID(), deliveryId: ids.delivery }))
    })
    const page = await t.api.listDeliveries({ destinationId: destination.id, limit: 100 }, t.as("alex"))
    expect(page.deliveries).toHaveLength(100)
    expect(page.deliveries.every(({ lastAttempt }) => lastAttempt?.statusCode === 200)).toBe(true)
    const rest = await t.api.listDeliveries({ destinationId: destination.id, cursor: page.cursor! }, t.as("alex"))
    expect(rest).toMatchObject({ deliveries: [{ status: "delivered" }], cursor: null })
  })

  it("says what was sent, and how the last try went", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    const { id } = await t.pay()
    travel(30_000)
    t.receivers.set(receiver, () => {
      travel(40)
      return { statusCode: 503, body: "Try later" }
    })
    await t.run()
    const [event] = await t.eventRows()
    expect(await newest(t, destination.id)).toEqual({
      id: (await t.deliveryRows())[0]!.id,
      destinationId: destination.id,
      event: {
        id: event!.id,
        type: "invoice.paid",
        timestamp: start,
        isTest: false,
        subjects: [{ subjectType: "invoice", subjectId: "invoice_1" }]
      },
      status: "pending",
      attemptCount: 2,
      nextAttemptTime: (await t.deliveryRows())[0]!.nextAttemptTime,
      lastAttempt: {
        status: "failed",
        startTime: new Date(start.getTime() + 30_000),
        durationMs: 40,
        statusCode: 503,
        error: null
      },
      createdAt: start
    })
    expect(id).toBe("invoice_1")
  })

  it("finds some by their status and when they were made, also over HTTP", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    travel(hours(1))
    t.receivers.set(receiver, 500)
    await t.pay()
    travel(hours(1))
    const last = await t.api.listDeliveries({ destinationId: destination.id }, t.as("alex"))
    const [refused, arrived] = last.deliveries.map((delivery) => delivery.id)
    const find = async (input: object) =>
      (await t.api.listDeliveries({ destinationId: destination.id, ...input }, t.as("alex"))).deliveries.map(
        (delivery) => delivery.id
      )
    const middle = new Date(start.getTime() + hours(1))
    expect(await find({ status: ["pending"] })).toEqual([refused])
    expect(await find({ status: ["delivered", "failed"] })).toEqual([arrived])
    expect(await find({ status: ["delivered", "pending"] })).toEqual([refused, arrived])
    // The first moment is in it, and the last isn't.
    expect(await find({ from: middle })).toEqual([refused])
    expect(await find({ to: middle })).toEqual([arrived])
    expect(await find({ from: start, to: middle, status: ["pending"] })).toEqual([])
    const query = `status=pending&status=failed&from=${encodeURIComponent(start.toISOString())}&limit=5`
    const response = await t.fetch("GET", `/destinations/${destination.id}/deliveries?${query}`, { userId: "alex" })
    expect(await response.json()).toMatchObject({ deliveries: [{ id: refused, status: "pending" }], cursor: null })
    const wrong = await t.fetch("GET", `/destinations/${destination.id}/deliveries?from=yesterday`, { userId: "alex" })
    expect(wrong.status).toBe(400)
  })

  it("plans no next try while the destination is off, or is down and being waited for", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, "unreachable")
    await t.pay()
    const next = async () => (await newest(t, destination.id)).nextAttemptTime
    const set = async (status: "paused" | "enabled") =>
      t.api.update({ destinationId: destination.id, status }, t.as("alex"))
    expect(await next()).toEqual(new Date(start.getTime() + 30_000))
    await set("paused")
    expect(await next()).toBeNull()
    await set("enabled")
    expect(await next()).toEqual(new Date())
    await t.run()
    expect(await next()).toEqual(new Date(start.getTime() + 30_000))
    travel(minutes(5))
    expect(await next()).toBeNull()
  })
})

describe("getDelivery", () => {
  it("has the body that was sent", async () => {
    const t = setup({ transform: ({ event }) => ({ kind: event.type, at: event.createdAt }) })
    const { destination } = await add(t)
    await t.pay()
    const { id } = await newest(t, destination.id)
    const { delivery } = await t.api.getDelivery({ deliveryId: id }, t.as("alex"))
    expect(delivery.payload).toEqual(t.receivers.requests[0]!.event)
    expect(delivery.payload.data).toEqual({ kind: "invoice.paid", at: start.toISOString() })
    expect({ ...delivery, payload: undefined }).toEqual({ ...(await newest(t, destination.id)), payload: undefined })
  })
})

describe("the attempts of a delivery", () => {
  it("are listed with what came back, the newest first", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, () => ({ statusCode: 500, body: "Broken" }))
    await t.pay()
    travel(30_000)
    t.receivers.set(receiver, "timeout")
    await t.run()
    travel(minutes(5))
    t.receivers.set(receiver, 204)
    await t.run()
    const { id: deliveryId } = await newest(t, destination.id)
    const { attempts, cursor } = await t.api.listAttempts({ deliveryId, limit: 2 }, t.as("alex"))
    expect(attempts).toMatchObject([
      { status: "delivered", statusCode: 204, error: null, responseBody: null, isManual: false },
      { status: "failed", statusCode: null, error: "TIMEOUT", responseBody: null }
    ])
    const rest = await t.api.listAttempts({ deliveryId, limit: 2, cursor: cursor! }, t.as("alex"))
    expect(rest).toEqual({
      attempts: [
        {
          id: expect.any(String),
          deliveryId,
          status: "failed",
          isManual: false,
          startTime: start,
          durationMs: 0,
          statusCode: 500,
          error: null,
          responseBody: "Broken"
        }
      ],
      cursor: null
    })
    const [first] = rest.attempts
    expect(await t.api.getAttempt({ deliveryId, attemptId: first!.id }, t.as("alex"))).toEqual({ attempt: first })
    const oldest = await t.api.listAttempts({ deliveryId, direction: "asc", limit: 1 }, t.as("alex"))
    expect(oldest.attempts).toEqual([first])
    // An attempt is only found below its own delivery.
    await t.pay()
    const other = await newest(t, destination.id)
    expect(await codeOf(t.api.getAttempt({ deliveryId: other.id, attemptId: first!.id }, t.as("alex")))).toBe(
      "NOT_FOUND"
    )
  })
})

describe("sendTest", () => {
  it("sends an empty event that says it's a test, and waits for the answer", async () => {
    const t = setup()
    const { destination, secret } = await add(t, { events: ["invoice.paid"] })
    t.receivers.set(receiver, () => {
      travel(80)
      return { statusCode: 200, body: "Got it" }
    })
    const { delivery, attempt } = await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    const [request] = t.receivers.requests
    const event = await verifyWebhook(
      new Request(receiver, { method: "POST", headers: request!.headers, body: request!.body }),
      secret.value
    )
    expect(event).toEqual({
      id: delivery.event.id,
      type: "webhook.test",
      timestamp: start.toISOString(),
      orgId: "acme",
      author: { type: "user", userId: "alex" },
      isTest: true,
      data: {}
    })
    expect(delivery).toMatchObject({ status: "delivered", nextAttemptTime: null, createdAt: start })
    expect(attempt).toMatchObject({ status: "delivered", isManual: true, durationMs: 80, responseBody: "Got it" })
    // It's in the log like any other, and it's over.
    expect(await newest(t, destination.id)).toEqual(delivery)
    expect(await t.api.getAttempt({ deliveryId: delivery.id, attemptId: attempt.id }, t.as("alex"))).toEqual({
      attempt
    })
    await t.runFor(minutes(5))
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("answers with where the result is", async () => {
    const t = setup()
    const { destination } = await add(t)
    const sent = await t.fetch("POST", `/destinations/${destination.id}/deliveries`, { body: {}, userId: "alex" })
    const { delivery, attempt } = (await sent.json()) as { delivery: { id: string }; attempt: { id: string } }
    expect(sent.status).toBe(201)
    expect(sent.headers.get("location")).toBe(`/api/apps/webhooks/deliveries/${delivery.id}`)
    const got = await t.fetch("GET", `/deliveries/${delivery.id}`, { userId: "alex" })
    expect(await got.json()).toMatchObject({ delivery })
    const again = await t.fetch("POST", `/deliveries/${delivery.id}/attempts`, { body: {}, userId: "alex" })
    expect(again.status).toBe(201)
    const place = again.headers.get("location")!
    expect(place).toMatch(new RegExp(`^/api/apps/webhooks/deliveries/${delivery.id}/attempts/`))
    const read = await t.fetch("GET", place.replace("/api/apps/webhooks", ""), { userId: "alex" })
    expect(await read.json()).toEqual({ attempt: ((await again.json()) as { attempt: unknown }).attempt })
    expect(attempt.id).not.toBe(place.split("/").at(-1))
  })

  it("sends an example of any event that has one, the way the app sends that event", async () => {
    const seen: unknown[] = []
    const t = setup({
      transform: ({ event }) => {
        seen.push({ id: event.id, orgId: event.orgId, type: event.type })
        return event.data
      }
    })
    const { destination } = await add(t, { events: ["invoice.sent"] })
    await t.api.sendTest({ destinationId: destination.id, type: "invoice.paid" }, t.as("alex"))
    const { event } = t.receivers.requests[0]!
    expect(event).toMatchObject({
      type: "invoice.paid",
      isTest: true,
      data: { invoice: { id: "invoice_1", orgId: "acme", paidAt: "2027-01-04T07:00:00.000Z" } }
    })
    expect(seen).toEqual([{ id: event.id, orgId: "acme", type: "invoice.paid" }])
    for (const type of ["invoice.sent", "invoice.lost", "report.made", "*"]) {
      const refused = await refusal(t.api.sendTest({ destinationId: destination.id, type }, t.as("alex")))
      expect(refused).toMatchObject({ code: "INVALID_INPUT", paths: [["type"]] })
    }
    expect(t.receivers.requests).toHaveLength(1)
  })

  it("is about whoever sends it, for a destination that hears from every organization", async () => {
    const t = setup()
    const { destination } = await t.api.create({ url: receiver, events: ["*"], allOrgs: true })
    await t.api.sendTest({ destinationId: destination.id })
    expect(t.receivers.requests[0]!.event).toMatchObject({ orgId: null, author: null, isTest: true })
  })

  it.each([[410], [500], ["unreachable"]] as const)("changes nothing when it's refused with %o", async (behavior) => {
    const t = setup()
    const { destination } = await add(t)
    const before = await only(t)
    t.receivers.set(receiver, behavior)
    travel(1000)
    const { delivery, attempt } = await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    expect(delivery).toMatchObject({ status: "failed", nextAttemptTime: null })
    expect(attempt).toMatchObject({ status: "failed", isManual: true })
    expect(await only(t)).toEqual(before)
    await t.runFor(minutes(3))
    expect(t.receivers.requests).toHaveLength(1)
    expect(t.events("delivery.failed")).toEqual([])
    expect(t.events("destination.disabled")).toEqual([])
  })

  it.each(["paused", "disabled"] as const)("works while the destination is %s, which it stays", async (status) => {
    const t = setup()
    const { destination } = await add(t)
    await t.api.update({ destinationId: destination.id, status }, t.as("alex"))
    const { delivery } = await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    expect(delivery.status).toBe("delivered")
    expect(await only(t)).toMatchObject({ status })
  })

  it("has what waits sent when a receiver that was down is back", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, "unreachable")
    for (let index = 0; index < 3; index += 1) {
      await t.pay()
    }
    await t.runFor(hours(2), minutes(5))
    t.receivers.set(receiver, 200)
    t.receivers.requests.length = 0
    await t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
    expect(await only(t)).toMatchObject({ failingSince: null, warnedAt: null })
    await t.run()
    expect(t.receivers.requests).toHaveLength(4)
    expect((await t.deliveryRows()).every((row) => row.status === "delivered")).toBe(true)
  })

  it("says so when the secret can't be read, and leaves nothing in the log", async () => {
    const earlier = setup()
    const { destination } = await add(earlier)
    await earlier.pay()
    const { id: deliveryId } = await newest(earlier, destination.id)
    const t = setup({ encryptionKey: `another ${encryptionKey}` }, { beside: earlier })
    const test = await refusal(t.api.sendTest({ destinationId: destination.id }, t.as("alex")))
    expect(test).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Make a new secret") })
    expect(await codeOf(t.api.resend({ deliveryId }, t.as("alex")))).toBe("CONFLICT")
    expect(t.receivers.requests).toEqual([])
    expect(await t.attemptRows()).toHaveLength(1)
    expect(await t.eventRows()).toHaveLength(1)
    // What it advises works.
    await t.api.rotateSecret({ destinationId: destination.id, keepPreviousHours: 0 }, t.as("alex"))
    expect((await t.api.resend({ deliveryId }, t.as("alex"))).attempt.status).toBe("delivered")
  })

  it.each([
    ["destination", "sendTest"],
    ["destination", "resend"],
    ["organization", "sendTest"],
    ["organization", "resend"]
  ] as const)("isn't there any more when somebody removes the %s meanwhile: %s", async (what, call) => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    const { id: deliveryId } = await newest(t, destination.id)
    const answer = createLatch()
    t.receivers.set(receiver, async () => answer.opened.then(() => 200))
    const sending = codeOf(
      call === "sendTest"
        ? t.api.sendTest({ destinationId: destination.id }, t.as("alex"))
        : t.api.resend({ deliveryId }, t.as("alex"))
    )
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(2), { timeout: 20_000 })
    const removeOrganization = async () => t.api.removeOrganization({ orgId: "acme" })
    // The first part of an organization leaves the destination's row and its log for the next ones.
    await (what === "destination"
      ? t.api.remove({ destinationId: destination.id }, t.as("alex"))
      : removeOrganization())
    answer.open()
    expect(await sending).toBe("NOT_FOUND")
    while (what === "organization" && !(await removeOrganization()).done) {
      // It goes a part at a time.
    }
    expect(await t.deliveryRows()).toEqual([])
    expect(t.errors).toEqual([])
  })
})

describe("a destination that's removed just before it's sent to", () => {
  it("isn't there, although its secret is gone too", async () => {
    let isRemoving = false
    const t = setup(
      {},
      {
        onQuery: async (method, [query]) => {
          if (isRemoving && method === "findMany" && (query as { model: string }).model === "webhooks.secret") {
            isRemoving = false
            await t.api.remove({ destinationId: (await only(t)).id }, t.as("alex"))
          }
        }
      }
    )
    const { destination } = await add(t)
    isRemoving = true
    expect(await codeOf(t.api.sendTest({ destinationId: destination.id }, t.as("alex")))).toBe("NOT_FOUND")
    expect(isRemoving).toBe(false)
    expect(t.receivers.requests).toEqual([])
  })
})

describe("resend", () => {
  it("delivers what had run out of tries", async () => {
    const t = setup({ retryDelays: [] })
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    const { id: deliveryId, status } = await newest(t, destination.id)
    expect(status).toBe("failed")
    travel(hours(1))
    t.receivers.set(receiver, 200)
    const { delivery, attempt } = await t.api.resend({ deliveryId }, t.as("alex"))
    expect(delivery).toMatchObject({
      id: deliveryId,
      status: "delivered",
      lastAttempt: { status: "delivered", statusCode: 200 }
    })
    expect(attempt).toMatchObject({ deliveryId, status: "delivered", isManual: true })
    // It's the same event, so a receiver that had it after all can tell.
    const [first, second] = t.receivers.requests
    expect(second!.body).toBe(first!.body)
    expect(second!.headers["Webhook-Id"]).toBe(first!.headers["Webhook-Id"])
    expect(second!.headers["Webhook-Timestamp"]).not.toBe(first!.headers["Webhook-Timestamp"])
    expect(await newest(t, destination.id)).toEqual(delivery)
  })

  it("leaves what's planned as it is when it's refused, and uses up no try", async () => {
    const t = setup()
    const { destination } = await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    const [before] = await t.deliveryRows()
    const about = await only(t)
    travel(1000)
    const { delivery, attempt } = await t.api.resend({ deliveryId: before!.id }, t.as("alex"))
    expect(attempt).toMatchObject({ status: "failed", statusCode: 500 })
    expect(delivery).toMatchObject({ status: "pending", nextAttemptTime: before!.nextAttemptTime })
    expect(delivery.lastAttempt?.startTime).toEqual(attempt.startTime)
    expect(await t.deliveryRows()).toEqual([before])
    expect(await only(t)).toEqual(about)
    expect(await newest(t, destination.id)).toEqual(delivery)
  })

  it("keeps what arrived delivered, also when it's refused now", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    const { id: deliveryId } = await newest(t, destination.id)
    t.receivers.set(receiver, 410)
    travel(1000)
    const { delivery } = await t.api.resend({ deliveryId }, t.as("alex"))
    expect(delivery).toMatchObject({ status: "delivered", lastAttempt: { status: "failed", statusCode: 410 } })
    expect(await only(t)).toMatchObject({ status: "enabled", failingSince: null })
  })

  it("arrives before a last try that's refused, and then nobody hears that it failed", async () => {
    const t = setup({ retryDelays: [] })
    await add(t)
    const answer = createLatch()
    t.receivers.set(receiver, async () => answer.opened.then(() => 500))
    const paying = t.pay()
    await vi.waitFor(() => expect(t.receivers.requests).toHaveLength(1), { timeout: 20_000 })
    const [row] = await t.deliveryRows()
    t.receivers.set(receiver, 200)
    await t.api.resend({ deliveryId: row!.id }, t.as("alex"))
    answer.open()
    await paying
    await t.run()
    expect(await t.deliveryRows()).toMatchObject([{ status: "delivered", nextAttemptTime: null }])
    expect(await t.attemptRows()).toHaveLength(2)
    expect(t.events("delivery.failed")).toEqual([])
    expect(await only(t)).toMatchObject({ failingSince: null })
  })

  it("doesn't make the destination look down when it's refused", async () => {
    // Paused after 20 seconds without anything accepted, once two events were refused.
    const t = setup({ pauseAfterDays: 20 / 86_400 })
    await add(t)
    t.receivers.set(receiver, 500)
    await t.pay()
    const [first] = await t.deliveryRows()
    await t.app.emit("invoice.paid", { invoice: { id: "later", orgId: "acme", paidAt: new Date() } })
    const second = (await t.deliveryRows()).find(({ id }) => id !== first!.id)!
    const later = new Date(Date.now() + hours(1))
    await t.db.updateMany({
      model: "webhooks.delivery",
      where: [{ field: "id", value: second.id }],
      update: { nextAttemptTime: later }
    })
    await t.api.resend({ deliveryId: second.id }, t.as("alex"))
    travel(30_000)
    await t.run()
    expect(t.receivers.requests).toHaveLength(3)
    expect(await only(t)).toMatchObject({ status: "enabled" })
  })
})

describe("who can read the log and send by hand", () => {
  it("is whoever can manage the destination", async () => {
    const t = setup()
    const { destination } = await add(t)
    await t.pay()
    const { id: deliveryId } = await newest(t, destination.id)
    const [attempt] = await t.attemptRows()
    t.receivers.requests.length = 0
    const ofDelivery = (id: string, attemptId: string) =>
      [
        ["GET", `/deliveries/${id}`],
        ["GET", `/deliveries/${id}/attempts`],
        ["POST", `/deliveries/${id}/attempts`, {}],
        ["GET", `/deliveries/${id}/attempts/${attemptId}`]
      ] as const
    const ofDestination = (id: string) =>
      [
        ["GET", `/destinations/${id}/deliveries`],
        ["POST", `/destinations/${id}/deliveries`, {}]
      ] as const
    const check = async (
      calls: readonly (readonly [string, string, unknown?])[],
      userIds: readonly UserId[],
      message: string
    ) => {
      for (const [method, path, body] of calls) {
        expect((await t.fetch(method, path, { body })).status).toBe(401)
        for (const userId of userIds) {
          const response = await t.fetch(method, path, { body, userId })
          expect(response.status).toBe(404)
          expect(await response.json()).toEqual({ error: { code: "NOT_FOUND", message } })
        }
      }
    }
    // A stranger hears the same about one that's there as about one that never was.
    await check(ofDestination(destination.id), ["bob", "gus", "sol"], "There's no such destination.")
    await check(ofDestination(unknownId), ["alex", "gus"], "There's no such destination.")
    await check(ofDelivery(deliveryId, attempt!.id), ["bob", "gus", "sol"], "There's no such delivery.")
    await check(ofDelivery(unknownId, unknownId), ["alex", "gus"], "There's no such delivery.")
    expect(t.receivers.requests).toEqual([])
    // The app's own server code can read any.
    expect((await t.api.getDelivery({ deliveryId })).delivery.id).toBe(deliveryId)
    expect((await t.api.listDeliveries({ destinationId: destination.id })).deliveries).toHaveLength(1)
  })
})
