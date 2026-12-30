// The line that people wait in when they want to change the same thing, without a database.
import { describe, expect, it } from "vite-plus/test"
import { countPlaces, newTurn, whatIsClaimed } from "./turns.js"

const soon = () => performance.now() + 5000
const sleep = async (time: number) => new Promise((resolve) => setTimeout(resolve, time))

/** People who want something, and who's had their turn so far. */
function openLine() {
  const went: string[] = []
  return {
    went,
    join: (name: string, what: readonly string[], until = soon()) => {
      const turn = newTurn()
      const waiting = turn.wait(what, until).then((hasWaited) => {
        went.push(name)
        return hasWaited
      })
      return { turn, waiting, leave: () => turn.leave({ isTurnedDown: false }) }
    }
  }
}

describe("room to work something out", () => {
  it("is for twenty at once, whatever it's about, and then for whoever came first", async () => {
    const went: number[] = []
    const all = Array.from({ length: 23 }, (_, index) => {
      const turn = newTurn()
      return { turn, started: turn.start(soon()).then(() => went.push(index)) }
    })
    const leave = (index: number) => all[index]!.turn.leave({ isTurnedDown: false })
    await sleep(30)
    expect(went).toEqual(Array.from({ length: 20 }, (_, index) => index))
    leave(7)
    await all[20]!.started
    // Someone who waits for their turn leaves room for others.
    await all[3]!.turn.wait(["event"], soon())
    const waiting = all[5]!.turn.wait(["event"], soon())
    await all[21]!.started
    await sleep(30)
    expect(went.slice(20)).toEqual([20, 21])
    leave(3)
    expect(await waiting).toBe(true)
    // When someone who came later has the room they left, they go on all the same.
    await all[22]!.started
    const began = performance.now()
    await all[5]!.turn.start(soon())
    expect(performance.now() - began).toBeLessThan(1000)
    all.forEach((_, index) => leave(index))
  })
})

describe("a line", () => {
  it("lets in the first at once, and the others in order, each when the one before is done", async () => {
    const { join, went } = openLine()
    const [ann, ben, cat] = [join("ann", ["event"]), join("ben", ["event"]), join("cat", ["event"])]
    expect(await ann.waiting).toBe(false)
    await sleep(30)
    expect(went).toEqual(["ann"])
    ann.leave()
    expect(await ben.waiting).toBe(true)
    await sleep(30)
    expect(went).toEqual(["ann", "ben"])
    ben.leave()
    expect(await cat.waiting).toBe(true)
    cat.leave()
  })

  it("is only for those who want the same thing", async () => {
    const { join } = openLine()
    const all = [join("ann", ["epee"]), join("ben", ["foil"])]
    expect(await Promise.all(all.map(async ({ waiting }) => waiting))).toEqual([false, false])
    all.forEach(({ leave }) => leave())
  })

  it("goes by who came first, also when someone wants something else on the way, so nobody waits for each other", async () => {
    const { join, went } = openLine()
    const ann = join("ann", ["epee"])
    const ben = join("ben", ["foil"])
    await Promise.all([ann.waiting, ben.waiting])
    const both = [ben.turn.wait(["epee", "foil"], soon()), ann.turn.wait(["foil", "epee"], soon())]
    expect(await both[1]).toBe(false)
    await sleep(30)
    expect(went).toEqual(["ann", "ben"])
    ann.leave()
    expect(await both[0]).toBe(true)
    ben.leave()
  })

  it("lets everyone look when someone is turned down at their turn", async () => {
    const { join } = openLine()
    const [ann, ben, cat] = [join("ann", ["event"]), join("ben", ["event"]), join("cat", ["event"])]
    await ann.waiting
    ann.turn.leave({ isTurnedDown: true })
    expect(await Promise.all([ben.waiting, cat.waiting])).toEqual([true, true])
    // Whoever still wants it after that waits as before.
    const again = [cat.turn.wait(["event"], soon()), ben.turn.wait(["event"], soon())]
    expect(await again[1]).toBe(false)
    ben.leave()
    expect(await again[0]).toBe(true)
    cat.leave()
  })

  it(
    "goes on without someone whose request was cut off, forgets them, and ends when the time is up",
    { timeout: 10_000 },
    async () => {
      const { join } = openLine()
      // Before ann, so eli's time is up once ann's is.
      await join("eli", ["another event"]).waiting
      await join("ann", ["event"]).waiting
      const began = performance.now()
      const ben = join("ben", ["event"])
      const cat = join("cat", ["event"], began + 200)
      expect(await cat.waiting).toBe(true)
      expect(performance.now() - began).toBeLessThan(1500)
      expect(await ben.waiting).toBe(true)
      expect(performance.now() - began).toBeGreaterThan(1500)
      ben.leave()
      cat.leave()
      // Neither of the two who never left is still there, also not the one nobody waited for.
      expect(countPlaces()).toBe(0)
    }
  )
})

it("goes by what a change claims, and not by the number it wants of it", () => {
  const field = (name: string, value: string | number) => ({ field: name, value })
  expect(
    whatIsClaimed({
      claims: [
        { model: "scheduling.eventLog", where: [field("logKey", "event:e1:12")] },
        { model: "scheduling.eventAttendee", where: [field("userId", "ann"), field("busyNumber", 7)] }
      ]
    })
  ).toEqual(["scheduling.eventLog:event:e1", "scheduling.eventAttendee:ann"])
})
