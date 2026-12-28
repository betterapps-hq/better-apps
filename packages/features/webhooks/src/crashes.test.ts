import { describe, expect, it } from "vite-plus/test"
import { add, hours, minutes, setup, stopTheClock } from "../test/app.js"

stopTheClock()

/** Numbers that look random, and are the same each time. */
function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}

const urls = ["one", "two", "three", "four"].map((name) => `https://${name}.example.com/`)

describe("a server and a database that keep failing", () => {
  it.each([1, 2, 3, 4, 5, 6])("lose no event, and in the end nothing waits (%i)", async (seed) => {
    const random = createRandom(seed)
    let isFragile = false
    const t = setup(
      {},
      {
        onQuery: () => {
          if (isFragile && random() < 0.05) {
            throw new Error("The database is away.")
          }
        }
      }
    )
    for (const url of urls) {
      await add(t, { url })
      t.receivers.set(url, () => {
        if (isFragile && random() < 0.1) {
          // The receiver has it, and its answer is lost.
          throw new Error("The connection broke.")
        }
        return isFragile && random() < 0.2 ? 500 : 200
      })
    }

    isFragile = true
    const paid = new Set<string>()
    for (let index = 0; index < 25; index += 1) {
      const invoice = { id: `invoice_${index}`, orgId: "acme", paidAt: new Date() }
      const hasPaid = await t.app.emit("invoice.paid", { invoice }, { waitUntil: t.waitUntil }).catch(() => false)
      if (hasPaid) {
        paid.add(invoice.id)
      }
      if (index % 3 === 0) {
        await Promise.allSettled([t.runFor(minutes(1)), t.run()])
      }
    }
    await t.settle()
    expect(t.errors.length).toBeGreaterThan(5)

    isFragile = false
    await t.runFor(hours(10), minutes(5))
    expect(paid.size).toBeGreaterThan(10)
    const waiting = (await t.deliveryRows()).filter(({ status }) => status !== "delivered")
    expect(waiting).toEqual([])
    for (const url of urls) {
      const arrived = t.receivers.to(url).map(({ event }) => (event.data as { invoice: { id: string } }).invoice.id)
      expect([...paid].filter((id) => !arrived.includes(id))).toEqual([])
    }
    const rows = await t.destinationRows()
    expect(rows.map(({ status, nextSendTime }) => ({ status, nextSendTime }))).toEqual(
      urls.map(() => ({ status: "enabled", nextSendTime: null }))
    )
  })
})
