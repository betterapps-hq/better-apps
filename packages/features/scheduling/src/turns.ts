// Who's next, when many people change things at the same moment. The database lets one of those who want the same thing
// through at a time and refuses the rest. So the others wait here for their turn instead of trying in vain, which would
// slow down the one who gets through. Only so many read at once too, or a crowd would keep everyone waiting until it's
// too late for all of them. It goes for one server, and nothing relies on it: another server can still be first. Each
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

/** Who wants to change something now, by what it is. */
const lines = new Map<string, Place[]>()
/** The line of everyone who's working a change out, whatever it's about, and how many can at once. */
const [everyone, mostAtOnce] = ["everyone", 20]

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

/** A place in the lines for one change. */
export function newTurn() {
  lastNumber += 1
  const place: Place = { number: lastNumber, countsUntil: 0, isCalled: false }
  let wanted: readonly string[] = []

  const stepOut = (what: string): void => {
    const others = lines.get(what)?.filter((one) => one !== place) ?? []
    if (others.length > 0) {
      lines.set(what, others)
    } else {
      lines.delete(what)
    }
  }
  const stepIn = (what: string): void => {
    stepOut(what)
    lines.set(what, [...(lines.get(what) ?? []), place])
  }
  const countBefore = (what: string): number => {
    const now = performance.now()
    return (lines.get(what) ?? []).filter(({ number, countsUntil }) => number < place.number && countsUntil > now)
      .length
  }

  /** Waits while others are before it, or until a time. Returns whether it had to. */
  const waitWhile = async (countOthers: () => number, until: number): Promise<boolean> => {
    place.isCalled = false
    for (let hasWaited = false; ; hasWaited = true) {
      const now = performance.now()
      place.countsUntil = now + longestTurn
      const others = countOthers()
      if (others <= 0 || place.isCalled || now > until) {
        return hasWaited
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(others * waitForEach, longestWait)))
    }
  }

  return {
    /** Waits until there's room to work a change out, or until a time. */
    start: async (until: number): Promise<void> => {
      stepIn(everyone)
      await waitWhile(() => countBefore(everyone) - mostAtOnce + 1, until)
    },
    /**
     * Waits until nobody is before it in any of the lines for what it wants, or until a time. Returns whether it had to,
     * since what it goes by has changed then.
     */
    wait: async (what: readonly string[], until: number): Promise<boolean> => {
      wanted.forEach(stepOut)
      wanted = [...new Set(what)]
      wanted.forEach(stepIn)
      const countOthers = () => Math.max(0, ...wanted.map(countBefore))
      if (countOthers() > 0) {
        // Someone else can work something out meanwhile.
        stepOut(everyone)
      }
      return waitWhile(countOthers, until)
    },
    /** Leaves for good. Someone who's turned down at their turn, such as when a class is full, calls everyone behind them. */
    leave: ({ isTurnedDown }: { isTurnedDown: boolean }): void => {
      if (isTurnedDown && wanted.length > 0 && wanted.every((what) => countBefore(what) === 0)) {
        wanted.flatMap((what) => lines.get(what) ?? []).forEach((one) => Object.assign(one, { isCalled: true }))
      }
      wanted.forEach(stepOut)
      stepOut(everyone)
    }
  }
}
