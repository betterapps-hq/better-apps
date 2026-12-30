import { describe, expect, it, vi } from "vite-plus/test"
import { add, encryptionKey, hours, minutes, setup, start, stopTheClock, travel, type UserId } from "../test/app.js"
import { createLatch } from "../test/receivers.js"
import { fromShopify, fromStandard, fromStripe, shopifySecret, stripeEvent, stripeSecret } from "../test/senders.js"
import type { SourceOptions } from "./defineSource.js"
import { NonRetryableError, shopify, standardWebhooks, stripe } from "./sources.js"

stopTheClock()

type Handle = NonNullable<SourceOptions["handle"]>
type Shops = Omit<Extract<SourceOptions, { connections: true }>, "connections" | "handle" | "secret" | "getOrgId">

/** An app whose customers connect their shops, and that gets payments from Stripe itself. */
const withShops = (handle: Handle = () => undefined, options: Shops = {}, extra: Parameters<typeof setup>[1] = {}) =>
  setup(
    {
      sources: {
        shops: shopify({ connections: true, handle, ...options }),
        stripe: stripe({ secret: stripeSecret, handle })
      }
    },
    extra
  )

type App = ReturnType<typeof withShops>

const connect = async (
  t: App,
  { userId = "alex", secret = shopifySecret }: { userId?: UserId; secret?: string } = {}
) => (await t.api.createConnection({ source: "shops", secret }, t.as(userId))).connection

const read = async (t: App, { id: connectionId }: { id: string }) =>
  (await t.api.getConnection({ connectionId })).connection

const failing: Handle = () => {
  throw new Error("The orders are locked in table 7")
}

const codeOf = async (call: Promise<unknown>) =>
  call.then(
    () => "NONE",
    (error: { code: string }) => error.code
  )

describe("what a customer's system sends", () => {
  it("belongs to the organization of its connection, whatever it says itself", async () => {
    const handle = vi.fn<Handle>()
    const t = withShops(handle)
    const connection = await connect(t)
    const answer = await t.postTo(connection.path, fromShopify({ body: '{"id":1,"orgId":"globex"}' }))
    expect([answer.status, await answer.text()]).toEqual([200, ""])
    await t.settle()
    const [row] = await t.receivedRows()
    expect(row).toMatchObject({
      source: "shops",
      connectionId: connection.id,
      orgId: "acme",
      externalId: "b54557e4",
      type: "orders/create",
      status: "handled"
    })
    expect(handle.mock.calls[0]?.[0].event).toMatchObject({ connectionId: connection.id, orgId: "acme" })
    expect((await read(t, connection)).lastReceivedAt).toEqual(start)
  })

  it("is saved once for each connection, also when two of them use the same ids", async () => {
    const handle = vi.fn<Handle>()
    const t = withShops(handle)
    const shops = [await connect(t), await connect(t), await connect(t, { userId: "gus" })]
    for (const { path } of [...shops, ...shops]) {
      expect((await t.postTo(path, fromShopify())).status).toBe(200)
      await t.settle()
      // The rows of one moment come back in any order.
      travel(1)
    }
    expect((await t.receivedRows()).map(({ connectionId }) => connectionId)).toEqual(shops.map(({ id }) => id))
    expect(handle).toHaveBeenCalledTimes(3)
  })

  it("is handed on to the destinations of its own organization", async () => {
    const t = withShops(undefined, { events: ["orders/create"], forward: true })
    await add(t, { url: "https://hooks.example.com/acme", events: ["shops.orders.create"] })
    await add(t, { url: "https://hooks.example.com/globex", events: ["shops.orders.create"], userId: "gus" })
    await t.postTo((await connect(t)).path, fromShopify())
    await t.settle()
    expect(t.receivers.requests.map(({ url }) => url)).toEqual(["https://hooks.example.com/acme"])
  })

  it("isn't taken without that connection's own secret", async () => {
    const t = withShops()
    const [acme, globex] = [
      await connect(t, { secret: "shpss_acme" }),
      await connect(t, { userId: "gus", secret: "shpss_globex" })
    ]
    const answer = await t.postTo(acme.path, fromShopify({ secret: "shpss_globex" }))
    expect([answer.status, await answer.json()]).toMatchObject([401, { error: { code: "WRONG_SIGNATURE" } }])
    await t.settle()
    expect(await read(t, acme)).toMatchObject({ lastRefusedAt: start, lastRefusal: "WRONG_SIGNATURE" })
    expect(await read(t, globex)).toMatchObject({ lastRefusedAt: null, lastRefusal: null })
    expect(await t.receivedRows()).toEqual([])
  })

  it("isn't taken at an address that isn't there, or that's for something else", async () => {
    const t = withShops()
    const { id, path } = await connect(t)
    const at = async (address: string, sent = fromShopify()) => (await t.postTo(address, sent)).status
    expect(await at(path.replace(id, "another"))).toBe(404)
    expect(await at("/api/apps/webhooks/sources/shops/received-events")).toBe(404)
    // The source is the app's own now, or gone.
    const own = setup(
      { sources: { shops: shopify({ secret: shopifySecret, handle: () => undefined }) } },
      { beside: t }
    )
    expect((await own.postTo(path, fromShopify())).status).toBe(404)
    expect((await setup({}, { beside: t }).postTo(path, fromShopify())).status).toBe(404)
    expect(await t.receivedRows()).toEqual([])
  })
})

describe("why a connection refused something", () => {
  it("is on its page, up to a minute behind", async () => {
    const t = withShops()
    const { connection } = await t.api.createConnection({ source: "shops" }, t.as("alex"))
    const send = async (sent: Parameters<typeof t.postTo>[1]) => {
      const { status } = await t.postTo(connection.path, sent)
      await t.settle()
      const { lastRefusal, lastRefusedAt } = await read(t, connection)
      return [status, lastRefusal, lastRefusedAt?.getTime()]
    }
    expect(await send(fromShopify())).toEqual([401, "NO_SECRET", start.getTime()])
    travel(minutes(1) - 1)
    expect(await send({ body: "{}", headers: {} })).toEqual([401, "NO_SECRET", start.getTime()])

    // A new secret starts afresh, so the page says right away whether it's the right one.
    await t.api.addConnectionSecret({ connectionId: connection.id, secret: shopifySecret }, t.as("alex"))
    expect(await read(t, connection)).toMatchObject({ lastRefusal: null, lastRefusedAt: null })
    expect(await send({ body: "{}", headers: {} })).toEqual([401, "MISSING_HEADERS", Date.now()])
    travel(minutes(1))
    expect(await send(fromShopify({ body: "[1]" }))).toEqual([400, "INVALID_BODY", Date.now()])
    travel(minutes(1))
    expect(await send(fromShopify({ secret: "shpss_other" }))).toEqual([401, "WRONG_SIGNATURE", Date.now()])
    expect((await send(fromShopify()))[0]).toBe(200)
    expect(t.errors).toEqual([])
  })

  it("is over as soon as something comes in that's right", async () => {
    const t = withShops()
    const connection = await connect(t)
    const send = async (secret: string) => {
      travel(1000)
      await t.postTo(connection.path, fromShopify({ secret, id: `order_${Date.now()}` }))
      await t.settle()
      const { lastReceivedAt, lastRefusedAt } = await read(t, connection)
      return [lastReceivedAt, lastRefusedAt].map((time) => time && time.getTime() - start.getTime())
    }
    expect(await send(shopifySecret)).toEqual([1000, null])
    expect(await send("shpss_other")).toEqual([1000, 2000])
    expect(await send(shopifySecret)).toEqual([3000, 2000])
    // From here on, both wait for their minute again.
    expect(await send(shopifySecret)).toEqual([3000, 2000])
    expect(await send("shpss_other")).toEqual([3000, 2000])
  })

  it("is written once when many are refused at the same moment", async () => {
    let writes = 0
    const t = withShops(
      undefined,
      {},
      {
        onQuery: (method, [query]) => {
          const { update = {} } = query as { update?: object }
          writes += method === "updateMany" && "lastRefusedAt" in update ? 1 : 0
        }
      }
    )
    const { path } = await connect(t)
    for (let count = 0; count < 5; count += 1) {
      await t.postTo(path, fromShopify({ secret: "shpss_other" }))
      await t.settle()
    }
    expect(writes).toBe(1)
  })

  it("isn't there when it's not about what was sent", async () => {
    let isDown = false
    const t = withShops(
      undefined,
      {},
      {
        onQuery: (method) => {
          if (isDown && method === "create") {
            throw new Error("The connection was lost")
          }
        }
      }
    )
    const connection = await connect(t)
    isDown = true
    expect((await t.postTo(connection.path, fromShopify())).status).toBe(500)
    await t.settle()
    expect(await read(t, connection)).toMatchObject({ lastRefusedAt: null, lastReceivedAt: null })
  })
})

describe("a secret that can't be read", () => {
  it("doesn't get in the way of one that can, and otherwise has the sender try again", async () => {
    const old = withShops()
    const connection = await connect(old)
    const t = setup(
      {
        encryptionKey: "another key of the tests, without the one before",
        sources: { shops: shopify({ connections: true, handle: () => undefined }) }
      },
      { beside: old }
    )
    expect((await t.postTo(connection.path, fromShopify())).status).toBe(500)
    expect(t.errors.map(String)).toEqual([
      `Error: A secret of the webhook connection ${connection.id} can't be read. Put the \`encryptionKey\` back that stored it, or add the secret again.`
    ])
    await t.api.addConnectionSecret({ connectionId: connection.id, secret: "shpss_new" }, t.as("alex"))
    expect((await t.postTo(connection.path, fromShopify({ secret: "shpss_new" }))).status).toBe(200)
    // It isn't signed at all, and no secret changes that.
    expect((await t.postTo(connection.path, { body: "{}", headers: {} })).status).toBe(401)
    await t.settle()
    expect((await read(old, connection)).lastRefusal).toBe("MISSING_HEADERS")
    expect(encryptionKey).not.toContain("another")
  })
})

describe("a connection that sends too much in an hour", () => {
  const order = (index: number) => fromShopify({ id: `order_${index}` })

  it("is refused for 10 minutes at a time, until its last hour has fewer, and the app hears of it once", async () => {
    const t = withShops(undefined, { maxPerHour: 5 })
    const [busy, calm] = [await connect(t), await connect(t)]
    let sent = 0
    const send = async ({ path } = busy) => {
      sent += 1
      const answer = await t.postTo(path, order(sent))
      await t.settle()
      return [answer.status, answer.headers.get("retry-after")]
    }
    for (let count = 0; count < 5; count += 1) {
      expect(await send()).toEqual([200, null])
    }
    expect(await send()).toEqual([429, "600"])
    travel(minutes(4))
    expect(await send()).toEqual([429, "360"])
    expect((await send(calm))[0]).toBe(200)
    expect(await read(t, busy)).toMatchObject({ lastRefusal: "RATE_LIMITED", lastRefusedAt: new Date() })

    // It gets through once each 10 minutes, and that's too much again.
    travel(minutes(6))
    expect((await send())[0]).toBe(200)
    expect((await send())[0]).toBe(429)
    expect(t.events("connection.limited").map(({ data }) => data)).toEqual([
      { connection: expect.objectContaining({ id: busy.id, orgId: "acme" }) }
    ])

    travel(hours(2))
    expect((await send())[0]).toBe(200)
    expect((await send())[0]).toBe(200)
    for (let count = 0; count < 3; count += 1) {
      await send()
    }
    expect((await send())[0]).toBe(429)
    expect(t.events("connection.limited")).toHaveLength(2)
    expect(await t.receivedRows()).toHaveLength(12)
  })

  it("is noticed soon when it's fast, and its hour isn't counted each time", async () => {
    let counts = 0
    const t = withShops(
      undefined,
      { maxPerHour: 100 },
      { onQuery: (method) => void (counts += method === "count" ? 1 : 0) }
    )
    const { path } = await connect(t)
    counts = 0
    const statuses: number[] = []
    for (let index = 0; index < 130; index += 1) {
      statuses.push((await t.postTo(path, order(index))).status)
      await t.settle()
    }
    const taken = statuses.filter((status) => status === 200).length
    expect(taken).toBeGreaterThanOrEqual(100)
    expect(taken).toBeLessThanOrEqual(110)
    expect(counts).toBeLessThanOrEqual(12)
  })

  it("doesn't count what the app doesn't want", async () => {
    const t = withShops(undefined, { maxPerHour: 2, events: ["orders/paid"] })
    const connection = await connect(t)
    for (let index = 0; index < 5; index += 1) {
      expect((await t.postTo(connection.path, order(index))).status).toBe(200)
      await t.settle()
    }
    expect(await t.receivedRows()).toEqual([])
    // Its page still says that it works.
    expect((await read(t, connection)).lastReceivedAt).toEqual(start)
  })
})

describe("the log of a connection", () => {
  it("is for its own organization, and for the app's people, who see those of all", async () => {
    const t = withShops()
    const [acme, globex] = [await connect(t), await connect(t, { userId: "gus" })]
    for (const [index, { path }] of [acme, acme, globex].entries()) {
      await t.postTo(path, fromShopify({ id: `order_${index}`, body: '{"id":7}' }))
      await t.settle()
      travel(1000)
    }
    const list = async (input: Partial<Parameters<typeof t.api.listConnectionEvents>[0]>, userId: UserId = "alex") =>
      t.api.listConnectionEvents({ connectionId: acme.id, ...input }, t.as(userId))
    const first = await list({ limit: 1 })
    expect(first.receivedEvents).toEqual([
      expect.objectContaining({ externalId: "order_1", connectionId: acme.id, source: "shops" })
    ])
    expect(first.receivedEvents[0]).not.toHaveProperty("payload")
    const next = await list({ limit: 1, cursor: first.cursor! })
    expect(next.receivedEvents.map(({ externalId }) => externalId)).toEqual(["order_0"])
    expect((await list({ status: ["failed"] })).receivedEvents).toEqual([])
    expect((await list({ from: new Date(start.getTime() + 500), direction: "asc" })).receivedEvents).toHaveLength(1)
    expect((await list({ to: new Date(start.getTime() + 500) })).receivedEvents).toHaveLength(1)

    const [event] = first.receivedEvents
    const receivedEventId = event!.id
    const reading = async (userId: UserId) => t.api.getReceivedEvent({ receivedEventId }, t.as(userId))
    expect((await reading("alex")).receivedEvent.payload).toEqual({ id: 7 })
    expect((await reading("sam")).receivedEvent.id).toBe(receivedEventId)
    for (const userId of ["bob", "gus", "sol"] as const) {
      expect(await codeOf(reading(userId))).toBe("NOT_FOUND")
      expect(await codeOf(t.api.updateReceivedEvent({ receivedEventId, status: "pending" }, t.as(userId)))).toBe(
        "NOT_FOUND"
      )
    }
    const all = await t.api.listSourceEvents({ source: "shops" }, t.as("sam"))
    expect(all.receivedEvents.map(({ connectionId }) => connectionId)).toEqual([globex.id, acme.id, acme.id])
    expect(await codeOf(t.api.listSourceEvents({ source: "shops" }, t.as("alex")))).toBe("FORBIDDEN")
  })

  it("doesn't say what's wrong inside the app, which hears that itself", async () => {
    const handle = vi.fn<Handle>(failing)
    const t = withShops(handle)
    const { path } = await connect(t)
    const wentHow = async () => {
      const [row] = await t.receivedRows()
      return [row?.status, row?.error]
    }
    await t.postTo(path, fromShopify())
    await t.settle()
    expect(await wentHow()).toEqual(["pending", "The app couldn't handle this."])
    expect(t.errors).toEqual([new Error("The orders are locked in table 7")])

    // What's meant for the customer is there, word for word.
    handle.mockImplementation(() => {
      throw new NonRetryableError("This order has no items.")
    })
    travel(minutes(1))
    await t.run()
    expect(await wentHow()).toEqual(["failed", "This order has no items."])
  })

  it("doesn't say that a server stopped halfway either", async () => {
    const t = withShops()
    const { path } = await connect(t)
    await t.postTo(path, fromShopify())
    await t.settle()
    const [row] = await t.receivedRows()
    await t.db.updateMany({
      model: "webhooks.receivedEvent",
      where: [{ field: "id", value: row!.id }],
      update: { status: "pending", attemptCount: 74, nextAttemptTime: new Date(), handledAt: null }
    })
    travel(minutes(1))
    await t.run()
    expect((await t.receivedRows())[0]).toMatchObject({ error: "The app couldn't handle this." })
  })

  it("lets its admin have something handled again", async () => {
    const handle = vi.fn<Handle>(failing)
    const t = withShops(handle)
    const { path } = await connect(t)
    await t.postTo(path, fromShopify())
    await t.settle()
    handle.mockImplementation(() => undefined)
    const [row] = await t.receivedRows()
    const { receivedEvent } = await t.api.updateReceivedEvent(
      { receivedEventId: row!.id, status: "pending" },
      t.as("alex")
    )
    expect(receivedEvent).toMatchObject({ status: "handled", error: null })
  })
})

describe("a customer with much going on", () => {
  /** Counts how many are handled at the same time, for each organization, until the latch opens. */
  function count() {
    const latch = createLatch()
    const running = new Map<string | null, number>()
    const most = new Map<string | null, number>()
    const handle: Handle = async ({ event: { orgId } }) => {
      const now = (running.get(orgId) ?? 0) + 1
      running.set(orgId, now)
      most.set(orgId, Math.max(most.get(orgId) ?? 0, now))
      await latch.opened
      running.set(orgId, running.get(orgId)! - 1)
    }
    return { handle, latch, running, most }
  }

  it("gets 10 of the first tries at once with all its connections, and leaves the rest to others", async () => {
    const { handle, latch, running, most } = count()
    const t = withShops(handle)
    const acme = [await connect(t), await connect(t)]
    const globex = await connect(t, { userId: "gus" })
    await Promise.all(
      Array.from({ length: 24 }, async (_, index) =>
        t.postTo(acme[index % 2]!.path, fromShopify({ id: `order_${index}` }))
      )
    )
    await t.postTo(globex.path, fromShopify())
    // The app's own services can use all that's left.
    await Promise.all(
      Array.from({ length: 12 }, async (_, index) =>
        t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
      )
    )
    await vi.waitFor(() => expect(Object.fromEntries(running)).toEqual({ acme: 10, globex: 1, null: 12 }))
    latch.open()
    await t.settle()
    expect((await t.receivedRows()).filter(({ status }) => status === "pending")).toHaveLength(14)
    await t.run()
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
    expect(most.get("acme")).toBe(10)
  })

  it("gets 2 of the 5 places in a run, so what others wait for isn't behind all of its own", async () => {
    const { handle, latch, running, most } = count()
    let isDown = true
    const t = withShops(async (args) => (isDown ? failing(args) : handle(args)))
    const acme = [await connect(t), await connect(t)]
    for (let index = 0; index < 70; index += 1) {
      await t.postTo(acme[index % 2]!.path, fromShopify({ id: `order_${index}` }))
      await t.settle()
    }
    travel(1000)
    const others = [
      await connect(t, { userId: "gus" }),
      // In an app without organizations, each connection is a customer.
      ...(await Promise.all([connect(t, { userId: "sol" }), connect(t, { userId: "sol" })]))
    ]
    for (const { path } of others) {
      await t.postTo(path, fromShopify())
      await t.settle()
    }
    isDown = false
    travel(minutes(1))
    const run = t.run()
    await vi.waitFor(() => expect(Object.fromEntries(running)).toEqual({ acme: 2, globex: 1, null: 2 }), {
      interval: 1
    })
    latch.open()
    await run
    expect(most.get("acme")).toBe(2)
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
  })

  it("isn't left waiting when it gets its places back while somebody else looks for more", async () => {
    const latches: Record<string, ReturnType<typeof createLatch>> = { acme: createLatch(), globex: createLatch() }
    const running: (string | null)[] = []
    let isDown = true
    let isSlow = false
    /** How many looks passed over this customer, since it had enough going. */
    let looks = 0
    const pause = async () => new Promise((resolve) => setTimeout(resolve, 20))
    const handled = async () => (await t.receivedRows()).filter(({ status }) => status === "handled")
    const t = withShops(
      async (args) => {
        if (isDown) {
          return failing(args)
        }
        running.push(args.event.orgId)
        return latches[args.event.orgId ?? ""]?.opened
      },
      {},
      {
        onQuery: async (method, [query]) => {
          const { model, where } = query as { model?: string; where?: unknown }
          if (method !== "findMany" || model !== "webhooks.receivedEvent" || !JSON.stringify(where).includes("acme")) {
            return
          }
          looks += 1
          if (isSlow) {
            // It ends after both of the customer's places are free.
            latches.acme!.open()
            await vi.waitUntil(async () => (await handled()).length >= 3)
            await pause()
          }
        }
      }
    )
    const [acme, globex] = [await connect(t), await connect(t, { userId: "gus" })]
    for (const [index, { path }] of [acme, acme, acme, acme, globex].entries()) {
      await t.postTo(path, fromShopify({ id: `order_${index}` }))
      await t.settle()
    }
    isDown = false
    travel(minutes(1))
    const run = t.run()
    await vi.waitFor(() => {
      expect([...running].sort()).toEqual(["acme", "acme", "globex"])
      expect(looks).toBeGreaterThan(0)
    })
    await pause()
    const before = looks
    isSlow = true
    latches.globex!.open()
    await run
    expect(looks).toBeGreaterThan(before)
    expect(await handled()).toHaveLength(5)
  })
})

describe("a connection that's removed", () => {
  /** A connection with 600 events that wait: more than go at once. Those that are due first are deleted last. */
  async function connectBusy(t: App): Promise<string> {
    const { id: connectionId, path } = await connect(t)
    await t.postTo(path, fromShopify())
    await t.settle()
    const [example] = await t.receivedRows()
    await t.db.createMany({
      model: "webhooks.receivedEvent",
      data: Array.from({ length: 600 }, (_, index) => ({
        ...example,
        id: `row_${index}`,
        externalId: `order_${index}`,
        createdAt: new Date(start.getTime() + index),
        nextAttemptTime: new Date(start.getTime() - index)
      }))
    })
    travel(minutes(1))
    return connectionId
  }

  it("has nothing more handled, also when its log is too long to go at once", async () => {
    const latch = createLatch()
    let isDown = true
    const handle = vi.fn<Handle>(async (args) => (isDown ? failing(args) : latch.opened))
    const t = withShops(handle)
    const connectionId = await connectBusy(t)
    handle.mockClear()
    isDown = false
    const run = t.run()
    await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(2))
    await t.api.removeConnection({ connectionId }, t.as("alex"))
    expect((await t.receivedRows()).length).toBeGreaterThan(2)
    latch.open()
    await run
    await t.run()
    expect(handle).toHaveBeenCalledTimes(2)
    expect(await t.receivedRows()).toEqual([])
  })

  it("has nothing handled that a run had already found", async () => {
    let connectionId = ""
    let removal: Promise<unknown> | undefined
    const handle = vi.fn<Handle>(failing)
    const t = withShops(
      handle,
      {},
      {
        onQuery: async (method, [query]) => {
          const { model } = query as { model?: string }
          if (method === "incrementOne" && model === "webhooks.receivedEvent" && connectionId) {
            removal ??= t.api.removeConnection({ connectionId }, t.as("alex"))
            await removal
          }
        }
      }
    )
    connectionId = await connectBusy(t)
    handle.mockReset()
    await t.run()
    expect(removal).toBeDefined()
    expect(handle).not.toHaveBeenCalled()
  })
})

describe("a source that changes what it is", () => {
  it.each(["the app's own", "the customers'"])("gives up on what waits once it's %s", async (now) => {
    const own = () => shopify({ secret: shopifySecret, handle: failing })
    const theirs = () => shopify({ connections: true, handle: failing })
    const isTheirs = now === "the customers'"
    const before = setup({ sources: { shops: isTheirs ? own() : theirs() } })
    const path = isTheirs
      ? "/api/apps/webhooks/sources/shops/received-events"
      : (await before.api.createConnection({ source: "shops" as never, secret: shopifySecret }, before.as("alex")))
          .connection.path
    await before.postTo(path, fromShopify())
    await before.settle()

    const handle = vi.fn<Handle>()
    const t = setup(
      {
        sources: {
          shops: isTheirs ? shopify({ connections: true, handle }) : shopify({ secret: shopifySecret, handle })
        }
      },
      { beside: before }
    )
    travel(minutes(1))
    await t.run()
    const [row] = await t.receivedRows()
    expect(row).toMatchObject({ status: "failed", error: "This source has changed since this came in." })
    const { receivedEvent } = await t.api.updateReceivedEvent({ receivedEventId: row!.id, status: "pending" })
    expect(receivedEvent).toMatchObject({ status: "failed", error: "This source has changed since this came in." })
    expect(handle).not.toHaveBeenCalled()
  })
})

describe("what the app hands over for a connection", () => {
  const missed = { id: "order_9", type: "orders/create", payload: { id: 9 } }

  it("is the same as when its sender sends it", async () => {
    const handle = vi.fn<Handle>()
    const t = withShops(handle)
    const { id: connectionId, path } = await connect(t)
    const { receivedEvent, isRepeat } = await t.api.receive({ connectionId, ...missed })
    expect(receivedEvent).toMatchObject({ connectionId, orgId: "acme", source: "shops", status: "handled" })
    expect(isRepeat).toBe(false)
    await t.postTo(path, fromShopify({ id: "order_9" }))
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it("says whose it is", async () => {
    const t = withShops()
    const { id: connectionId } = await connect(t)
    const receive = async (whose: object) => codeOf(t.api.receive({ ...whose, ...missed } as never))
    expect(await receive({ source: "shops" })).toBe("INVALID_INPUT")
    expect(await receive({ source: "stripe", connectionId })).toBe("INVALID_INPUT")
    expect(await receive({})).toBe("INVALID_INPUT")
    expect(await receive({ connectionId: "another" })).toBe("NOT_FOUND")
    const gone = setup({}, { beside: t })
    expect(await codeOf(gone.api.receive({ connectionId, ...missed }))).toBe("NOT_FOUND")
  })
})

describe("a kind of system that signs with a time", () => {
  it("is refused when that's long ago, and the page says so", async () => {
    const t = setup({ sources: { other: standardWebhooks({ connections: true, handle: () => undefined }) } })
    const sent = fromStandard()
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
    const { connection } = await t.api.createConnection({ source: "other", secret }, t.as("alex"))
    travel(minutes(6))
    expect((await t.postTo(connection.path, sent)).status).toBe(401)
    await t.settle()
    const read = await t.api.getConnection({ connectionId: connection.id })
    expect(read.connection.lastRefusal).toBe("TOO_OLD")
  })
})
