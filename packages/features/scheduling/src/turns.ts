// Who's next, when many people want to change the same thing at the same moment. The database lets one of them through at
// a time and refuses the rest. So the others wait here for their turn instead of trying in vain, which would slow down
// the one who gets through. It goes for one server, and nothing relies on it: another server can still be first. Each
// waits on a timer of its own, since one request on Cloudflare Workers can't wait for something that another one does.
import type { Draft } from "./change.js"

/** Someone's place in line. Those who came first go first. */
type Place = {
  number: number
  /** Until when others wait for it. A request that was cut off never says that it's done. */
  countsUntil: number
  /** Whether it should look again before its turn, since there may be nothing left to wait for. */
  isCalled: boolean
}

/** The line for everything that someone wants to change now, by what it is. */
const lines = new Map<string, Place[]>()

/** How long others wait for someone whose turn it is, in milliseconds. */
const longestTurn = 2000
/** How long someone waits before looking again, for each one before them and at most. */
const [waitForEach, longestWait] = [4, 100]

let lastNumber = 0

/** What a change claims, without the number that it has to be the first to take. */
export const whatIsClaimed = ({ claims }: Pick<Draft, "claims">): string[] =>
  claims.flatMap(({ model, where: [first] }) =>
    first && "value" in first ? [`${model}:${String(first.value).replace(/:\d+$/, "")}`] : []
  )

/** A place in the lines for what one change wants. */
export function newTurn() {
  lastNumber += 1
  const place: Place = { number: lastNumber, countsUntil: 0, isCalled: false }
  let wanted: readonly string[] = []

  const stepOut = (): void => {
    for (const what of wanted) {
      const others = lines.get(what)?.filter((one) => one !== place) ?? []
      if (others.length > 0) {
        lines.set(what, others)
      } else {
        lines.delete(what)
      }
    }
    wanted = []
  }

  const countBefore = (what: string, now: number): number =>
    (lines.get(what) ?? []).filter(({ number, countsUntil }) => number < place.number && countsUntil > now).length

  /** Leaves for good. Someone who's turned down at their turn, such as when a class is full, calls everyone behind them. */
  const leave = ({ isTurnedDown }: { isTurnedDown: boolean }): void => {
    if (isTurnedDown && wanted.length > 0 && wanted.every((what) => countBefore(what, performance.now()) === 0)) {
      wanted.flatMap((what) => lines.get(what) ?? []).forEach((one) => Object.assign(one, { isCalled: true }))
    }
    stepOut()
  }

  /**
   * Waits until nobody is before it in any of the lines for what it wants, or until a time. Returns whether it had to,
   * since what it goes by has changed then.
   */
  const wait = async (what: readonly string[], until: number): Promise<boolean> => {
    stepOut()
    wanted = [...new Set(what)]
    wanted.forEach((one) => lines.set(one, [...(lines.get(one) ?? []), place]))
    place.isCalled = false
    for (let hasWaited = false; ; hasWaited = true) {
      const now = performance.now()
      place.countsUntil = now + longestTurn
      const before = Math.max(0, ...wanted.map((one) => countBefore(one, now)))
      if (before === 0 || place.isCalled || now > until) {
        return hasWaited
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(before * waitForEach, longestWait)))
    }
  }

  return { wait, leave }
}
