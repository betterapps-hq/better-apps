import { describe, expect, it, vi } from "vite-plus/test"
import { add, days, hours, minutes, setup, stopTheClock, travel } from "../test/app.js"
import { createLatch } from "../test/receivers.js"
import { fromGithub, fromStripe, githubSecret, stripeEvent, stripeSecret } from "../test/senders.js"
import type { SourceOptions } from "./defineSource.js"
import { NonRetryableError, github, stripe } from "./sources.js"

/** What a service of the app's own takes. */
type OwnOptions = Extract<SourceOptions, { secret: unknown }>

stopTheClock()

type Handle = NonNullable<SourceOptions["handle"]>

/** An app that gets events from Stripe. */
const billing = (handle: Handle, options: Partial<OwnOptions> = {}, extra: Parameters<typeof setup>[1] = {}) =>
  setup({ sources: { stripe: stripe({ secret: stripeSecret, handle, ...options }) } }, extra)

const failing: Handle = () => {
  throw new Error("The plans are locked")
}

describe("something that comes in", () => {
  it("is saved, then answered, and only then handled", async () => {
    const latch = createLatch()
    const seen: unknown[] = []
    const t = billing(async ({ event }) => {
      seen.push(event)
      await latch.opened
    })
    const answer = await t.post("stripe", fromStripe())
    expect([answer.status, await answer.text()]).toEqual([200, ""])
    const [waiting] = await t.receivedRows()
    expect(waiting).toMatchObject({ status: "pending", attemptCount: 1, handledAt: null })

    latch.open()
    await t.settle()
    const [row] = await t.receivedRows()
    expect(row).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/),
      source: "stripe",
      connectionId: null,
      externalId: "evt_1",
      type: "invoice.paid",
      orgId: null,
      payload: { id: "evt_1", type: "invoice.paid", data: { object: { amount: 120 } } },
      headers: {},
      status: "handled",
      attemptCount: 1,
      nextAttemptTime: null,
      error: null,
      createdAt: new Date(),
      handledAt: new Date()
    })
    expect(seen).toEqual([{ ...waiting }])
  })

  it("is handled once, also when its sender repeats it or sends it 20 times at once", async () => {
    const handle = vi.fn<Handle>()
    const t = billing(handle)
    const answers = await Promise.all(Array.from({ length: 20 }, async () => t.post("stripe", fromStripe())))
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]))
    await t.settle()
    expect((await t.post("stripe", fromStripe())).status).toBe(200)
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)
    expect(await t.receivedRows()).toHaveLength(1)
    expect(t.errors).toEqual([])
  })

  it("is something else when another source has the same id", async () => {
    const handle = vi.fn<Handle>()
    const t = setup({
      sources: { stripe: stripe({ secret: stripeSecret, handle }), test: stripe({ secret: stripeSecret, handle }) }
    })
    await t.post("stripe", fromStripe())
    await t.post("test", fromStripe())
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it("isn't kept when the app doesn't want its type", async () => {
    const t = billing(() => undefined, { events: ["invoice.paid"] })
    expect((await t.post("stripe", fromStripe({ body: stripeEvent("evt_1", "customer.created") }))).status).toBe(200)
    expect(await t.receivedRows()).toEqual([])
    await t.post("stripe", fromStripe({ body: stripeEvent("evt_2") }))
    expect(await t.receivedRows()).toHaveLength(1)
  })

  it("is refused for a source that isn't there", async () => {
    const t = billing(() => undefined)
    for (const name of ["github", "constructor", "__proto__", "STRIPE"]) {
      expect((await t.post(name, fromStripe())).status).toBe(404)
    }
    // An app without sources has the address, and nothing behind it.
    expect((await setup().post("stripe", fromStripe())).status).toBe(404)
  })

  it("stops being read when it's too large, whatever its sender says", async () => {
    const t = billing(() => undefined, { maxBodySize: 1000 })
    let read = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        read += 1
        controller.enqueue(new Uint8Array(400))
      }
    })
    const request = new Request("https://app.test/api/apps/webhooks/sources/stripe/received-events", {
      method: "POST",
      headers: { "content-length": "10" },
      body: endless,
      duplex: "half"
    } as RequestInit)
    expect((await t.app.handler(request)).status).toBe(413)
    expect(read).toBeLessThan(6)
    const large = fromStripe({ body: stripeEvent("evt_1", "a", "x".repeat(1000)) })
    expect((await t.post("stripe", { ...large, headers: { ...large.headers, "content-length": "2000" } })).status).toBe(
      413
    )
    expect(await t.receivedRows()).toEqual([])
  })

  it("is refused when it only becomes too large once it's written again", async () => {
    const t = billing(() => undefined, { maxBodySize: 1000 })
    const numbers = `{"id":"evt_1","type":"a","data":[${Array.from({ length: 100 }, () => "1e20").join(",")}]}`
    const answer = await t.post("stripe", fromStripe({ body: numbers }))
    expect(answer.status).toBe(413)
    expect(await answer.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } })
  })

  it("is made fit for every database", async () => {
    const t = billing(() => undefined)
    const body = String.raw`{"id":"evt\u0000_1","type":"note","na\u0000me":["half \ud83d","whole \ud83d\ude00"],"n":null}`
    expect((await t.post("stripe", fromStripe({ body }))).status).toBe(200)
    await t.settle()
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({
        externalId: "evt_1",
        payload: { id: "evt_1", type: "note", name: ["half \uFFFD", "whole 😀"], n: null }
      })
    ])
    const deep = `{"id":"evt_2","type":"a","data":${"[".repeat(100)}${"]".repeat(100)}}`
    expect((await t.post("stripe", fromStripe({ body: deep }))).status).toBe(400)
    const nearly = `{"id":"evt_3","type":"a","data":${"[".repeat(99)}${"]".repeat(99)}}`
    expect((await t.post("stripe", fromStripe({ body: nearly }))).status).toBe(200)
  })

  it("is answered 500 when it can't be saved, so its sender tries again", async () => {
    let isDown = true
    const handle = vi.fn<Handle>()
    const t = billing(
      handle,
      {},
      {
        onQuery: (method, [query]) => {
          if (isDown && (query as { model?: string }).model === "webhooks.receivedEvent") {
            const params = 'params: {"card":"4242"}'
            throw new Error(`Failed query: insert … ${params}`, { cause: new Error("The disk is full") })
          }
          return undefined
        }
      }
    )
    expect((await t.post("stripe", fromStripe())).status).toBe(500)
    expect(t.errors).toEqual([new Error('Something that came in from "stripe" couldn\'t be saved: The disk is full')])
    for (let index = 0; index < 50; index += 1) {
      await t.post("stripe", fromStripe())
    }
    // None of those takes a place, so the next one is handled right away.
    isDown = false
    expect((await t.post("stripe", fromStripe())).status).toBe(200)
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it("is saved for later when 50 others are being handled", async () => {
    const latch = createLatch()
    let running = 0
    let most = 0
    const t = billing(async () => {
      running += 1
      most = Math.max(most, running)
      await latch.opened
      running -= 1
    })
    const send = async (index: number) => t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
    const answers = await Promise.all(Array.from({ length: 200 }, async (_, index) => send(index)))
    expect(answers.every(({ status }) => status === 200)).toBe(true)
    await vi.waitFor(() => expect(running).toBe(50))
    latch.open()
    await t.settle()
    expect((await t.receivedRows()).filter(({ status }) => status === "pending")).toHaveLength(150)
    await t.run()
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
    expect(most).toBe(50)
    // The places are free again.
    await send(200)
    await t.settle()
    expect((await t.receivedRows()).filter(({ status }) => status === "pending")).toEqual([])
  })
})

describe("what the app's code fails on", () => {
  it("is tried again after half a minute, then twice as long each time, up to every hour, for 3 days", async () => {
    const tries: number[] = []
    const t = billing(() => {
      tries.push(Date.now())
      throw new Error("The plans are locked")
    })
    await t.post("stripe", fromStripe())
    await t.settle()
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({
        status: "pending",
        error: "The plans are locked",
        nextAttemptTime: new Date(Date.now() + 30_000)
      })
    ])
    expect(t.errors).toEqual([new Error("The plans are locked")])
    for (let count = 0; count < 100; count += 1) {
      const [row] = await t.receivedRows()
      if (!row?.nextAttemptTime) {
        break
      }
      vi.setSystemTime(row.nextAttemptTime)
      await t.run()
    }
    const waits = tries.slice(1).map((time, index) => (time - tries[index]!) / 1000)
    expect(waits.slice(0, 9)).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600, 3600])
    expect(tries).toHaveLength(79)
    expect((tries.at(-1)! - tries[0]!) / days(1)).toBeCloseTo(3, 1)

    const [row] = await t.receivedRows()
    expect(row).toMatchObject({ status: "failed", nextAttemptTime: null, error: "The plans are locked" })
    const { payload, ...event } = row!
    // The payload can hold what a customer wouldn't want in a message to the team.
    expect(payload).toMatchObject({ id: "evt_1" })
    expect(t.events("receivedEvent.failed").map(({ data, author }) => [data, author])).toEqual([
      [{ receivedEvent: { ...event, createdAt: event.createdAt.toISOString() } }, null]
    ])
  })

  it("works once the app is fixed", async () => {
    let isFixed = false
    const t = billing(() => (isFixed ? undefined : failing({} as never)))
    await t.post("stripe", fromStripe())
    await t.settle()
    travel(hours(2))
    await t.run()
    isFixed = true
    await t.runFor(minutes(3))
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({ status: "handled", attemptCount: 3, error: null, handledAt: expect.any(Date) })
    ])
  })

  it("is given up on right away when trying again won't help", async () => {
    const handle = vi.fn<Handle>(() => {
      throw new NonRetryableError(`Unknown product\0 ${"x".repeat(2000)}`)
    })
    const t = billing(handle)
    await t.post("stripe", fromStripe())
    await t.settle()
    const [row] = await t.receivedRows()
    expect(row).toMatchObject({ status: "failed", nextAttemptTime: null, attemptCount: 1 })
    expect(row?.error).toMatch(/^Unknown product x+$/)
    expect(row?.error).toHaveLength(999)
    // It's what the app meant to happen.
    expect(t.errors).toEqual([])
    expect(t.events("receivedEvent.failed")).toHaveLength(1)
    // Its sender may repeat it, and that changes nothing.
    await t.post("stripe", fromStripe())
    await t.run()
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it("gets new tries when its sender repeats it after it ran out of them", async () => {
    const handle = vi.fn<Handle>(failing)
    const t = billing(handle)
    await t.post("stripe", fromStripe())
    await t.settle()
    await t.runFor(days(4), hours(1))
    expect(await t.receivedRows()).toEqual([expect.objectContaining({ status: "failed", attemptCount: 79 })])
    handle.mockClear().mockReturnValue(undefined)
    await t.post("stripe", fromStripe())
    await t.settle()
    expect(handle).toHaveBeenCalledTimes(1)
    expect(await t.receivedRows()).toEqual([expect.objectContaining({ status: "handled", attemptCount: 1 })])
  })

  it("says what went wrong, whatever was thrown", async () => {
    const thrown: unknown[] = ["plain text", new Error(""), undefined]
    const t = billing(() => {
      throw thrown[0]
    })
    const found: unknown[] = []
    for (const [index] of [...thrown].entries()) {
      await t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
      await t.settle()
      thrown.shift()
      travel(1)
    }
    found.push(...(await t.receivedRows()).map(({ error }) => error))
    expect(found).toEqual(["plain text", "Error", "undefined"])
  })

  /** Lets a test decide when the 5 minutes are over. */
  function holdTheTime() {
    const real = globalThis.setTimeout
    let end = (): void => undefined
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((work: () => void, ms?: number, ...rest: never[]) => {
      if (ms === minutes(5)) {
        end = work
        return real(() => undefined, 0)
      }
      return real(work, ms, ...rest)
    }) as typeof setTimeout)
    return { end: () => end() }
  }

  it("leaves no timer that keeps a server going", async () => {
    const real = globalThis.setTimeout
    const timers: unknown[] = []
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((work: () => void, ms?: number, ...rest: never[]) => {
      const timer = real(work, ms, ...rest)
      if (ms === minutes(5)) {
        timers.push(timer)
      }
      return timer
    }) as typeof setTimeout)
    const ended = vi.spyOn(globalThis, "clearTimeout")
    const t = billing(() => undefined)
    await t.post("stripe", fromStripe())
    await t.settle()
    expect(timers).toHaveLength(1)
    expect(ended).toHaveBeenCalledWith(timers[0])
  })

  it("has 5 minutes, and hears when those are over", async () => {
    const time = holdTheTime()
    const signals: AbortSignal[] = []
    const t = billing(async ({ signal }) => {
      signals.push(signal)
      await new Promise(() => undefined)
    })
    await t.post("stripe", fromStripe())
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0]?.aborted).toBe(false)
    time.end()
    await t.settle()
    expect(signals[0]?.aborted).toBe(true)
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({ status: "pending", error: "This took more than 5 minutes." })
    ])
  })

  it("isn't started or handed on any more when finding out whose it is took all the time", async () => {
    const time = holdTheTime()
    const latch = createLatch()
    const getOrgId = vi.fn<() => Promise<string>>(async () => latch.opened.then(() => "acme"))
    const handle = vi.fn<Handle>()
    const t = billing(handle, { getOrgId, forward: true, events: ["invoice.paid"] })
    await add(t)
    await t.post("stripe", fromStripe())
    await vi.waitFor(() => expect(getOrgId).toHaveBeenCalled())
    time.end()
    await t.settle()
    latch.open()
    // Nobody waits for work that's late, so this gives it the time to go on.
    await new Promise((resolve) => void setTimeout(resolve, 20))
    expect(handle).not.toHaveBeenCalled()
    expect(await t.eventRows()).toEqual([])
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({ status: "pending", error: "This took more than 5 minutes." })
    ])
  })
})

describe("a server that stops halfway", () => {
  /** An app whose code never comes back, as when its server stops. */
  const stopping = (extra = {}) => billing(async () => new Promise(() => undefined), {}, extra)

  it("is taken over by the scheduled job, once, also when two run at the same time", async () => {
    const first = stopping()
    void first.post("stripe", fromStripe())
    await vi.waitFor(async () => expect(await first.receivedRows()).toHaveLength(1))
    const handle = vi.fn<Handle>()
    const servers = [billing(handle, {}, { beside: first }), billing(handle, {}, { beside: first })]
    travel(minutes(5))
    await Promise.all(servers.map(async (server) => server.run()))
    expect(handle).not.toHaveBeenCalled()
    travel(minutes(1))
    await Promise.all(servers.map(async (server) => server.run()))
    expect(handle).toHaveBeenCalledTimes(1)
    expect(await first.receivedRows()).toEqual([expect.objectContaining({ status: "handled", attemptCount: 2 })])
  })

  it("counts as a failed try, so an event that stops it each time comes to an end", async () => {
    const first = stopping()
    void first.post("stripe", fromStripe())
    await vi.waitFor(async () => expect(await first.receivedRows()).toHaveLength(1))
    let tries = 1
    for (let count = 0; count < 200; count += 1) {
      const [row] = await first.receivedRows()
      if (!row?.nextAttemptTime) {
        break
      }
      vi.setSystemTime(row.nextAttemptTime)
      // Each try is a server of its own, which stops as well.
      const next = stopping({ beside: first })
      void next.app.deliverEvents({ waitUntil: next.waitUntil })
      await vi.waitFor(
        async () => {
          const [now] = await first.receivedRows()
          expect([now?.attemptCount, now?.error, now?.status]).not.toEqual([row.attemptCount, row.error, row.status])
        },
        { interval: 1 }
      )
      tries = (await first.receivedRows())[0]!.attemptCount
    }
    expect(tries).toBe(79)
    expect(await first.receivedRows()).toEqual([
      expect.objectContaining({ status: "failed", error: "The server stopped before this was done." })
    ])
  }, 60_000)

  it("waits as long as after any failed try, also when that's longer than a try takes", async () => {
    const first = stopping()
    void first.post("stripe", fromStripe())
    await vi.waitFor(async () => expect(await first.receivedRows()).toHaveLength(1))
    // Its fifth try, which began 6 minutes ago. The wait after that one is 8 minutes.
    await first.db.updateMany({
      model: "webhooks.receivedEvent",
      where: [],
      update: { attemptCount: 5, nextAttemptTime: new Date() }
    })
    const handle = vi.fn<Handle>()
    const t = billing(handle, {}, { beside: first })
    await t.run()
    travel(minutes(1))
    await t.run()
    expect(handle).not.toHaveBeenCalled()
    expect(await t.receivedRows()).toEqual([
      expect.objectContaining({ status: "pending", attemptCount: 5, error: "The server stopped before this was done." })
    ])
    travel(minutes(1))
    await t.run()
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it("doesn't save how it went over somebody else's try", async () => {
    const latch = createLatch()
    const slow = billing(async () => latch.opened)
    await slow.post("stripe", fromStripe())
    travel(minutes(7))
    const other = billing(failing, {}, { beside: slow })
    await other.run()
    latch.open()
    await slow.settle()
    expect(await slow.receivedRows()).toEqual([
      expect.objectContaining({ status: "pending", attemptCount: 2, error: "The plans are locked" })
    ])
  })
})

describe("the scheduled job", () => {
  it("handles each source by itself, 5 events at a time", async () => {
    const latch = createLatch()
    let running = 0
    let most = 0
    const slow: Handle = async () => {
      running += 1
      most = Math.max(most, running)
      await latch.opened
      running -= 1
    }
    const handled = vi.fn<Handle>()
    let isDown = true
    const orDown =
      (handle: Handle): Handle =>
      async (args) =>
        isDown ? failing(args) : handle(args)
    const t = setup({
      sources: {
        stripe: stripe({ secret: stripeSecret, handle: orDown(slow) }),
        github: github({ secret: githubSecret, handle: orDown(handled) })
      }
    })
    for (let index = 0; index < 12; index += 1) {
      await t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
    }
    await t.post("github", fromGithub())
    await t.settle()
    isDown = false
    travel(minutes(1))
    const run = t.run()
    await vi.waitFor(() => expect(handled).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(running).toBe(5))
    latch.open()
    await run
    expect(most).toBe(5)
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
  })

  it("goes on with the others when one can't be taken, and leaves that one for the next run", async () => {
    let broken: unknown
    const handle = vi.fn<Handle>(failing)
    const t = billing(
      handle,
      {},
      {
        onQuery: (method, [query]) => {
          const { where = [] } = query as { where?: { value?: unknown }[] }
          if (method === "incrementOne" && where.some(({ value }) => broken !== undefined && value === broken)) {
            throw new Error("The connection was lost")
          }
        }
      }
    )
    for (let index = 0; index < 3; index += 1) {
      await t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
    }
    await t.settle()
    t.errors.length = 0
    broken = (await t.receivedRows())[0]?.id
    handle.mockImplementation(() => undefined)
    travel(minutes(1))
    await t.run()
    expect(t.errors).toEqual([new Error("The connection was lost")])
    expect((await t.receivedRows()).map(({ status }) => status).sort()).toEqual(["handled", "handled", "pending"])
    broken = undefined
    await t.run()
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
  })

  it("goes on with the others when how one went can't be saved", async () => {
    let isBroken = false
    let isDown = true
    const handle = vi.fn<Handle>((args) => (isDown ? failing(args) : undefined))
    const t = billing(
      handle,
      {},
      {
        onQuery: (method, [query]) => {
          const { model, update } = query as { model?: string; update?: { status?: string } }
          if (
            isBroken &&
            method === "updateMany" &&
            model === "webhooks.receivedEvent" &&
            update?.status === "handled"
          ) {
            isBroken = false
            throw new Error("The connection was lost")
          }
        }
      }
    )
    for (let index = 0; index < 3; index += 1) {
      await t.post("stripe", fromStripe({ body: stripeEvent(`evt_${index}`) }))
    }
    await t.settle()
    t.errors.length = 0
    isDown = false
    isBroken = true
    travel(minutes(1))
    await t.run()
    expect(t.errors).toEqual([new Error("The connection was lost")])
    expect((await t.receivedRows()).map(({ status }) => status).sort()).toEqual(["handled", "handled", "pending"])
    await t.runFor(minutes(8))
    expect((await t.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
  })

  it("says once an hour that events wait for a source that's gone from the code", async () => {
    const before = setup({
      sources: {
        github: github({ secret: githubSecret, handle: () => undefined }),
        stripe: stripe({ secret: stripeSecret, handle: failing })
      }
    })
    await before.post("stripe", fromStripe())
    await before.post("github", fromGithub())
    await before.settle()
    const after = setup({}, { beside: before })
    await after.runFor(hours(2))
    const gone = new Error('Webhooks from "stripe" are waiting, but there\'s no such source in the code.')
    // Nothing of GitHub's waits, so that isn't worth a word.
    expect(after.errors).toEqual([gone, gone])
    // Once the name is back, it's handled.
    const back = billing(() => undefined, {}, { beside: before })
    await back.run()
    expect((await back.receivedRows()).every(({ status }) => status === "handled")).toBe(true)
    expect(back.errors).toEqual([])
  })

  it("deletes what's older than the log is kept, and what still waits 4 days later", async () => {
    const t = setup({ retentionDays: 5, sources: { stripe: stripe({ secret: stripeSecret, handle: failing }) } })
    await t.post("stripe", fromStripe())
    await t.settle()
    const later = setup({ retentionDays: 5 }, { beside: t })
    const other = setup(
      { retentionDays: 5, sources: { github: github({ secret: githubSecret, handle: () => undefined }) } },
      { beside: t }
    )
    await other.post("github", fromGithub())
    await other.settle()
    travel(days(5))
    await later.run()
    expect(await t.receivedRows()).toHaveLength(2)
    travel(1)
    await later.run()
    expect((await t.receivedRows()).map(({ source }) => source)).toEqual(["stripe"])
    travel(days(4))
    await later.run()
    expect(await t.receivedRows()).toEqual([])
  })
})
